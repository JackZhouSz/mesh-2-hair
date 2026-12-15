import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type {
  StudioPlugin,
  StudioPluginContext,
  StudioPluginInstance,
  StudioPointerEventContext,
} from '../plugin';
import type {
  CameraBasisState,
  CameraPreset,
  CameraViewKey,
  ManipMode,
  ModelTransformSnapshot,
  ProjectionMode,
  StudioEngineCallbacks,
  StudioEnvironmentSettings,
  WebGPUBackendKind,
} from '../types';

interface CameraTransition {
  active: boolean;
  targetPos: THREE.Vector3;
  targetLookAt: THREE.Vector3;
  targetUp: THREE.Vector3;
  targetOrthoZoom: number;
}

interface InternalWebGPUBackend {
  isWebGPUBackend?: boolean;
  device?: {
    lost?: Promise<{ reason?: string; message?: string }>;
  };
  gl?: WebGL2RenderingContext;
}

const _camMatrix = new THREE.Matrix4();
const _sunDir = new THREE.Vector3(0.45, 0.72, 0.52).normalize();
const _offsetVec = new THREE.Vector3();
const _spherical = new THREE.Spherical();
const _box = new THREE.Box3();
const _childBox = new THREE.Box3();
const _boxCenter = new THREE.Vector3();
const _boxSize = new THREE.Vector3();
const _rayMouse = new THREE.Vector2();

function detectSoftwareRasterizer(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      size * 0.06,
      size * 0.5,
      size * 0.5,
      size * 0.5
    );
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.52)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.2)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Standalone Blender-like WebGPU 3D Workspace Viewport Engine & Plugin Host.
 * Built 100% on `three/webgpu` (`THREE.WebGPURenderer` + `NodeMaterial` + `ClippingGroup`).
 */
export class StudioViewportEngine {
  private container: HTMLElement;
  private callbacks: StudioEngineCallbacks;
  private isSoftwareGl: boolean;

  private renderer: THREE.WebGPURenderer;
  private rendererReady = false;
  private readyPromise: Promise<void>;
  private backendKind: WebGPUBackendKind = 'initializing';

  private scene: THREE.Scene;
  private perspCamera: THREE.PerspectiveCamera;
  private orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private projection: ProjectionMode = 'perspective';
  private viewKey: CameraViewKey = 'perspective';

  private orbitControls: OrbitControls;
  private transformControls: TransformControls;
  private transformHelper: THREE.Object3D;
  private customGizmoTarget: THREE.Object3D | null = null;
  private wasTransformDragging = false;

  private keyLight: THREE.DirectionalLight;
  private currentSunDir = new THREE.Vector3(0.45, 0.72, 0.52).normalize();
  private gridGroup: THREE.Group;
  private splitIndicatorLine: THREE.Line;

  // Persistent subject root + native WebGPU left/right split ClippingGroups
  private subjectRoot: THREE.Group;
  private leftClipGroup: THREE.ClippingGroup;
  private rightClipGroup: THREE.ClippingGroup;
  private defaultFallbackGroup: THREE.Group;
  private clipRightPlane = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
  private clipLeftPlane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);

  private gltfLoader = new GLTFLoader();
  private raycaster = new THREE.Raycaster();
  private envSettings: StudioEnvironmentSettings;
  private manipMode: ManipMode = 'orbit';

  // Active workspace plugins
  private pluginContext: StudioPluginContext;
  private plugins: Array<{
    id: string;
    instance: StudioPluginInstance<unknown>;
  }> = [];

  private resizeObserver: ResizeObserver;
  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private disposed = false;
  private loadGeneration = 0;
  private lastTickTime = performance.now();
  private lastBasisEmit = 0;

  private transition: CameraTransition = {
    active: false,
    targetPos: new THREE.Vector3(),
    targetLookAt: new THREE.Vector3(),
    targetUp: new THREE.Vector3(0, 1, 0),
    targetOrthoZoom: 1,
  };

  constructor(
    container: HTMLElement,
    initialEnv: StudioEnvironmentSettings,
    callbacks: StudioEngineCallbacks
  ) {
    this.container = container;
    this.envSettings = { ...initialEnv };
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareRasterizer();

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    const aspect = width / height;

    // 1. Native Three.js WebGPURenderer
    this.renderer = new THREE.WebGPURenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className =
      'block w-full h-full outline-none touch-none select-none';
    container.appendChild(this.renderer.domElement);

    // 2. Scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#191b20');
    this.scene.fog = new THREE.FogExp2('#191b20', 0.035);

    // 3. Perspective & Orthographic Cameras
    this.perspCamera = new THREE.PerspectiveCamera(38, aspect, 0.05, 100);
    this.perspCamera.position.set(0.42, 1.08, 2.38);

    const frustum = 2.4;
    this.orthoCamera = new THREE.OrthographicCamera(
      (-frustum * aspect) / 2,
      (frustum * aspect) / 2,
      frustum / 2,
      -frustum / 2,
      -50,
      100
    );
    this.orthoCamera.position.copy(this.perspCamera.position);
    this.activeCamera = this.perspCamera;

    // 4. Studio 3-Point Warm/Cool Lighting Rig
    const hemiLight = new THREE.HemisphereLight('#a2bce8', '#23262e', 0.65);
    this.scene.add(hemiLight);

    this.keyLight = new THREE.DirectionalLight('#fff4e4', 2.2);
    this.updateSunDirection(
      initialEnv.sunAzimuth,
      initialEnv.sunElevation,
      false
    );
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 16;
    const d = 2.2;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.scene.add(this.keyLight);

    const fillLight = new THREE.DirectionalLight('#8eb4ff', 0.72);
    fillLight.position.set(-3.5, 2.2, -1.8);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight('#ffd9b3', 0.9);
    rimLight.position.set(0.4, 2.6, -3.6);
    this.scene.add(rimLight);

    // 5. Studio Floor Grid & Contact Shadow (NodeMaterials)
    this.gridGroup = this.buildStudioFloor();
    this.gridGroup.visible = initialEnv.showGrid;
    this.scene.add(this.gridGroup);

    // 6. Subject Root & Native WebGPU 50/50 Split ClippingGroups
    this.subjectRoot = new THREE.Group();
    this.subjectRoot.name = 'StudioSubjectRoot';
    this.scene.add(this.subjectRoot);

    this.leftClipGroup = new THREE.ClippingGroup();
    this.leftClipGroup.name = 'StudioLeftClipGroup';
    this.leftClipGroup.clippingPlanes = [this.clipLeftPlane];
    this.leftClipGroup.clipShadows = true;
    this.leftClipGroup.enabled = false;
    this.subjectRoot.add(this.leftClipGroup);

    this.rightClipGroup = new THREE.ClippingGroup();
    this.rightClipGroup.name = 'StudioRightClipGroup';
    this.rightClipGroup.clippingPlanes = [this.clipRightPlane];
    this.rightClipGroup.clipShadows = true;
    this.rightClipGroup.enabled = false;
    this.subjectRoot.add(this.rightClipGroup);

    this.defaultFallbackGroup = new THREE.Group();
    this.defaultFallbackGroup.name = 'StudioDefaultAssetGroup';
    this.subjectRoot.add(this.defaultFallbackGroup);

    // Split indicator frame
    const splitGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.02, 0.48),
      new THREE.Vector3(0, 1.88, 0.48),
      new THREE.Vector3(0, 1.88, -0.48),
      new THREE.Vector3(0, 0.02, -0.48),
      new THREE.Vector3(0, 0.02, 0.48),
    ]);
    const splitLineMat = new THREE.LineBasicNodeMaterial({
      color: '#f58220',
      transparent: true,
      opacity: 0.55,
    });
    this.splitIndicatorLine = new THREE.Line(splitGeo, splitLineMat);
    this.splitIndicatorLine.visible = false;
    this.scene.add(this.splitIndicatorLine);

    // 7. TransformControls & OrbitControls
    this.transformControls = new TransformControls(
      this.activeCamera,
      this.renderer.domElement
    );
    this.transformControls.setSize(0.78);
    this.transformControls.enabled = false;
    this.transformHelper = this.transformControls.getHelper();
    this.transformHelper.visible = false;
    this.scene.add(this.transformHelper);

    this.orbitControls = new OrbitControls(
      this.activeCamera,
      this.renderer.domElement
    );
    this.orbitControls.target.set(0, 0.96, 0);
    this.orbitControls.enableDamping = !this.isSoftwareGl;
    this.orbitControls.dampingFactor = 0.09;
    this.orbitControls.rotateSpeed = 0.85;
    this.orbitControls.zoomSpeed = 1.05;
    this.orbitControls.panSpeed = 0.85;
    this.orbitControls.minDistance = 0.55;
    this.orbitControls.maxDistance = 14;
    this.orbitControls.screenSpacePanning = true;
    this.orbitControls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.ROTATE,
      RIGHT: THREE.MOUSE.PAN,
    };
    this.orbitControls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    this.orbitControls.update();

    // 8. Plugin Host Context
    this.pluginContext = this.createPluginContext();

    this.bindEvents();
    this.applyEnvironmentSettings(initialEnv);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.emitCameraBasis(true);

    // 9. Asynchronous WebGPU Initialization + PMREM Studio Environment + Device-Loss Guard
    this.readyPromise = this.initializeWebGPU();
  }

  private async initializeWebGPU(): Promise<void> {
    try {
      await this.renderer.init();
      if (this.disposed) return;

      const backend = this.renderer.backend as unknown as InternalWebGPUBackend;
      this.backendKind = backend?.isWebGPUBackend
        ? 'webgpu'
        : 'webgl2-fallback';
      this.callbacks.onBackendReady?.(this.backendKind);

      if (backend?.device?.lost) {
        void backend.device.lost.then((info) => {
          if (this.disposed || info?.reason === 'destroyed') return;
          void this.recoverFromDeviceLoss();
        });
      }

      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
      this.scene.environment = envRT.texture;
      pmrem.dispose();

      this.rendererReady = true;
      this.requestRender();
    } catch (err) {
      if (this.disposed) return;
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to initialize WebGPU renderer';
      this.callbacks.onLoadingChange?.(false, msg);
    }
  }

  private async recoverFromDeviceLoss(): Promise<void> {
    if (this.disposed) return;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.renderBusy = false;
    this.rendererReady = false;

    const oldCanvas = this.renderer.domElement;
    this.unbindCanvasEvents(oldCanvas);
    try {
      this.renderer.dispose();
    } catch {
      // Ignore disposal errors on lost GPU device
    }
    if (oldCanvas.parentElement === this.container) {
      this.container.removeChild(oldCanvas);
    }

    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer = new THREE.WebGPURenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className =
      'block w-full h-full outline-none touch-none select-none';
    this.container.appendChild(this.renderer.domElement);

    this.orbitControls.domElement = this.renderer.domElement;
    this.orbitControls.connect(this.renderer.domElement);
    this.transformControls.domElement = this.renderer.domElement;
    this.transformControls.connect(this.renderer.domElement);
    this.bindCanvasEvents(this.renderer.domElement);

    await this.initializeWebGPU();
  }

  public waitUntilReady(): Promise<void> {
    return this.readyPromise;
  }

  public getBackendKind(): WebGPUBackendKind {
    return this.backendKind;
  }

  /**
   * Mounts and activates a `StudioPlugin` onto this 3D workspace engine,
   * returning the plugin's strongly-typed controller API.
   */
  public registerPlugin<TApi>(plugin: StudioPlugin<TApi>): TApi {
    const existing = this.plugins.find((p) => p.id === plugin.id);
    if (existing) {
      return existing.instance.api as TApi;
    }
    const instance = plugin.activate(this.pluginContext);
    this.plugins.push({
      id: plugin.id,
      instance: instance as StudioPluginInstance<unknown>,
    });
    instance.onSunDirectionChange?.(this.currentSunDir);
    return instance.api as TApi;
  }

  private createPluginContext(): StudioPluginContext {
    return {
      engine: this,
      scene: this.scene,
      subjectRoot: this.subjectRoot,
      leftClipGroup: this.leftClipGroup,
      rightClipGroup: this.rightClipGroup,
      getActiveCamera: () => this.activeCamera,
      getPerspCamera: () => this.perspCamera,
      getOrthoCamera: () => this.orthoCamera,
      getProjection: () => this.projection,
      getManipMode: () => this.manipMode,
      isSoftwareRasterizer: () => this.isSoftwareGl,
      getSunDirection: (target = new THREE.Vector3()) =>
        target.copy(this.currentSunDir),
      setOrbitEnabled: (enabled: boolean) => {
        this.orbitControls.enabled = enabled;
      },
      setCanvasCursor: (cursor: string) => {
        this.renderer.domElement.style.cursor = cursor;
      },
      setSplitPlane: (enabled: boolean, positionX: number) => {
        this.setSplitPlane(enabled, positionX);
      },
      attachCustomGizmo: (
        target: THREE.Object3D,
        mode: 'translate' | 'rotate' | 'scale' = 'translate',
        size = 0.62
      ) => {
        this.customGizmoTarget = target;
        this.transformControls.setMode(mode);
        this.transformControls.setSize(size);
        this.transformControls.enabled = true;
        this.transformHelper.visible = true;
        if (this.transformControls.object !== target) {
          this.transformControls.attach(target);
        }
        this.requestRender();
      },
      detachCustomGizmo: () => {
        this.customGizmoTarget = null;
        this.syncDefaultManipGizmo();
        this.requestRender();
      },
      isTransformGizmoHovered: () => this.transformControls.axis !== null,
      isTransformGizmoDragging: () => this.wasTransformDragging,
      getTransformGizmoObject: () => this.transformControls.object,
      frameSubject: () => this.frameModel(),
      requestRender: () => this.requestRender(),
    };
  }

  private buildStudioFloor(): THREE.Group {
    const group = new THREE.Group();

    const grid = new THREE.GridHelper(10, 10, '#343943', '#23262d');
    const gridMat = grid.material as THREE.Material;
    gridMat.transparent = true;
    gridMat.opacity = 0.65;
    gridMat.depthWrite = false;
    group.add(grid);

    const shadowMat = new THREE.MeshBasicNodeMaterial({
      map: createContactShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 1.9),
      shadowMat
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.002;
    group.add(shadowPlane);

    return group;
  }

  private bindCanvasEvents(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('pointerdown', this.onCanvasPointerDown, true);
    canvas.addEventListener('pointerleave', this.onCanvasPointerLeave);
    canvas.addEventListener('contextmenu', this.onContextMenu);
  }

  private unbindCanvasEvents(canvas: HTMLCanvasElement): void {
    canvas.removeEventListener('pointerdown', this.onCanvasPointerDown, true);
    canvas.removeEventListener('pointerleave', this.onCanvasPointerLeave);
    canvas.removeEventListener('contextmenu', this.onContextMenu);
  }

  private bindEvents(): void {
    this.orbitControls.addEventListener('start', () => {
      this.transition.active = false;
    });

    this.orbitControls.addEventListener('change', () => {
      this.emitCameraBasis(false);
      this.requestRender();
    });

    this.transformControls.addEventListener('dragging-changed', (event) => {
      const dragging = Boolean(event.value);
      this.orbitControls.enabled = !dragging;
      if (dragging) {
        this.wasTransformDragging = true;
      } else if (this.wasTransformDragging) {
        this.wasTransformDragging = false;
        const obj = this.transformControls.object;
        if (obj && this.customGizmoTarget && obj === this.customGizmoTarget) {
          for (const p of this.plugins) {
            p.instance.onTransformGizmoCommit?.(obj);
          }
        } else {
          this.callbacks.onTransformCommit?.(this.getModelTransform());
        }
      }
      this.requestRender();
    });

    this.transformControls.addEventListener('change', () => {
      const obj = this.transformControls.object;
      if (obj && this.customGizmoTarget && obj === this.customGizmoTarget) {
        for (const p of this.plugins) {
          p.instance.onTransformGizmoChange?.(obj);
        }
      }
      this.requestRender();
    });

    this.bindCanvasEvents(this.renderer.domElement);
    window.addEventListener('pointermove', this.onWindowPointerMove);
    window.addEventListener('pointerup', this.onWindowPointerUp);
  }

  private buildPointerContext(e: PointerEvent): StudioPointerEventContext {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const insideCanvas =
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom;

    _rayMouse.x = (localX / width) * 2 - 1;
    _rayMouse.y = -(localY / height) * 2 + 1;
    this.raycaster.setFromCamera(_rayMouse, this.activeCamera);

    return {
      clientX: e.clientX,
      clientY: e.clientY,
      localX,
      localY,
      insideCanvas,
      width,
      height,
      button: e.button,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      raycaster: this.raycaster,
    };
  }

  private onCanvasPointerDown = (e: PointerEvent): void => {
    if (this.plugins.length === 0) return;
    const ptr = this.buildPointerContext(e);
    for (const p of this.plugins) {
      if (p.instance.onPointerDown?.(e, ptr)) {
        return;
      }
    }
  };

  private onWindowPointerMove = (e: PointerEvent): void => {
    if (this.plugins.length === 0) return;
    const ptr = this.buildPointerContext(e);
    for (const p of this.plugins) {
      if (p.instance.onPointerMove?.(e, ptr)) {
        return;
      }
    }
  };

  private onWindowPointerUp = (e: PointerEvent): void => {
    if (this.plugins.length === 0) return;
    const ptr = this.buildPointerContext(e);
    for (const p of this.plugins) {
      p.instance.onPointerUp?.(e, ptr);
    }
  };

  private onCanvasPointerLeave = (): void => {
    for (const p of this.plugins) {
      p.instance.onPointerLeave?.();
    }
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  public async loadModelFromUrl(url: string, labelName: string): Promise<void> {
    if (this.disposed) return;
    const reqId = ++this.loadGeneration;
    this.callbacks.onLoadingChange?.(true, null);
    try {
      const gltf = await new Promise<{ scene: THREE.Group }>(
        (resolve, reject) => {
          this.gltfLoader.load(url, resolve, undefined, reject);
        }
      );
      if (this.disposed || reqId !== this.loadGeneration) return;
      const ingested = await this.ingestLoadedScene(gltf.scene, labelName, reqId);
      if (ingested && !this.disposed && reqId === this.loadGeneration) {
        this.callbacks.onLoadingChange?.(false, null);
      }
    } catch (err) {
      if (this.disposed || reqId !== this.loadGeneration) return;
      const msg =
        err instanceof Error ? err.message : 'Failed to load GLB model';
      this.callbacks.onLoadingChange?.(false, msg);
    }
  }

  public async loadModelFromFile(file: File): Promise<void> {
    if (this.disposed) return;
    const reqId = ++this.loadGeneration;
    this.callbacks.onLoadingChange?.(true, null);
    try {
      const buffer = await file.arrayBuffer();
      if (this.disposed || reqId !== this.loadGeneration) return;
      const gltf = await new Promise<{ scene: THREE.Group }>(
        (resolve, reject) => {
          this.gltfLoader.parse(buffer, '', resolve, reject);
        }
      );
      if (this.disposed || reqId !== this.loadGeneration) return;
      const ingested = await this.ingestLoadedScene(gltf.scene, file.name, reqId);
      if (ingested && !this.disposed && reqId === this.loadGeneration) {
        this.callbacks.onLoadingChange?.(false, null);
      }
    } catch (err) {
      if (this.disposed || reqId !== this.loadGeneration) return;
      const msg =
        err instanceof Error ? err.message : 'Failed to read GLB file';
      this.callbacks.onLoadingChange?.(false, msg);
    }
  }

  public async ingestObject3D(
    rawScene: THREE.Object3D,
    name: string
  ): Promise<void> {
    if (this.disposed) return;
    const reqId = ++this.loadGeneration;
    await this.ingestLoadedScene(rawScene, name, reqId);
  }

  private async ingestLoadedScene(
    rawScene: THREE.Object3D,
    name: string,
    reqId: number
  ): Promise<boolean> {
    if (this.disposed || reqId !== this.loadGeneration) return false;
    await new Promise((r) => globalThis.setTimeout(r, 16));
    if (this.disposed || reqId !== this.loadGeneration) return false;

    this.resetModelTransform(false);
    this.clearDefaultFallbackGroup();

    if (this.plugins.length > 0) {
      for (const p of this.plugins) {
        await p.instance.onModelLoaded?.(rawScene, name);
        if (this.disposed || reqId !== this.loadGeneration) return false;
      }
    } else {
      // Zero-plugin standalone workspace fallback: normalize asset to 1.8m studio height
      const clone = rawScene.clone(true);
      _box.setFromObject(clone);
      if (!_box.isEmpty()) {
        _box.getSize(_boxSize);
        _box.getCenter(_boxCenter);
        const maxDim = Math.max(0.001, _boxSize.x, _boxSize.y, _boxSize.z);
        const scale = 1.8 / maxDim;
        clone.scale.multiplyScalar(scale);
        clone.updateMatrixWorld(true);
        _box.setFromObject(clone);
        _box.getCenter(_boxCenter);
        clone.position.set(-_boxCenter.x, -_box.min.y, -_boxCenter.z);
      }
      clone.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = !this.isSoftwareGl;
          child.receiveShadow = true;
        }
      });
      this.defaultFallbackGroup.add(clone);
    }

    this.callbacks.onModelIngested?.(name);
    this.frameModel();
    return true;
  }

  private clearDefaultFallbackGroup(): void {
    while (this.defaultFallbackGroup.children.length > 0) {
      const child = this.defaultFallbackGroup.children[0];
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });
      this.defaultFallbackGroup.remove(child);
    }
  }

  public applyEnvironmentSettings(
    patch: Partial<StudioEnvironmentSettings>
  ): void {
    this.envSettings = { ...this.envSettings, ...patch };
    this.gridGroup.visible = this.envSettings.showGrid;
    this.updateSunDirection(
      this.envSettings.sunAzimuth,
      this.envSettings.sunElevation,
      true
    );
    this.setSplitPlane(
      this.envSettings.splitEnabled,
      this.envSettings.splitPosition
    );
    this.requestRender();
  }

  public setSplitPlane(enabled: boolean, positionX: number): void {
    this.envSettings.splitEnabled = enabled;
    this.envSettings.splitPosition = positionX;

    this.splitIndicatorLine.visible = enabled;
    this.splitIndicatorLine.position.x = positionX;

    this.clipRightPlane.set(new THREE.Vector3(1, 0, 0), -positionX);
    this.clipLeftPlane.set(new THREE.Vector3(-1, 0, 0), positionX);

    this.rightClipGroup.enabled = enabled;
    this.leftClipGroup.enabled = enabled;
    this.requestRender();
  }

  private updateSunDirection(
    azimuthDeg: number,
    elevationDeg: number,
    notifyPlugins: boolean
  ): void {
    const az = THREE.MathUtils.degToRad(azimuthDeg);
    const el = THREE.MathUtils.degToRad(elevationDeg);
    const cosEl = Math.cos(el);
    _sunDir
      .set(Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl)
      .normalize();

    this.currentSunDir.copy(_sunDir);
    this.keyLight.position.copy(_sunDir).multiplyScalar(5.5);

    if (notifyPlugins && this.plugins) {
      for (const p of this.plugins) {
        p.instance.onSunDirectionChange?.(this.currentSunDir);
      }
    }
  }

  private syncDefaultManipGizmo(): void {
    this.transformControls.setSize(0.78);
    if (this.manipMode === 'orbit') {
      this.transformControls.detach();
      this.transformControls.enabled = false;
      this.transformHelper.visible = false;
      this.orbitControls.enabled = true;
    } else {
      this.transformControls.setMode(this.manipMode);
      this.transformControls.enabled = true;
      this.transformHelper.visible = true;
      if (this.transformControls.object !== this.subjectRoot) {
        this.transformControls.attach(this.subjectRoot);
      }
    }
  }

  public setManipMode(mode: ManipMode): void {
    if (this.manipMode === mode && !this.customGizmoTarget) return;
    this.manipMode = mode;

    let intercepted = false;
    for (const p of this.plugins) {
      if (p.instance.onManipModeChange?.(mode) === true) {
        intercepted = true;
      }
    }
    if (!intercepted) {
      this.customGizmoTarget = null;
      this.syncDefaultManipGizmo();
    }
    this.requestRender();
  }

  public getModelTransform(): ModelTransformSnapshot {
    return {
      position: [
        this.subjectRoot.position.x,
        this.subjectRoot.position.y,
        this.subjectRoot.position.z,
      ],
      rotation: [
        this.subjectRoot.rotation.x,
        this.subjectRoot.rotation.y,
        this.subjectRoot.rotation.z,
      ],
      scale: [
        this.subjectRoot.scale.x,
        this.subjectRoot.scale.y,
        this.subjectRoot.scale.z,
      ],
    };
  }

  public applyModelTransform(t: ModelTransformSnapshot): void {
    this.subjectRoot.position.set(t.position[0], t.position[1], t.position[2]);
    this.subjectRoot.rotation.set(t.rotation[0], t.rotation[1], t.rotation[2]);
    this.subjectRoot.scale.set(t.scale[0], t.scale[1], t.scale[2]);
    this.requestRender();
  }

  public resetModelTransform(render = true): void {
    this.subjectRoot.position.set(0, 0, 0);
    this.subjectRoot.rotation.set(0, 0, 0);
    this.subjectRoot.scale.set(1, 1, 1);
    if (render) {
      this.callbacks.onTransformCommit?.(this.getModelTransform());
      this.requestRender();
    }
  }

  public toggleProjection(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;
    const target = this.orbitControls.target;
    const dist = Math.max(0.04, this.activeCamera.position.distanceTo(target));

    if (this.projection === 'perspective') {
      this.projection = 'orthographic';
      const visibleHeight =
        2 *
        dist *
        Math.tan(THREE.MathUtils.degToRad(this.perspCamera.fov * 0.5));
      this.orthoCamera.left = (-visibleHeight * aspect) / 2;
      this.orthoCamera.right = (visibleHeight * aspect) / 2;
      this.orthoCamera.top = visibleHeight / 2;
      this.orthoCamera.bottom = -visibleHeight / 2;
      this.orthoCamera.zoom = 1;
      this.orthoCamera.position.copy(this.perspCamera.position);
      this.orthoCamera.quaternion.copy(this.perspCamera.quaternion);
      this.orthoCamera.up.copy(this.perspCamera.up);
      this.orthoCamera.updateProjectionMatrix();
      this.activeCamera = this.orthoCamera;
      if (this.viewKey === 'perspective') {
        this.viewKey = 'ortho';
      }
    } else {
      this.projection = 'perspective';
      const visibleHeight =
        (this.orthoCamera.top - this.orthoCamera.bottom) /
        Math.max(0.01, this.orthoCamera.zoom);
      const newDist =
        visibleHeight /
        (2 * Math.tan(THREE.MathUtils.degToRad(this.perspCamera.fov * 0.5)));
      _offsetVec
        .copy(this.orthoCamera.position)
        .sub(target)
        .normalize()
        .multiplyScalar(Math.max(0.04, newDist));
      this.perspCamera.position.copy(target).add(_offsetVec);
      this.perspCamera.up.copy(this.orthoCamera.up);
      this.perspCamera.lookAt(target);
      this.perspCamera.aspect = aspect;
      this.perspCamera.updateProjectionMatrix();
      this.activeCamera = this.perspCamera;
      if (this.viewKey === 'ortho') {
        this.viewKey = 'perspective';
      }
    }

    this.orbitControls.object = this.activeCamera;
    this.transformControls.camera = this.activeCamera;
    this.orbitControls.update();
    this.emitCameraBasis(true);
    this.requestRender();
  }

  private computeVisibleObjectBounds(
    root: THREE.Object3D,
    outBox: THREE.Box3
  ): void {
    root.updateMatrixWorld(true);
    outBox.makeEmpty();

    const visit = (node: THREE.Object3D): void => {
      if (!node.visible) return;
      if (
        node instanceof THREE.Mesh ||
        node instanceof THREE.Line ||
        node instanceof THREE.LineSegments ||
        node instanceof THREE.Points
      ) {
        const geo = node.geometry as THREE.BufferGeometry | undefined;
        const pos = geo?.getAttribute('position');
        if (geo && pos && pos.count > 0) {
          if (!geo.boundingBox) {
            geo.computeBoundingBox();
          }
          if (geo.boundingBox && !geo.boundingBox.isEmpty()) {
            _childBox.copy(geo.boundingBox).applyMatrix4(node.matrixWorld);
            outBox.union(_childBox);
          }
        }
      }
      const children = node.children;
      for (let i = 0; i < children.length; i++) {
        visit(children[i]);
      }
    };

    visit(root);
  }

  private resolveFocusBounds(outBox: THREE.Box3): {
    hasBounds: boolean;
    isCustom: boolean;
    forwardSignZ: 1 | -1;
  } {
    outBox.makeEmpty();
    for (const p of this.plugins) {
      if (typeof p.instance.getCustomFocusBounds === 'function') {
        const res = p.instance.getCustomFocusBounds(outBox);
        if (res && !outBox.isEmpty()) {
          const forwardSignZ =
            typeof res === 'object' && res.forwardSignZ === -1 ? -1 : 1;
          return { hasBounds: true, isCustom: true, forwardSignZ };
        }
        outBox.makeEmpty();
      }
    }

    this.computeVisibleObjectBounds(this.subjectRoot, outBox);
    return {
      hasBounds: !outBox.isEmpty(),
      isCustom: false,
      forwardSignZ: 1,
    };
  }

  private computeFitDistanceForBox(
    size: THREE.Vector3,
    isCustom: boolean
  ): { fitDist: number; orthoHeight: number } {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;

    const halfFovRad = THREE.MathUtils.degToRad(this.perspCamera.fov * 0.5);
    const tanHalfVert = Math.max(0.15, Math.tan(halfFovRad));
    const tanHalfHoriz = Math.max(0.15, tanHalfVert * aspect);

    const sx = Math.max(0.01, size.x);
    const sy = Math.max(0.01, size.y);
    const sz = Math.max(0.01, size.z);
    const maxHorizHalf = Math.max(sx, sz) * 0.5;
    const margin = isCustom ? 1.18 : 1.06;
    const depthPad = isCustom ? maxHorizHalf : maxHorizHalf * 0.45;

    const distVert = (sy * 0.5 * margin) / tanHalfVert + depthPad;
    const distHoriz = (maxHorizHalf * margin) / tanHalfHoriz + depthPad;
    const fitDist = Math.max(0.06, distVert, distHoriz);
    const orthoHeight = Math.max(
      sy * 1.18,
      (maxHorizHalf * 2 * 1.18) / Math.max(0.2, aspect)
    );
    return { fitDist, orthoHeight };
  }

  private syncCameraClipAndControlsForFocus(
    box: THREE.Box3,
    fitDist: number,
    orthoHeight: number
  ): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;

    const maxCoord = Math.max(
      1,
      Math.abs(box.min.x),
      Math.abs(box.max.x),
      Math.abs(box.min.y),
      Math.abs(box.max.y),
      Math.abs(box.min.z),
      Math.abs(box.max.z)
    );
    const span = Math.max(
      0.02,
      box.max.x - box.min.x,
      box.max.y - box.min.y,
      box.max.z - box.min.z
    );

    this.perspCamera.near = Math.max(0.002, Math.min(0.05, fitDist * 0.015));
    this.perspCamera.far = Math.max(
      100,
      maxCoord * 12 + fitDist * 30 + span * 40
    );
    this.perspCamera.updateProjectionMatrix();

    this.orthoCamera.left = (-orthoHeight * aspect) / 2;
    this.orthoCamera.right = (orthoHeight * aspect) / 2;
    this.orthoCamera.top = orthoHeight / 2;
    this.orthoCamera.bottom = -orthoHeight / 2;
    this.orthoCamera.near = -this.perspCamera.far;
    this.orthoCamera.far = this.perspCamera.far;
    this.orthoCamera.updateProjectionMatrix();

    this.orbitControls.minDistance = Math.max(
      0.02,
      Math.min(0.55, fitDist * 0.14)
    );
    this.orbitControls.maxDistance = Math.max(
      14,
      maxCoord * 6 + fitDist * 14
    );
  }

  public setCameraPreset(preset: CameraPreset): void {
    const focus = this.resolveFocusBounds(_box);
    const target = this.orbitControls.target.clone();
    let dist = Math.max(0.08, this.activeCamera.position.distanceTo(target));
    let targetOrthoZoom = this.orthoCamera.zoom;

    if (focus.hasBounds) {
      _box.getCenter(_boxCenter);
      _box.getSize(_boxSize);
      _boxCenter.y =
        _box.min.y + _boxSize.y * (focus.isCustom ? 0.5 : 0.52);
      target.copy(_boxCenter);
      const { fitDist, orthoHeight } = this.computeFitDistanceForBox(
        _boxSize,
        focus.isCustom
      );
      this.syncCameraClipAndControlsForFocus(_box, fitDist, orthoHeight);
      dist = fitDist;
      targetOrthoZoom = 1;
    } else {
      dist = Math.max(1.6, Math.min(5, dist));
    }

    const fwdSign = focus.forwardSignZ;
    const nextPos = new THREE.Vector3();
    const nextUp = new THREE.Vector3(0, 1, 0);

    switch (preset) {
      case 'front':
        nextPos.set(target.x, target.y, target.z + dist * fwdSign);
        this.viewKey = 'front';
        break;
      case 'back':
        nextPos.set(target.x, target.y, target.z - dist * fwdSign);
        this.viewKey = 'back';
        break;
      case 'right':
        nextPos.set(target.x + dist * fwdSign, target.y, target.z);
        this.viewKey = 'right';
        break;
      case 'left':
        nextPos.set(target.x - dist * fwdSign, target.y, target.z);
        this.viewKey = 'left';
        break;
      case 'top':
        nextPos.set(target.x, target.y + dist, target.z + dist * 0.002 * fwdSign);
        nextUp.set(0, 1, 0);
        this.viewKey = 'top';
        break;
      case 'bottom':
        nextPos.set(target.x, target.y - dist, target.z + dist * 0.002 * fwdSign);
        nextUp.set(0, 1, 0);
        this.viewKey = 'bottom';
        break;
      case 'home':
      default:
        if (focus.hasBounds) {
          _offsetVec
            .set(0.18 * fwdSign, 0.06, 0.98 * fwdSign)
            .normalize()
            .multiplyScalar(dist);
          nextPos.copy(target).add(_offsetVec);
        } else {
          target.set(0, 0.96, 0);
          nextPos.set(0.42, 1.08, 2.38);
        }
        this.viewKey =
          this.projection === 'orthographic' ? 'ortho' : 'perspective';
        break;
    }

    this.transition = {
      active: true,
      targetPos: nextPos,
      targetLookAt: target,
      targetUp: nextUp,
      targetOrthoZoom,
    };
    this.lastTickTime = performance.now();
    this.emitCameraBasis(true);
    this.requestRender();
  }

  public frameModel(): void {
    const focus = this.resolveFocusBounds(_box);
    if (!focus.hasBounds) {
      this.setCameraPreset('home');
      return;
    }

    _box.getCenter(_boxCenter);
    _box.getSize(_boxSize);
    _boxCenter.y = _box.min.y + _boxSize.y * (focus.isCustom ? 0.5 : 0.52);

    const { fitDist, orthoHeight } = this.computeFitDistanceForBox(
      _boxSize,
      focus.isCustom
    );
    this.syncCameraClipAndControlsForFocus(_box, fitDist, orthoHeight);

    _offsetVec
      .copy(this.activeCamera.position)
      .sub(this.orbitControls.target);
    if (_offsetVec.lengthSq() < 1e-6) {
      _offsetVec.set(
        0.18 * focus.forwardSignZ,
        0.06,
        0.98 * focus.forwardSignZ
      );
    }
    _offsetVec.normalize().multiplyScalar(fitDist);

    this.transition = {
      active: true,
      targetPos: _boxCenter.clone().add(_offsetVec),
      targetLookAt: _boxCenter.clone(),
      targetUp: new THREE.Vector3(0, 1, 0),
      targetOrthoZoom: 1,
    };
    this.lastTickTime = performance.now();
    this.requestRender();
  }

  public orbitByDelta(dx: number, dy: number): void {
    this.transition.active = false;
    const target = this.orbitControls.target;
    _offsetVec.copy(this.activeCamera.position).sub(target);
    _spherical.setFromVector3(_offsetVec);
    _spherical.theta -= dx * 0.011;
    _spherical.phi = THREE.MathUtils.clamp(
      _spherical.phi - dy * 0.011,
      0.04,
      Math.PI - 0.04
    );
    _offsetVec.setFromSpherical(_spherical);
    this.activeCamera.position.copy(target).add(_offsetVec);
    this.activeCamera.up.set(0, 1, 0);
    this.activeCamera.lookAt(target);
    this.orbitControls.update();
    this.viewKey =
      this.projection === 'orthographic' ? 'ortho' : 'perspective';
    this.emitCameraBasis(true);
    this.requestRender();
  }

  private emitCameraBasis(force: boolean): void {
    const now = performance.now();
    if (!force && now - this.lastBasisEmit < 28) return;
    this.lastBasisEmit = now;

    this.activeCamera.updateMatrixWorld();
    _camMatrix.copy(this.activeCamera.matrixWorldInverse);
    this.callbacks.onCameraBasisChange({
      matrixElements: Array.from(_camMatrix.elements),
      projection: this.projection,
      viewKey: this.viewKey,
    });
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();

    const orthoHeight = this.orthoCamera.top - this.orthoCamera.bottom;
    this.orthoCamera.left = (-orthoHeight * aspect) / 2;
    this.orthoCamera.right = (orthoHeight * aspect) / 2;
    this.orthoCamera.updateProjectionMatrix();

    this.renderer.setSize(width, height);
    this.requestRender();
  }

  private afterSoftwareDraw(cb: () => void): void {
    const backend = this.renderer.backend as unknown as InternalWebGPUBackend;
    const gl = backend?.gl;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  public requestRender(): void {
    if (this.disposed) return;
    if (!this.rendererReady) {
      this.renderDirty = true;
      return;
    }
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;

    this.frameId = requestAnimationFrame((now) => {
      if (this.disposed || !this.rendererReady) {
        this.renderBusy = false;
        return;
      }
      this.renderDirty = false;
      const dt = Math.min(
        0.05,
        Math.max(0.001, (now - this.lastTickTime) / 1000)
      );
      this.lastTickTime = now;

      let keepAnimating = false;

      if (this.transition.active) {
        const alpha = 1 - Math.exp(-12 * dt);
        this.activeCamera.position.lerp(this.transition.targetPos, alpha);
        this.orbitControls.target.lerp(this.transition.targetLookAt, alpha);
        this.activeCamera.up.lerp(this.transition.targetUp, alpha).normalize();

        if (this.projection === 'orthographic') {
          this.orthoCamera.zoom = THREE.MathUtils.lerp(
            this.orthoCamera.zoom,
            this.transition.targetOrthoZoom,
            alpha
          );
          this.orthoCamera.updateProjectionMatrix();
        }

        this.activeCamera.lookAt(this.orbitControls.target);
        this.emitCameraBasis(false);

        const posDist = this.activeCamera.position.distanceTo(
          this.transition.targetPos
        );
        const targetDist = this.orbitControls.target.distanceTo(
          this.transition.targetLookAt
        );

        const arriveEps = Math.max(
          0.0005,
          this.transition.targetPos.distanceTo(this.transition.targetLookAt) *
            0.002
        );

        if (posDist < arriveEps && targetDist < arriveEps) {
          this.activeCamera.position.copy(this.transition.targetPos);
          this.orbitControls.target.copy(this.transition.targetLookAt);
          this.activeCamera.up.copy(this.transition.targetUp);
          this.activeCamera.lookAt(this.orbitControls.target);
          if (this.projection === 'orthographic') {
            this.orthoCamera.zoom = this.transition.targetOrthoZoom;
            this.orthoCamera.updateProjectionMatrix();
          }
          this.transition.active = false;
          const prevDamping = this.orbitControls.enableDamping;
          this.orbitControls.enableDamping = false;
          this.orbitControls.update();
          this.orbitControls.enableDamping = prevDamping;
          this.emitCameraBasis(true);
        } else {
          keepAnimating = true;
        }
      } else if (this.orbitControls.enableDamping) {
        const changed = this.orbitControls.update();
        if (changed) keepAnimating = true;
      }

      // Advance registered plugins (e.g. WebGPU Chaos / Niagara hair physics)
      const nowSec = now * 0.001;
      for (const p of this.plugins) {
        if (p.instance.onTick?.(dt, nowSec)) {
          keepAnimating = true;
        }
      }

      this.renderer.render(this.scene, this.activeCamera);

      const done = () => {
        this.renderBusy = false;
        if (this.renderDirty || keepAnimating) {
          this.requestRender();
        }
      };

      if (this.isSoftwareGl && this.backendKind !== 'webgpu') {
        this.afterSoftwareDraw(done);
      } else {
        done();
      }
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.resizeObserver.disconnect();

    const canvas = this.renderer.domElement;
    this.unbindCanvasEvents(canvas);
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    window.removeEventListener('pointerup', this.onWindowPointerUp);

    for (const p of this.plugins) {
      p.instance.dispose?.();
    }
    this.plugins = [];

    this.orbitControls.dispose();
    this.transformControls.dispose();
    this.splitIndicatorLine.geometry.dispose();
    (this.splitIndicatorLine.material as THREE.Material).dispose();
    this.clearDefaultFallbackGroup();

    if (this.rendererReady) {
      try {
        this.renderer.dispose();
      } catch {
        // Ignore if disposed during async init
      }
    }
    if (canvas.parentElement === this.container) {
      this.container.removeChild(canvas);
    }
  }
}
