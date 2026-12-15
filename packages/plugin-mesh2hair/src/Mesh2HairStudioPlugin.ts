import * as THREE from 'three/webgpu';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type {
  ManipMode,
  StudioPlugin,
  StudioPluginContext,
  StudioPluginInstance,
  StudioPointerEventContext,
} from '@vibegameengine/studio-engine';
import {
  ChaosHairSimulator,
  Mesh2HairPipeline,
  applyBrushSculptDab,
  applyScissorsCutStroke,
  captureStrandSculptSnapshot,
  countActiveStrands,
  countStrandsByGroomGroup,
  createCoordinateTransformer,
  createDefaultChaosPhysicsConfig,
  createDefaultGroomExportTransform,
  createDefaultGroomSculptConfig,
  createGroomExportFilter,
  createStylizedHairMaterial,
  isIdentityGroomExportTransform,
  resolveExportGroupIdList,
  resolveGenerationMethod,
  sanitizeGroomExportTransform,
  updateHairBufferGeometryFromCloud,
  updateHairShaderUniforms,
  type ChaosPhysicsConfig,
  type GroomCoordinateSpace,
  type GroomExportBoundsCm,
  type GroomExportFilter,
  type GroomExportTransform,
  type GroomPhysicalExportMetrics,
  type GroomSculptConfig,
  type HairRootPoint,
  type HairShaderConfig,
  type Mesh2HairPipelineConfig,
  type PipelineRunOptions,
  type SculptViewportContext,
  type SerializedHairCurveDocument,
  type StrandSculptSnapshot,
  type StylizedHairMaterial,
} from './mesh2hair';
import type {
  ExportPreviewConfig,
  HairViewportSettings,
  Mesh2HairPluginCallbacks,
  Mesh2HairPluginController,
  SemanticBrushConfig,
  TargetHeadSummary,
  WizardStepId,
} from './types';

export interface CreateMesh2HairPluginOptions {
  initialConfig: Mesh2HairPipelineConfig;
  initialViewport: HairViewportSettings;
  callbacks: Mesh2HairPluginCallbacks;
}

const _localHitPoint = new THREE.Vector3();
const _localHitNormal = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 0, 1);
const _cursorQuat = new THREE.Quaternion();
const _mirrorNormal = new THREE.Vector3();
const _invRootMatrix = new THREE.Matrix4();
const _normalMat = new THREE.Matrix3();
const _sculptMvp = new THREE.Matrix4();
const _sculptInvModel = new THREE.Matrix4();
const _sculptCamPos = new THREE.Vector3();
const _sculptCamFwd = new THREE.Vector3();
const _sculptCamRight = new THREE.Vector3();
const _sculptCamUp = new THREE.Vector3();

const ZONE_BRUSH_COLORS: Record<number, [number, number, number]> = {
  '-1': [0.55, 0.62, 0.75], // Auto
  0: [0.3, 0.32, 0.37], // Excluded / Skin
  1: [0.96, 0.52, 0.14], // 0: head_hair (Warm Amber)
  2: [0.95, 0.27, 0.44], // 1: mustache (Rose)
  3: [0.22, 0.82, 0.56], // 2: beard (Emerald)
  4: [0.22, 0.75, 0.96], // 3: stubble (Sky Cyan)
  5: [0.72, 0.48, 0.98], // 4: eyebrows (Violet)
};

function buildCircleRingGeometry(segments = 40): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0));
  }
  return new THREE.BufferGeometry().setFromPoints(pts);
}

/**
 * Builds a compact UE5 Z-Up Pivot Triad + Neck Base Ring at `(pivotX, pivotY, pivotZ)` in normalized Three.js space:
 * - Red (`#ef4444`): UE5 `+X` Forward (`+Z` in Three.js, pointing toward nose)
 * - Green (`#22c55e`): UE5 `+Y` Right (`-X` in Three.js, pointing toward character's right ear)
 * - Blue (`#3b82f6`): UE5 `+Z` Up (`+Y` in Three.js, pointing upward toward crown from `Z = 150 cm`)
 */
function buildUE5PivotTriadGeometry(
  pivotThree: [number, number, number],
  baseCmPerNormalizedUnit: number
): THREE.BufferGeometry {
  const [px, py, pz] = pivotThree;
  const invCm = 1 / Math.max(1e-4, baseCmPerNormalizedUnit);
  const lenFwd = 12 * invCm;
  const lenRight = 12 * invCm;
  const lenUp = 16 * invCm;
  const ringR = 7.5 * invCm;
  const ringSegs = 28;

  const totalSegs = 3 + ringSegs;
  const positions = new Float32Array(totalSegs * 2 * 3);
  const colors = new Float32Array(totalSegs * 2 * 3);
  let cursor = 0;

  const pushSeg = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    r: number,
    g: number,
    b: number
  ) => {
    positions[cursor] = ax;
    positions[cursor + 1] = ay;
    positions[cursor + 2] = az;
    colors[cursor] = r;
    colors[cursor + 1] = g;
    colors[cursor + 2] = b;
    cursor += 3;

    positions[cursor] = bx;
    positions[cursor + 1] = by;
    positions[cursor + 2] = bz;
    colors[cursor] = r;
    colors[cursor + 1] = g;
    colors[cursor + 2] = b;
    cursor += 3;
  };

  // UE5 +X Forward (Red) -> Three.js +Z
  pushSeg(px, py, pz, px, py, pz + lenFwd, 0.96, 0.3, 0.28);
  // UE5 +Y Character Right (Green) -> Three.js -X
  pushSeg(px, py, pz, px - lenRight, py, pz, 0.22, 0.85, 0.48);
  // UE5 +Z Up (Blue) -> Three.js +Y
  pushSeg(px, py, pz, px, py + lenUp, pz, 0.28, 0.62, 0.98);

  // Subtle horizontal pivot ring at Z_ue = 150 cm
  for (let i = 0; i < ringSegs; i++) {
    const a0 = (i / ringSegs) * Math.PI * 2;
    const a1 = ((i + 1) / ringSegs) * Math.PI * 2;
    pushSeg(
      px + Math.cos(a0) * ringR,
      py,
      pz + Math.sin(a0) * ringR,
      px + Math.cos(a1) * ringR,
      py,
      pz + Math.sin(a1) * ringR,
      0.96,
      0.58,
      0.18
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Self-contained Mesh2Hair Grooming, Sculpting & WebGPU Chaos/Niagara Physics Plugin
 * mounted onto `@vibegameengine/studio-engine` (`StudioViewportEngine`).
 */
class Mesh2HairPluginRuntime
  implements
    StudioPluginInstance<Mesh2HairPluginController>,
    Mesh2HairPluginController
{
  public readonly api: Mesh2HairPluginController = this;

  private ctx: StudioPluginContext;
  private callbacks: Mesh2HairPluginCallbacks;

  // WebGPU Scene Layers (mounted into rightClipGroup, leftClipGroup, and subjectRoot)
  private hairMesh: THREE.Mesh;
  private hairMaterial: StylizedHairMaterial;
  private mannequinMesh: THREE.Mesh;
  private mannequinMaterial: THREE.MeshStandardNodeMaterial;
  private fullMannequinGeo: THREE.BufferGeometry | null = null;
  private faceOnlyMannequinGeo: THREE.BufferGeometry | null = null;
  private keyedPreviewGeo: THREE.BufferGeometry | null = null;
  private originalContainer: THREE.Group;

  // Step 2: 5-Zone Semantic Segmentation Overlay & 3D Brush Cursor
  private semanticZonesMesh: THREE.Mesh;
  private semanticZonesMaterial: THREE.MeshStandardNodeMaterial;
  private brushCursorPrimary: THREE.Line;
  private brushCursorPrimaryMat: THREE.LineBasicNodeMaterial;
  private brushCursorMirror: THREE.Line;
  private brushCursorMirrorMat: THREE.LineBasicNodeMaterial;

  // Step 3: Macro-Locks, Flow Guides & Growth Zone Stems
  private macroLocksGroup: THREE.Group;
  private macroLocksMesh: THREE.Mesh;
  private macroLocksMaterial: THREE.MeshStandardNodeMaterial;
  private macroLockSpinesLines: THREE.LineSegments;
  private macroLockSpinesMaterial: THREE.LineBasicNodeMaterial;
  private flowGuidesLines: THREE.LineSegments;
  private flowGuidesMaterial: THREE.LineBasicNodeMaterial;
  private growthZoneLines: THREE.LineSegments;
  private growthZoneMaterial: THREE.LineBasicNodeMaterial;

  // Step 4: Chaos / Niagara Physics Colliders, True Physical Export Preview & Native Target .GLB Fit
  private colliderLines: THREE.LineSegments;
  private colliderLinesMaterial: THREE.LineBasicNodeMaterial;
  private exportPreviewGroup: THREE.Group;
  private exportPreviewHairMesh: THREE.Mesh;
  private exportPreviewHairMaterial: THREE.MeshStandardNodeMaterial;
  private exportPreviewGuidesLines: THREE.LineSegments;
  private exportPreviewGuidesMaterial: THREE.LineBasicNodeMaterial;
  private exportPreviewAxesLines: THREE.LineSegments;
  private exportPreviewAxesMaterial: THREE.LineBasicNodeMaterial;
  private targetHeadPreviewContainer: THREE.Group;
  private targetGltfLoader = new GLTFLoader();
  private targetHeadSummary: TargetHeadSummary | null = null;
  private targetHeadVersion = 0;
  private framedTargetHeadVersion = -1;
  private isNativeTargetFramingActive = false;
  private isClosePhysicalInspectionActive = false;

  // Blender-style Tab Edit Mode: Editable 3D Growth Root Nodes + Parting Curve + Gizmo Anchor
  private rootEditGroup: THREE.Group;
  private rootEditAnchor: THREE.Object3D;
  private rootConnectorLine: THREE.Line;
  private rootConnectorMaterial: THREE.LineBasicNodeMaterial;
  private rootNodeCoreGeo: THREE.SphereGeometry;
  private rootNodeHaloGeo: THREE.SphereGeometry;
  private rootNodePickGeo: THREE.SphereGeometry;
  private rootNodeSelectedMat: THREE.MeshBasicNodeMaterial;
  private rootNodeDefaultMat: THREE.MeshBasicNodeMaterial;
  private rootNodeHaloSelectedMat: THREE.MeshBasicNodeMaterial;
  private rootNodeHaloDefaultMat: THREE.MeshBasicNodeMaterial;
  private rootNodePickMat: THREE.MeshBasicNodeMaterial;
  private rootNodeGroups: THREE.Group[] = [];
  private rootNodePickMeshes: THREE.Mesh[] = [];

  // Core Mesh2Hair Pipeline & Chaos Simulator
  private pipeline = new Mesh2HairPipeline();
  private simulator = new ChaosHairSimulator();
  private currentConfig: Mesh2HairPipelineConfig;
  private viewportSettings: HairViewportSettings;
  private physicsConfig: ChaosPhysicsConfig = createDefaultChaosPhysicsConfig();
  private brushConfig: SemanticBrushConfig = {
    enabled: false,
    targetZoneCode: 1,
    radius: 0.065,
    mirrorX: true,
  };
  private sculptConfig: GroomSculptConfig = createDefaultGroomSculptConfig();
  private exportPreview: ExportPreviewConfig = {
    enabled: false,
    showGuides: true,
    showTargetHead: true,
    transform: createDefaultGroomExportTransform(),
    filter: createGroomExportFilter('allHair'),
  };
  private exportPreviewGeoKey = '';
  private exportPreviewStrandsVersion = 0;
  private wizardStep: WizardStepId = 'model';

  // Interactive modal tool state
  private manualOverrides: Int8Array | null = null;
  private manualUndoStack: Int8Array[] = [];
  private manualVersionCounter = 0;
  private isBrushPainting = false;
  private brushStrokeMutated = false;
  private lastHoverRaycastTime = 0;

  // Growth Root Edit Mode state
  private rootEditMode = false;
  private workingRootPoints: HairRootPoint[] = [];
  private selectedRootIndex = 0;
  private isDraggingRootSurface = false;
  private rootSurfaceDragMoved = false;
  private isSyncingRootAnchor = false;

  // Hair Curves Sculpt state
  private isSculpting = false;
  private sculptStrokeMutated = false;
  private hasSculptEdits = false;
  private sculptLastX = 0;
  private sculptLastY = 0;
  private sculptCutStartX = 0;
  private sculptCutStartY = 0;
  private sculptPointerInside = false;
  private sculptHoverX = 0;
  private sculptHoverY = 0;
  private sculptAltHeld = false;
  private lastTimings = {
    analyzeMs: 0,
    segmentMs: 0,
    traceMs: 0,
    geometryMs: 0,
    totalMs: 0,
  };

  private isDraggingPhysicsHead = false;
  private lastDragClientX = 0;
  private lastDragClientY = 0;

  private get isHairStep(): boolean {
    return this.wizardStep === 'shape' || this.wizardStep === 'simulation';
  }

  constructor(
    ctx: StudioPluginContext,
    options: CreateMesh2HairPluginOptions
  ) {
    this.ctx = ctx;
    this.callbacks = options.callbacks;
    this.currentConfig = {
      segmentation: { ...options.initialConfig.segmentation },
      trace: { ...options.initialConfig.trace },
      geometry: { ...options.initialConfig.geometry },
      shader: { ...options.initialConfig.shader },
    };
    this.viewportSettings = { ...options.initialViewport };

    const isSoftware = ctx.isSoftwareRasterizer();

    // 1. Converted Right-Side Layers (inside WebGPU rightClipGroup)
    this.hairMaterial = createStylizedHairMaterial(
      options.initialConfig.shader,
      []
    );
    this.hairMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      this.hairMaterial
    );
    this.hairMesh.name = 'StylizedHairMesh';
    this.hairMesh.frustumCulled = false;
    ctx.rightClipGroup.add(this.hairMesh);

    // Shared Physical Export Preview & Native MetaHuman Target .GLB Fit Group
    this.exportPreviewGroup = new THREE.Group();
    this.exportPreviewGroup.name = 'UE5ExportTransformPreviewGroup';
    this.exportPreviewGroup.visible = false;

    this.exportPreviewHairMaterial = new THREE.MeshStandardNodeMaterial({
      vertexColors: true,
      roughness: 0.44,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    this.exportPreviewHairMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      this.exportPreviewHairMaterial
    );
    this.exportPreviewHairMesh.name = 'UE5ExportPreviewStrands';
    this.exportPreviewHairMesh.frustumCulled = false;
    this.exportPreviewHairMesh.castShadow = !isSoftware;
    this.exportPreviewHairMesh.receiveShadow = true;
    this.exportPreviewGroup.add(this.exportPreviewHairMesh);

    this.targetHeadPreviewContainer = new THREE.Group();
    this.targetHeadPreviewContainer.name = 'MetaHumanTargetHeadPreview';
    this.targetHeadPreviewContainer.visible = false;
    this.exportPreviewGroup.add(this.targetHeadPreviewContainer);

    this.exportPreviewGuidesMaterial = new THREE.LineBasicNodeMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
    });
    this.exportPreviewGuidesLines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      this.exportPreviewGuidesMaterial
    );
    this.exportPreviewGuidesLines.name = 'UE5ExportPreviewGuides';
    this.exportPreviewGuidesLines.frustumCulled = false;
    this.exportPreviewGuidesLines.renderOrder = 5;
    this.exportPreviewGroup.add(this.exportPreviewGuidesLines);

    this.exportPreviewAxesMaterial = new THREE.LineBasicNodeMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    this.exportPreviewAxesLines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      this.exportPreviewAxesMaterial
    );
    this.exportPreviewAxesLines.name = 'UE5ExportPreviewPivotAxes';
    this.exportPreviewAxesLines.frustumCulled = false;
    this.exportPreviewAxesLines.renderOrder = 14;
    this.exportPreviewGroup.add(this.exportPreviewAxesLines);

    this.mannequinMaterial = new THREE.MeshStandardNodeMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });
    this.mannequinMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      this.mannequinMaterial
    );
    this.mannequinMesh.name = 'StudioMannequinBase';
    this.mannequinMesh.receiveShadow = true;
    this.mannequinMesh.castShadow = !isSoftware;
    ctx.rightClipGroup.add(this.mannequinMesh);

    this.semanticZonesMaterial = new THREE.MeshStandardNodeMaterial({
      vertexColors: true,
      roughness: 0.58,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    this.semanticZonesMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      this.semanticZonesMaterial
    );
    this.semanticZonesMesh.name = 'SemanticZonesPreview';
    this.semanticZonesMesh.visible = options.initialViewport.showSemanticZones;
    this.semanticZonesMesh.receiveShadow = true;
    this.semanticZonesMesh.castShadow = !isSoftware;
    ctx.rightClipGroup.add(this.semanticZonesMesh);

    this.macroLocksGroup = new THREE.Group();
    this.macroLocksGroup.name = 'MacroLocksDecompositionPreview';
    this.macroLocksMaterial = new THREE.MeshStandardNodeMaterial({
      vertexColors: true,
      roughness: 0.62,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    this.macroLocksMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      this.macroLocksMaterial
    );
    this.macroLocksMesh.castShadow = !isSoftware;
    this.macroLocksMesh.receiveShadow = true;
    this.macroLocksGroup.add(this.macroLocksMesh);

    this.macroLockSpinesMaterial = new THREE.LineBasicNodeMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });
    this.macroLockSpinesLines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      this.macroLockSpinesMaterial
    );
    this.macroLockSpinesLines.renderOrder = 7;
    this.macroLocksGroup.add(this.macroLockSpinesLines);
    this.macroLocksGroup.visible = options.initialViewport.showMacroLocks;
    ctx.rightClipGroup.add(this.macroLocksGroup);

    // 2. Original Source Left-Side Layer (inside WebGPU leftClipGroup)
    this.originalContainer = new THREE.Group();
    this.originalContainer.name = 'OriginalSourcePreview';
    this.originalContainer.visible = false;
    ctx.leftClipGroup.add(this.originalContainer);

    // 3. Unclipped Diagnostic Guides, 3D Brush Rings & Root Edit Handles (inside subjectRoot)
    const ringGeo = buildCircleRingGeometry(40);
    this.brushCursorPrimaryMat = new THREE.LineBasicNodeMaterial({
      color: '#f58220',
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });
    this.brushCursorPrimary = new THREE.Line(
      ringGeo,
      this.brushCursorPrimaryMat
    );
    this.brushCursorPrimary.renderOrder = 12;
    this.brushCursorPrimary.visible = false;
    ctx.subjectRoot.add(this.brushCursorPrimary);

    this.brushCursorMirrorMat = new THREE.LineBasicNodeMaterial({
      color: '#f58220',
      depthTest: false,
      transparent: true,
      opacity: 0.42,
    });
    this.brushCursorMirror = new THREE.Line(
      ringGeo.clone(),
      this.brushCursorMirrorMat
    );
    this.brushCursorMirror.renderOrder = 12;
    this.brushCursorMirror.visible = false;
    ctx.subjectRoot.add(this.brushCursorMirror);

    this.flowGuidesMaterial = new THREE.LineBasicNodeMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
    });
    this.flowGuidesLines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      this.flowGuidesMaterial
    );
    this.flowGuidesLines.visible = options.initialViewport.showFlowGuides;
    ctx.subjectRoot.add(this.flowGuidesLines);

    this.growthZoneMaterial = new THREE.LineBasicNodeMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthTest: false,
    });
    this.growthZoneLines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      this.growthZoneMaterial
    );
    this.growthZoneLines.renderOrder = 6;
    this.growthZoneLines.visible = options.initialViewport.showGrowthZone;
    ctx.subjectRoot.add(this.growthZoneLines);

    this.colliderLinesMaterial = new THREE.LineBasicNodeMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      depthTest: false,
    });
    this.colliderLines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      this.colliderLinesMaterial
    );
    this.colliderLines.renderOrder = 8;
    this.colliderLines.visible = false;
    ctx.subjectRoot.add(this.colliderLines);

    this.rootEditGroup = new THREE.Group();
    this.rootEditGroup.name = 'GrowthRootEditNodes';
    this.rootEditGroup.visible = false;
    ctx.subjectRoot.add(this.rootEditGroup);

    this.rootEditAnchor = new THREE.Object3D();
    this.rootEditAnchor.name = 'GrowthRootGizmoAnchor';
    ctx.subjectRoot.add(this.rootEditAnchor);

    this.rootConnectorMaterial = new THREE.LineBasicNodeMaterial({
      color: '#f58220',
      transparent: true,
      opacity: 0.78,
      depthTest: false,
    });
    this.rootConnectorLine = new THREE.Line(
      new THREE.BufferGeometry(),
      this.rootConnectorMaterial
    );
    this.rootConnectorLine.renderOrder = 21;
    this.rootEditGroup.add(this.rootConnectorLine);

    this.rootNodeCoreGeo = new THREE.SphereGeometry(0.022, 18, 14);
    this.rootNodeHaloGeo = new THREE.SphereGeometry(0.038, 16, 12);
    this.rootNodePickGeo = new THREE.SphereGeometry(0.048, 10, 8);
    this.rootNodeSelectedMat = new THREE.MeshBasicNodeMaterial({
      color: '#f58220',
      depthTest: false,
      transparent: true,
      opacity: 0.98,
    });
    this.rootNodeDefaultMat = new THREE.MeshBasicNodeMaterial({
      color: '#38d39f',
      depthTest: false,
      transparent: true,
      opacity: 0.92,
    });
    this.rootNodeHaloSelectedMat = new THREE.MeshBasicNodeMaterial({
      color: '#ffd6a5',
      depthTest: false,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.rootNodeHaloDefaultMat = new THREE.MeshBasicNodeMaterial({
      color: '#a7f3d0',
      depthTest: false,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    });
    this.rootNodePickMat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
    });

    this.applyViewportSettings(options.initialViewport);
  }

  // ============================================================================
  // StudioPluginInstance Lifecycle Hooks
  // ============================================================================

  public onModelLoaded(rawScene: THREE.Object3D, name: string): void {
    const analyzed = this.pipeline.setSource(rawScene, name, 1.8);

    this.manualOverrides = new Int8Array(analyzed.totalTriangles);
    this.manualOverrides.fill(-1);
    this.manualUndoStack = [];
    this.manualVersionCounter = 0;
    this.currentConfig.segmentation = {
      ...this.currentConfig.segmentation,
      manualTriangleOverrides: this.manualOverrides,
      manualOverrideVersion: 0,
    };
    this.callbacks.onManualBrushChange?.(0, 0);

    this.clearOriginalContainer();
    const isSoftware = this.ctx.isSoftwareRasterizer();
    const previewClone = analyzed.normalizedSourceGroup.clone(true);
    previewClone.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        const clonedMat = Array.isArray(child.material)
          ? child.material.map((m: THREE.Material) => m.clone())
          : child.material.clone();
        child.material = clonedMat;
        child.castShadow = !isSoftware;
        child.receiveShadow = true;
      }
    });
    this.originalContainer.add(previewClone);

    this.executePipelineRun(this.currentConfig, {
      forceSegment: true,
      forceTrace: true,
    });
  }

  public onTick(dt: number): boolean {
    if (
      this.physicsConfig.enabled &&
      !(this.wizardStep === 'simulation' && this.exportPreview.enabled) &&
      this.simulator.isBound()
    ) {
      this.simulator.stepGpu(dt, this.physicsConfig, this.hairMaterial);
      this.simulator.applyHeadTransformToObject(this.mannequinMesh);
      if (this.physicsConfig.showColliders) {
        if (
          !this.simulator.updateColliderWireframeGeometry(
            this.colliderLines.geometry
          )
        ) {
          this.rebuildColliderWireframe();
        }
      }
      return true;
    }
    return false;
  }

  public onSunDirectionChange(sunDir: THREE.Vector3): void {
    updateHairShaderUniforms(
      this.hairMaterial,
      this.currentConfig.shader,
      sunDir
    );
  }

  public onManipModeChange(mode: ManipMode): boolean {
    if (this.rootEditMode) {
      if (mode === 'orbit') {
        this.attachRootEditGizmoIfNeeded();
        this.syncCanvasCursor();
        this.emitSculptOverlay();
        return true;
      }
      this.rootEditMode = false;
      this.rebuildRootNodeVisuals();
      this.applyDisplayVisibilityAndClipping();
    }
    this.syncCanvasCursor();
    this.emitSculptOverlay();
    return false;
  }

  public onTransformGizmoChange(object: THREE.Object3D): void {
    if (
      this.rootEditMode &&
      !this.isSyncingRootAnchor &&
      object === this.rootEditAnchor &&
      this.selectedRootIndex >= 0 &&
      this.selectedRootIndex < this.workingRootPoints.length
    ) {
      const p = this.rootEditAnchor.position;
      this.workingRootPoints[this.selectedRootIndex] = [p.x, p.y, p.z];
      this.syncRootNodesPositionsOnly();
    }
  }

  public onTransformGizmoCommit(object: THREE.Object3D): void {
    if (this.rootEditMode && object === this.rootEditAnchor) {
      this.callbacks.onRootPointsCommit?.(this.cloneWorkingRootPoints());
    }
  }

  public onPointerDown(
    e: PointerEvent,
    ptr: StudioPointerEventContext
  ): boolean {
    if (e.button !== 0) return false;
    const manipMode = this.ctx.getManipMode();

    // 1. Blender-style Tab Edit Mode for Growth Root Points
    if (this.rootEditMode) {
      if (this.ctx.isTransformGizmoHovered()) {
        return false;
      }

      if (e.shiftKey) {
        const hit = this.raycastSemanticSurface(ptr.raycaster);
        if (hit) {
          e.stopPropagation();
          this.addRootPoint([
            hit.pointLocal.x,
            hit.pointLocal.y,
            hit.pointLocal.z,
          ]);
        }
        return true;
      }

      this.ctx.subjectRoot.updateMatrixWorld(true);
      const nodeHits = ptr.raycaster.intersectObjects(
        this.rootNodePickMeshes,
        false
      );
      if (nodeHits.length > 0) {
        const idx = Number(nodeHits[0].object.userData.rootIndex);
        if (
          Number.isInteger(idx) &&
          idx >= 0 &&
          idx < this.workingRootPoints.length
        ) {
          this.selectRootPoint(idx);
          this.isDraggingRootSurface = true;
          this.rootSurfaceDragMoved = false;
          this.ctx.setOrbitEnabled(false);
          e.stopPropagation();
          return true;
        }
      }

      if (e.ctrlKey || e.metaKey) {
        const hit = this.raycastSemanticSurface(ptr.raycaster);
        if (
          hit &&
          this.selectedRootIndex >= 0 &&
          this.selectedRootIndex < this.workingRootPoints.length
        ) {
          this.workingRootPoints[this.selectedRootIndex] = [
            hit.pointLocal.x,
            hit.pointLocal.y,
            hit.pointLocal.z,
          ];
          this.syncRootAnchorFromSelected();
          this.syncRootNodesPositionsOnly();
          this.isDraggingRootSurface = true;
          this.rootSurfaceDragMoved = true;
          this.ctx.setOrbitEnabled(false);
          e.stopPropagation();
          this.ctx.requestRender();
          return true;
        }
      }

      return false;
    }

    if (e.shiftKey) return false;

    // 2. Blender-style Hair Curves Sculpt tools
    if (
      this.sculptConfig.enabled &&
      manipMode === 'orbit' &&
      !this.brushConfig.enabled &&
      !this.physicsConfig.enabled &&
      this.pipeline.getStrandCloud()
    ) {
      this.sculptPointerInside = true;
      this.sculptHoverX = ptr.localX;
      this.sculptHoverY = ptr.localY;
      this.sculptLastX = ptr.localX;
      this.sculptLastY = ptr.localY;
      this.sculptAltHeld = e.altKey;
      this.isSculpting = true;
      this.sculptStrokeMutated = false;
      this.ctx.setOrbitEnabled(false);
      e.stopPropagation();

      if (this.sculptConfig.tool === 'cut') {
        this.sculptCutStartX = ptr.localX;
        this.sculptCutStartY = ptr.localY;
        this.emitSculptOverlay();
        return true;
      }

      if (this.sculptConfig.tool !== 'comb') {
        this.performSculptBrushStep(
          ptr.localX,
          ptr.localY,
          0,
          0,
          e.altKey,
          ptr.width,
          ptr.height
        );
      }
      this.emitSculptOverlay();
      return true;
    }

    if (e.altKey) return false;

    // 3. 3D Semantic Brush LMB painting
    if (this.brushConfig.enabled && manipMode === 'orbit') {
      const hit = this.raycastSemanticSurface(ptr.raycaster);
      if (hit) {
        const surface = this.pipeline.getSurface();
        if (surface) {
          if (
            !this.manualOverrides ||
            this.manualOverrides.length !== surface.totalTriangles
          ) {
            this.manualOverrides = new Int8Array(surface.totalTriangles);
            this.manualOverrides.fill(-1);
          }
          this.manualUndoStack.push(new Int8Array(this.manualOverrides));
          if (this.manualUndoStack.length > 25) {
            this.manualUndoStack.shift();
          }
        }

        this.isBrushPainting = true;
        this.brushStrokeMutated = false;
        this.ctx.setOrbitEnabled(false);
        e.stopPropagation();
        this.updateBrushCursorFromHit(hit);
        this.applyBrushDabAtHit(hit);
        return true;
      }
    }

    // 4. Manual Head Drag in Chaos Physics Mode
    if (
      this.physicsConfig.enabled &&
      this.physicsConfig.headMotion === 'manualDrag' &&
      manipMode === 'orbit' &&
      !this.brushConfig.enabled
    ) {
      const targets: THREE.Object3D[] = [];
      if (this.mannequinMesh.visible) targets.push(this.mannequinMesh);
      if (this.hairMesh.visible) targets.push(this.hairMesh);
      const hits =
        targets.length > 0
          ? ptr.raycaster.intersectObjects(targets, false)
          : [];
      if (hits.length > 0) {
        this.isDraggingPhysicsHead = true;
        this.lastDragClientX = e.clientX;
        this.lastDragClientY = e.clientY;
        this.ctx.setOrbitEnabled(false);
        e.stopPropagation();
        return true;
      }
    }

    return false;
  }

  public onPointerMove(
    e: PointerEvent,
    ptr: StudioPointerEventContext
  ): boolean {
    const manipMode = this.ctx.getManipMode();

    if (this.isDraggingRootSurface) {
      const hit = this.raycastSemanticSurface(ptr.raycaster);
      if (
        hit &&
        this.selectedRootIndex >= 0 &&
        this.selectedRootIndex < this.workingRootPoints.length
      ) {
        this.workingRootPoints[this.selectedRootIndex] = [
          hit.pointLocal.x,
          hit.pointLocal.y,
          hit.pointLocal.z,
        ];
        this.rootSurfaceDragMoved = true;
        this.syncRootAnchorFromSelected();
        this.syncRootNodesPositionsOnly();
        this.ctx.requestRender();
      }
      return true;
    }

    if (this.isDraggingPhysicsHead) {
      const dx = e.clientX - this.lastDragClientX;
      const dy = e.clientY - this.lastDragClientY;
      this.lastDragClientX = e.clientX;
      this.lastDragClientY = e.clientY;
      this.simulator.addManualHeadDelta(dx * 0.0085, dy * 0.0065);
      this.ctx.requestRender();
      return true;
    }

    if (
      this.sculptConfig.enabled &&
      manipMode === 'orbit' &&
      !this.rootEditMode &&
      !this.brushConfig.enabled &&
      !this.physicsConfig.enabled
    ) {
      this.sculptPointerInside = ptr.insideCanvas;
      this.sculptHoverX = ptr.localX;
      this.sculptHoverY = ptr.localY;
      this.sculptAltHeld = e.altKey;

      if (this.isSculpting && this.sculptConfig.tool !== 'cut') {
        const dx = ptr.localX - this.sculptLastX;
        const dy = ptr.localY - this.sculptLastY;
        this.sculptLastX = ptr.localX;
        this.sculptLastY = ptr.localY;
        this.performSculptBrushStep(
          ptr.localX,
          ptr.localY,
          dx,
          dy,
          e.altKey,
          ptr.width,
          ptr.height
        );
      }
      this.emitSculptOverlay();
      return true;
    }

    if (!this.brushConfig.enabled) return false;

    if (this.isBrushPainting) {
      const hit = this.raycastSemanticSurface(ptr.raycaster);
      this.updateBrushCursorFromHit(hit);
      if (hit) {
        this.applyBrushDabAtHit(hit);
      }
      return true;
    }

    const now = performance.now();
    if (now - this.lastHoverRaycastTime < 32) return false;
    this.lastHoverRaycastTime = now;

    if (!ptr.insideCanvas) {
      this.updateBrushCursorFromHit(null);
      return false;
    }
    const hit = this.raycastSemanticSurface(ptr.raycaster);
    this.updateBrushCursorFromHit(hit);
    return false;
  }

  public onPointerUp(
    _e: PointerEvent,
    ptr: StudioPointerEventContext
  ): void {
    const manipMode = this.ctx.getManipMode();

    if (this.isDraggingRootSurface) {
      this.isDraggingRootSurface = false;
      this.ctx.setOrbitEnabled(true);
      if (this.rootSurfaceDragMoved) {
        this.rootSurfaceDragMoved = false;
        this.callbacks.onRootPointsCommit?.(this.cloneWorkingRootPoints());
      }
      return;
    }

    if (this.isDraggingPhysicsHead) {
      this.isDraggingPhysicsHead = false;
      if (manipMode === 'orbit') {
        this.ctx.setOrbitEnabled(true);
      }
    }

    if (this.isSculpting) {
      this.isSculpting = false;
      if (manipMode === 'orbit') {
        this.ctx.setOrbitEnabled(true);
      }

      const cloud = this.pipeline.getStrandCloud();
      if (this.sculptConfig.tool === 'cut' && cloud) {
        const ctx = this.buildSculptViewportContext(ptr.width, ptr.height);
        const res = applyScissorsCutStroke(
          cloud,
          this.pipeline.getVolume(),
          this.sculptConfig,
          ctx,
          this.sculptCutStartX,
          this.sculptCutStartY,
          this.sculptHoverX,
          this.sculptHoverY
        );
        if (res.modifiedCount > 0) {
          this.sculptStrokeMutated = true;
          updateHairBufferGeometryFromCloud(
            this.hairMesh.geometry,
            cloud,
            this.currentConfig.geometry,
            res.dirtyMask
          );
          this.ctx.requestRender();
        }
      }

      if (this.sculptStrokeMutated && cloud) {
        this.hasSculptEdits = true;
        this.rebindSimulatorAfterSculpt();
        this.emitCurrentStats();
        this.callbacks.onSculptCommit?.(captureStrandSculptSnapshot(cloud));
      }
      this.sculptStrokeMutated = false;
      this.emitSculptOverlay();
    }

    if (this.isBrushPainting) {
      this.isBrushPainting = false;
      if (manipMode === 'orbit') {
        this.ctx.setOrbitEnabled(true);
      }
      if (this.brushStrokeMutated) {
        this.commitManualOverridesRebuild();
        this.callbacks.onBrushCommit?.(this.getManualOverridesSnapshot());
      } else {
        this.manualUndoStack.pop();
      }
    }
  }

  public onPointerLeave(): void {
    if (!this.isBrushPainting) {
      this.updateBrushCursorFromHit(null);
    }
    if (!this.isSculpting && this.sculptPointerInside) {
      this.sculptPointerInside = false;
      this.emitSculptOverlay();
    }
  }

  // ============================================================================
  // Raycasting, Brush, Root Edit & Sculpt Implementation
  // ============================================================================

  private raycastSemanticSurface(
    raycaster: THREE.Raycaster
  ): { pointLocal: THREE.Vector3; normalLocal: THREE.Vector3 } | null {
    if (!this.pipeline.hasSource()) return null;
    const posAttr = this.semanticZonesMesh.geometry.getAttribute('position');
    if (!posAttr || posAttr.count === 0) {
      this.rebuildSemanticZonesPreview();
    }

    this.ctx.subjectRoot.updateMatrixWorld(true);
    const hits = raycaster.intersectObject(this.semanticZonesMesh, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    _invRootMatrix.copy(this.ctx.subjectRoot.matrixWorld).invert();
    _localHitPoint.copy(hit.point).applyMatrix4(_invRootMatrix);

    if (hit.face) {
      _localHitNormal.copy(hit.face.normal).normalize();
      _normalMat.getNormalMatrix(this.ctx.subjectRoot.matrixWorld);
    } else {
      _localHitNormal.set(0, 0, 1);
    }

    return {
      pointLocal: _localHitPoint,
      normalLocal: _localHitNormal,
    };
  }

  private updateBrushCursorFromHit(
    hit: { pointLocal: THREE.Vector3; normalLocal: THREE.Vector3 } | null
  ): void {
    if (!this.brushConfig.enabled || !hit) {
      if (this.brushCursorPrimary.visible || this.brushCursorMirror.visible) {
        this.brushCursorPrimary.visible = false;
        this.brushCursorMirror.visible = false;
        this.ctx.requestRender();
      }
      return;
    }

    const r = this.brushConfig.radius;
    const rgb =
      ZONE_BRUSH_COLORS[this.brushConfig.targetZoneCode] ?? [0.96, 0.52, 0.14];
    this.brushCursorPrimaryMat.color.setRGB(rgb[0], rgb[1], rgb[2]);
    this.brushCursorMirrorMat.color.setRGB(rgb[0], rgb[1], rgb[2]);

    _cursorQuat.setFromUnitVectors(_upAxis, hit.normalLocal);
    this.brushCursorPrimary.position
      .copy(hit.pointLocal)
      .addScaledVector(hit.normalLocal, 0.004);
    this.brushCursorPrimary.quaternion.copy(_cursorQuat);
    this.brushCursorPrimary.scale.setScalar(r);
    this.brushCursorPrimary.visible = true;

    if (this.brushConfig.mirrorX) {
      const vol = this.pipeline.getVolume();
      const noseX = vol ? vol.semantics.noseTip[0] : 0;
      const mx = 2 * noseX - hit.pointLocal.x;
      _mirrorNormal
        .set(-hit.normalLocal.x, hit.normalLocal.y, hit.normalLocal.z)
        .normalize();
      _cursorQuat.setFromUnitVectors(_upAxis, _mirrorNormal);
      this.brushCursorMirror.position
        .set(mx, hit.pointLocal.y, hit.pointLocal.z)
        .addScaledVector(_mirrorNormal, 0.004);
      this.brushCursorMirror.quaternion.copy(_cursorQuat);
      this.brushCursorMirror.scale.setScalar(r);
      this.brushCursorMirror.visible =
        Math.abs(mx - hit.pointLocal.x) > r * 0.25;
    } else {
      this.brushCursorMirror.visible = false;
    }

    this.ctx.requestRender();
  }

  private applyBrushDabAtHit(hit: {
    pointLocal: THREE.Vector3;
    normalLocal: THREE.Vector3;
  }): void {
    const surface = this.pipeline.getSurface();
    if (!surface) return;
    if (
      !this.manualOverrides ||
      this.manualOverrides.length !== surface.totalTriangles
    ) {
      this.manualOverrides = new Int8Array(surface.totalTriangles);
      this.manualOverrides.fill(-1);
    }

    const changed = this.pipeline.paintTrianglesAtSphere(
      this.manualOverrides,
      hit.pointLocal.x,
      hit.pointLocal.y,
      hit.pointLocal.z,
      hit.normalLocal.x,
      hit.normalLocal.y,
      hit.normalLocal.z,
      this.brushConfig.radius,
      this.brushConfig.targetZoneCode,
      this.brushConfig.mirrorX
    );

    if (changed > 0) {
      this.brushStrokeMutated = true;
      this.paintSemanticMeshColorsImmediate();
      this.ctx.requestRender();
    }
  }

  private paintSemanticMeshColorsImmediate(): void {
    const surface = this.pipeline.getSurface();
    const vol = this.pipeline.getVolume();
    const colAttr = this.semanticZonesMesh.geometry.getAttribute('color') as
      | THREE.BufferAttribute
      | undefined;
    if (!surface || !vol || !colAttr || !this.manualOverrides) return;

    const colArr = colAttr.array as Float32Array;
    const { samples, totalTriangles } = surface;
    const expectedVerts = totalTriangles * 3;
    if (colAttr.count !== expectedVerts) return;

    for (let t = 0; t < totalTriangles; t++) {
      const ov = this.manualOverrides[t];
      const baseZone = vol.triangleZoneIds[t];
      const effZone = ov === 0 ? -1 : ov >= 1 && ov <= 5 ? ov - 1 : baseZone;

      let cr: number;
      let cg: number;
      let cb: number;
      if (effZone >= 0 && effZone <= 4) {
        const pal = ZONE_BRUSH_COLORS[effZone + 1];
        const shade = 0.72 + (1 - samples[t].cavity) * 0.28;
        cr = pal[0] * shade;
        cg = pal[1] * shade;
        cb = pal[2] * shade;
      } else {
        const isChroma = samples[t].greenScore > 0.14;
        cr = isChroma ? 0.24 : 0.34;
        cg = isChroma ? 0.28 : 0.35;
        cb = isChroma ? 0.26 : 0.39;
      }

      const vBase = t * 9;
      colArr[vBase] = cr;
      colArr[vBase + 1] = cg;
      colArr[vBase + 2] = cb;
      colArr[vBase + 3] = cr;
      colArr[vBase + 4] = cg;
      colArr[vBase + 5] = cb;
      colArr[vBase + 6] = cr;
      colArr[vBase + 7] = cg;
      colArr[vBase + 8] = cb;
    }

    colAttr.needsUpdate = true;
  }

  private buildSculptViewportContext(
    width: number,
    height: number
  ): SculptViewportContext {
    const activeCam = this.ctx.getActiveCamera();
    const perspCam = this.ctx.getPerspCamera();
    const orthoCam = this.ctx.getOrthoCamera();

    activeCam.updateMatrixWorld(true);
    this.ctx.subjectRoot.updateMatrixWorld(true);

    _sculptMvp
      .copy(activeCam.projectionMatrix)
      .multiply(activeCam.matrixWorldInverse)
      .multiply(this.ctx.subjectRoot.matrixWorld);
    _sculptInvModel.copy(this.ctx.subjectRoot.matrixWorld).invert();

    activeCam.getWorldPosition(_sculptCamPos);
    activeCam.getWorldDirection(_sculptCamFwd);
    _sculptCamRight
      .set(1, 0, 0)
      .applyQuaternion(activeCam.quaternion)
      .normalize();
    _sculptCamUp
      .set(0, 1, 0)
      .applyQuaternion(activeCam.quaternion)
      .normalize();

    const isPerspective = this.ctx.getProjection() === 'perspective';
    const fovRad = THREE.MathUtils.degToRad(perspCam.fov);
    const orthoHeight =
      (orthoCam.top - orthoCam.bottom) / Math.max(0.01, orthoCam.zoom);

    return {
      mvpMatrix: _sculptMvp,
      invModelMatrix: _sculptInvModel,
      cameraWorldPos: _sculptCamPos,
      cameraWorldForward: _sculptCamFwd,
      cameraWorldRight: _sculptCamRight,
      cameraWorldUp: _sculptCamUp,
      isPerspective,
      fovRad,
      orthoHeight,
      width: Math.max(1, width),
      height: Math.max(1, height),
    };
  }

  private performSculptBrushStep(
    lx: number,
    ly: number,
    dx: number,
    dy: number,
    altKey: boolean,
    width: number,
    height: number
  ): void {
    const cloud = this.pipeline.getStrandCloud();
    if (!cloud) return;
    const ctx = this.buildSculptViewportContext(width, height);
    const effectiveInvert = Boolean(this.sculptConfig.invert !== altKey);
    const res = applyBrushSculptDab(
      cloud,
      this.pipeline.getVolume(),
      this.sculptConfig,
      ctx,
      lx,
      ly,
      dx,
      dy,
      effectiveInvert
    );
    if (res.modifiedCount > 0) {
      this.sculptStrokeMutated = true;
      updateHairBufferGeometryFromCloud(
        this.hairMesh.geometry,
        cloud,
        this.currentConfig.geometry,
        res.dirtyMask
      );
      this.ctx.requestRender();
    }
  }

  private emitSculptOverlay(): void {
    const active =
      this.sculptConfig.enabled &&
      this.ctx.getManipMode() === 'orbit' &&
      !this.rootEditMode &&
      !this.brushConfig.enabled &&
      !this.physicsConfig.enabled;
    this.callbacks.onSculptOverlayChange?.({
      visible: active && (this.sculptPointerInside || this.isSculpting),
      tool: this.sculptConfig.tool,
      x: this.sculptHoverX,
      y: this.sculptHoverY,
      radiusPx: this.sculptConfig.radiusPx,
      invert: Boolean(this.sculptConfig.invert !== this.sculptAltHeld),
      isCutting: this.isSculpting && this.sculptConfig.tool === 'cut',
      cutStartX: this.sculptCutStartX,
      cutStartY: this.sculptCutStartY,
      cutEndX: this.sculptHoverX,
      cutEndY: this.sculptHoverY,
    });
  }

  private syncCanvasCursor(): void {
    if (this.rootEditMode || this.brushConfig.enabled) {
      this.ctx.setCanvasCursor('crosshair');
    } else if (
      this.sculptConfig.enabled &&
      this.ctx.getManipMode() === 'orbit' &&
      !this.physicsConfig.enabled
    ) {
      this.ctx.setCanvasCursor(
        this.sculptConfig.tool === 'cut' ? 'crosshair' : 'none'
      );
    } else {
      this.ctx.setCanvasCursor('default');
    }
  }

  private cloneWorkingRootPoints(): HairRootPoint[] {
    return this.workingRootPoints.map((p) => [p[0], p[1], p[2]]);
  }

  private syncRootAnchorFromSelected(): void {
    if (
      this.selectedRootIndex < 0 ||
      this.selectedRootIndex >= this.workingRootPoints.length
    ) {
      return;
    }
    const pt = this.workingRootPoints[this.selectedRootIndex];
    this.isSyncingRootAnchor = true;
    this.rootEditAnchor.position.set(pt[0], pt[1], pt[2]);
    this.rootEditAnchor.updateMatrixWorld(true);
    this.isSyncingRootAnchor = false;
  }

  private syncRootNodesPositionsOnly(): void {
    for (let i = 0; i < this.rootNodeGroups.length; i++) {
      const pt = this.workingRootPoints[i];
      if (!pt) continue;
      this.rootNodeGroups[i].position.set(pt[0], pt[1], pt[2]);
    }
    this.updateRootConnectorGeometry();
  }

  private updateRootConnectorGeometry(): void {
    const prev = this.rootConnectorLine.geometry;
    if (this.workingRootPoints.length >= 2) {
      const pts = this.workingRootPoints.map(
        (p) => new THREE.Vector3(p[0], p[1], p[2])
      );
      this.rootConnectorLine.geometry =
        new THREE.BufferGeometry().setFromPoints(pts);
      this.rootConnectorLine.visible = true;
    } else {
      this.rootConnectorLine.geometry = new THREE.BufferGeometry();
      this.rootConnectorLine.visible = false;
    }
    prev.dispose();
  }

  private rebuildRootNodeVisuals(): void {
    for (const grp of this.rootNodeGroups) {
      this.rootEditGroup.remove(grp);
    }
    this.rootNodeGroups = [];
    this.rootNodePickMeshes = [];

    for (let i = 0; i < this.workingRootPoints.length; i++) {
      const pt = this.workingRootPoints[i];
      const isSelected = this.rootEditMode && i === this.selectedRootIndex;
      const nodeGroup = new THREE.Group();
      nodeGroup.position.set(pt[0], pt[1], pt[2]);

      const core = new THREE.Mesh(
        this.rootNodeCoreGeo,
        isSelected ? this.rootNodeSelectedMat : this.rootNodeDefaultMat
      );
      core.renderOrder = 23;
      core.scale.setScalar(isSelected ? 1.18 : 0.92);
      nodeGroup.add(core);

      const halo = new THREE.Mesh(
        this.rootNodeHaloGeo,
        isSelected ? this.rootNodeHaloSelectedMat : this.rootNodeHaloDefaultMat
      );
      halo.renderOrder = 22;
      halo.scale.setScalar(isSelected ? 1.24 : 0.94);
      nodeGroup.add(halo);

      const pick = new THREE.Mesh(this.rootNodePickGeo, this.rootNodePickMat);
      pick.userData.rootIndex = i;
      pick.renderOrder = 24;
      nodeGroup.add(pick);

      this.rootEditGroup.add(nodeGroup);
      this.rootNodeGroups.push(nodeGroup);
      this.rootNodePickMeshes.push(pick);
    }

    this.updateRootConnectorGeometry();
    this.syncRootAnchorFromSelected();
  }

  private attachRootEditGizmoIfNeeded(): void {
    if (
      this.rootEditMode &&
      this.selectedRootIndex >= 0 &&
      this.selectedRootIndex < this.workingRootPoints.length
    ) {
      this.syncRootAnchorFromSelected();
      this.ctx.attachCustomGizmo(this.rootEditAnchor, 'translate', 0.62);
    } else if (this.rootEditMode) {
      this.ctx.detachCustomGizmo();
    }
  }

  // ============================================================================
  // Public Mesh2HairPluginController Methods
  // ============================================================================

  public setSemanticBrushConfig(brush: SemanticBrushConfig): void {
    this.brushConfig = { ...brush };
    this.syncCanvasCursor();
    if (!brush.enabled) {
      this.brushCursorPrimary.visible = false;
      this.brushCursorMirror.visible = false;
    } else if (this.pipeline.hasSource()) {
      const posAttr = this.semanticZonesMesh.geometry.getAttribute('position');
      if (!posAttr || posAttr.count === 0) {
        this.rebuildSemanticZonesPreview();
      }
    }
    this.emitSculptOverlay();
    this.ctx.requestRender();
  }

  public setGroomSculptConfig(sculpt: GroomSculptConfig): void {
    this.sculptConfig = { ...sculpt };
    this.syncCanvasCursor();
    this.emitSculptOverlay();
    this.ctx.requestRender();
  }

  public setRootEditMode(enabled: boolean): void {
    if (this.rootEditMode === enabled) return;
    this.rootEditMode = enabled;
    this.isDraggingRootSurface = false;
    this.rootSurfaceDragMoved = false;

    if (enabled) {
      const vol = this.pipeline.getVolume();
      if (vol && vol.semantics.hairRootPoints.length > 0) {
        this.workingRootPoints = vol.semantics.hairRootPoints.map((p) => [
          p[0],
          p[1],
          p[2],
        ]);
      }
      if (this.workingRootPoints.length > 0) {
        if (
          this.selectedRootIndex < 0 ||
          this.selectedRootIndex >= this.workingRootPoints.length
        ) {
          this.selectedRootIndex = Math.floor(
            this.workingRootPoints.length / 2
          );
        }
      } else {
        this.selectedRootIndex = -1;
      }

      if (this.pipeline.hasSource()) {
        const posAttr = this.semanticZonesMesh.geometry.getAttribute('position');
        if (!posAttr || posAttr.count === 0) {
          this.rebuildSemanticZonesPreview();
        }
        this.rebuildGrowthZoneGuides();
      }

      this.rebuildRootNodeVisuals();
      this.attachRootEditGizmoIfNeeded();
      this.callbacks.onRootEditSelectionChange?.(this.selectedRootIndex);
    } else {
      this.ctx.detachCustomGizmo();
      this.rebuildRootNodeVisuals();
    }

    this.applyDisplayVisibilityAndClipping();
    this.syncCanvasCursor();
    this.emitSculptOverlay();
    this.ctx.requestRender();
  }

  public selectRootPoint(index: number): void {
    if (index < 0 || index >= this.workingRootPoints.length) return;
    this.selectedRootIndex = index;
    this.rebuildRootNodeVisuals();
    this.attachRootEditGizmoIfNeeded();
    this.callbacks.onRootEditSelectionChange?.(this.selectedRootIndex);
    this.ctx.requestRender();
  }

  public addRootPoint(pos?: HairRootPoint): void {
    if (this.workingRootPoints.length >= 12) return;
    let nextPos: HairRootPoint;
    if (pos) {
      nextPos = [pos[0], pos[1], pos[2]];
    } else if (
      this.selectedRootIndex >= 0 &&
      this.selectedRootIndex < this.workingRootPoints.length
    ) {
      const ref = this.workingRootPoints[this.selectedRootIndex];
      nextPos = [ref[0] + 0.045, ref[1], ref[2] + 0.035];
    } else {
      const vol = this.pipeline.getVolume();
      if (vol) {
        const c = vol.semantics.craniumCenter;
        nextPos = [c[0], c[1] + 0.16, c[2]];
      } else {
        nextPos = [0, 1.55, 0];
      }
    }
    this.workingRootPoints.push(nextPos);
    this.selectedRootIndex = this.workingRootPoints.length - 1;
    this.rebuildRootNodeVisuals();
    this.attachRootEditGizmoIfNeeded();
    this.callbacks.onRootEditSelectionChange?.(this.selectedRootIndex);
    this.callbacks.onRootPointsCommit?.(this.cloneWorkingRootPoints());
    this.ctx.requestRender();
  }

  public deleteSelectedRootPoint(): void {
    if (this.workingRootPoints.length === 0) return;
    if (this.workingRootPoints.length <= 1) {
      this.callbacks.onRootPointsCommit?.(null);
      return;
    }
    const idx = Math.max(
      0,
      Math.min(this.workingRootPoints.length - 1, this.selectedRootIndex)
    );
    this.workingRootPoints.splice(idx, 1);
    this.selectedRootIndex = Math.min(idx, this.workingRootPoints.length - 1);
    this.rebuildRootNodeVisuals();
    this.attachRootEditGizmoIfNeeded();
    this.callbacks.onRootEditSelectionChange?.(this.selectedRootIndex);
    this.callbacks.onRootPointsCommit?.(this.cloneWorkingRootPoints());
    this.ctx.requestRender();
  }

  public applyStrandSculptSnapshot(
    snapshot: StrandSculptSnapshot | null
  ): void {
    const cloud = this.pipeline.getStrandCloud();
    if (!cloud) return;
    if (!this.pipeline.restoreSculptSnapshot(snapshot)) return;

    this.hasSculptEdits = snapshot !== null;
    updateHairBufferGeometryFromCloud(
      this.hairMesh.geometry,
      cloud,
      this.currentConfig.geometry
    );
    this.rebindSimulatorAfterSculpt();
    this.emitCurrentStats();
    this.ctx.requestRender();
  }

  public resetSculptEdits(): void {
    const cloud = this.pipeline.getStrandCloud();
    if (!cloud || !this.hasSculptEdits) return;
    if (this.pipeline.restoreSculptSnapshot(null)) {
      this.hasSculptEdits = false;
      updateHairBufferGeometryFromCloud(
        this.hairMesh.geometry,
        cloud,
        this.currentConfig.geometry
      );
      this.rebindSimulatorAfterSculpt();
      this.emitCurrentStats();
      this.callbacks.onSculptCommit?.(null);
      this.ctx.requestRender();
    }
  }

  private rebindSimulatorAfterSculpt(): void {
    const cloud = this.pipeline.getStrandCloud();
    const vol = this.pipeline.getVolume();
    if (!cloud || !vol) return;
    this.exportPreviewStrandsVersion++;
    this.simulator.bind(cloud, vol);
    this.simulator.attachGpuSkinning(
      this.hairMesh.geometry,
      this.currentConfig.geometry
    );
    this.simulator.restoreRestGpu(this.hairMaterial, this.mannequinMesh);
    if (this.wizardStep === 'simulation' && this.exportPreview.enabled) {
      this.syncExportPreviewGeometryAndTransform();
    }
  }

  private countOverriddenTriangles(): number {
    if (!this.manualOverrides) return 0;
    let count = 0;
    for (let i = 0; i < this.manualOverrides.length; i++) {
      if (this.manualOverrides[i] !== -1) count++;
    }
    return count;
  }

  private commitManualOverridesRebuild(): void {
    this.manualVersionCounter++;
    this.currentConfig.segmentation = {
      ...this.currentConfig.segmentation,
      manualTriangleOverrides: this.manualOverrides,
      manualOverrideVersion: this.manualVersionCounter,
    };
    this.callbacks.onManualBrushChange?.(
      this.manualUndoStack.length,
      this.countOverriddenTriangles()
    );
    this.executePipelineRun(this.currentConfig, {
      forceSegment: true,
      forceTrace: true,
    });
  }

  public undoBrushStroke(): boolean {
    if (this.manualUndoStack.length === 0) return false;
    this.manualOverrides = this.manualUndoStack.pop()!;
    this.commitManualOverridesRebuild();
    return true;
  }

  public clearBrushStrokes(): void {
    if (!this.manualOverrides) return;
    if (this.countOverriddenTriangles() === 0) return;
    this.manualUndoStack = [];
    this.manualOverrides.fill(-1);
    this.commitManualOverridesRebuild();
    this.callbacks.onBrushCommit?.(this.getManualOverridesSnapshot());
  }

  public getManualOverridesSnapshot(): Int8Array | null {
    return this.manualOverrides ? new Int8Array(this.manualOverrides) : null;
  }

  public applyManualOverridesSnapshot(snapshot: Int8Array | null): void {
    const surface = this.pipeline.getSurface();
    if (!surface) return;
    if (snapshot && snapshot.length === surface.totalTriangles) {
      this.manualOverrides = new Int8Array(snapshot);
    } else {
      this.manualOverrides = new Int8Array(surface.totalTriangles);
      this.manualOverrides.fill(-1);
    }
    this.commitManualOverridesRebuild();
  }

  public updatePhysicsConfig(nextPhysics: ChaosPhysicsConfig): void {
    const wasEnabled = this.physicsConfig.enabled;
    this.physicsConfig = { ...nextPhysics };

    if (!this.physicsConfig.enabled && wasEnabled) {
      this.simulator.restoreRestGpu(this.hairMaterial, this.mannequinMesh);
      this.colliderLines.visible = false;
    } else if (this.physicsConfig.enabled) {
      if (!wasEnabled) {
        this.simulator.resetState();
      }
      this.colliderLines.visible = this.physicsConfig.showColliders;
      if (this.physicsConfig.showColliders) {
        this.rebuildColliderWireframe();
      }
    }

    this.syncCanvasCursor();
    this.emitSculptOverlay();
    this.applyDisplayVisibilityAndClipping();
    this.ctx.requestRender();
  }

  public triggerPhysicsImpulse(): void {
    this.simulator.triggerImpulse(
      (Math.random() > 0.5 ? 1 : -1) * 2.8,
      -1.15
    );
    this.ctx.requestRender();
  }

  public resetPhysicsState(): void {
    this.simulator.restoreRestGpu(this.hairMaterial, this.mannequinMesh);
    if (this.physicsConfig.showColliders && this.physicsConfig.enabled) {
      this.rebuildColliderWireframe();
    }
    this.ctx.requestRender();
  }

  public async loadTargetHeadFromFile(file: File): Promise<TargetHeadSummary> {
    const buffer = await file.arrayBuffer();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      this.targetGltfLoader.parse(buffer, '', resolve, reject);
    });
    const summary = this.setTargetHeadObject(gltf.scene, file.name);
    if (!summary) {
      throw new Error('Target GLB contains no valid mesh triangles.');
    }
    return summary;
  }

  public setTargetHeadObject(
    rawRoot: THREE.Object3D | null,
    name = 'target-head.glb'
  ): TargetHeadSummary | null {
    this.clearTargetHeadContainer();

    if (!rawRoot) {
      this.pipeline.setTargetHead(null);
      this.targetHeadSummary = null;
      this.targetHeadVersion++;
      this.exportPreviewGeoKey = '';
      if (this.wizardStep === 'simulation' && this.exportPreview.enabled) {
        this.syncExportPreviewGeometryAndTransform();
      }
      this.applyDisplayVisibilityAndClipping();
      this.ctx.requestRender();
      return null;
    }

    const targetSurface = this.pipeline.setTargetHead(rawRoot, name);
    if (!targetSurface) {
      this.targetHeadSummary = null;
      return null;
    }

    this.targetHeadSummary = {
      name: targetSurface.name,
      triangleCount: targetSurface.triangleCount,
      scalpTriangleCount: targetSurface.scalpTriangleCount,
      hasMeshUVs: targetSurface.hasMeshUVs,
      detectedUnit: targetSurface.unitLabel,
      boundsMin: [...targetSurface.boundsMin],
      boundsMax: [...targetSurface.boundsMax],
    };

    // Clone rawRoot in its untouched native coordinates (zero re-centering or rescaling)
    const isSoftware = this.ctx.isSoftwareRasterizer();
    const previewClone = rawRoot.clone(true);
    previewClone.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        const clonedMat = Array.isArray(child.material)
          ? child.material.map((m: THREE.Material) => m.clone())
          : child.material.clone();
        child.material = clonedMat;
        child.castShadow = !isSoftware;
        child.receiveShadow = true;
      }
    });
    this.targetHeadPreviewContainer.add(previewClone);

    this.targetHeadVersion++;
    this.exportPreviewGeoKey = '';
    if (this.wizardStep === 'simulation' && this.exportPreview.enabled) {
      this.syncExportPreviewGeometryAndTransform();
    }
    this.applyDisplayVisibilityAndClipping();
    this.ctx.requestRender();
    return this.targetHeadSummary;
  }

  public clearTargetHead(): void {
    this.setTargetHeadObject(null);
  }

  public getTargetHeadSummary(): TargetHeadSummary | null {
    return this.targetHeadSummary;
  }

  public setExportPreview(config: ExportPreviewConfig): void {
    const cleanTransform = sanitizeGroomExportTransform(config.transform);
    const wasEnabled = this.exportPreview.enabled;
    this.exportPreview = {
      enabled: Boolean(config.enabled),
      showGuides: Boolean(config.showGuides),
      showTargetHead: config.showTargetHead ?? true,
      transform: cleanTransform,
      filter: { ...config.filter },
    };

    if (this.exportPreview.enabled && !wasEnabled) {
      this.simulator.restoreRestGpu(this.hairMaterial, this.mannequinMesh);
    }

    if (this.wizardStep === 'simulation' && this.exportPreview.enabled) {
      this.syncExportPreviewGeometryAndTransform();
    }

    this.applyDisplayVisibilityAndClipping();
    this.ctx.requestRender();
  }

  public getExportBoundsCm(
    exportFilter?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): GroomExportBoundsCm | null {
    return this.pipeline.computeUE5ExportBoundsCm(
      exportFilter ?? this.exportPreview.filter,
      exportTransform ?? this.exportPreview.transform
    );
  }

  public getPhysicalExportMetrics(
    exportFilter?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): GroomPhysicalExportMetrics | null {
    return this.pipeline.getPhysicalExportMetrics(
      this.currentConfig.geometry,
      exportFilter ?? this.exportPreview.filter,
      exportTransform ?? this.exportPreview.transform
    );
  }

  private syncExportPreviewGeometryAndTransform(): void {
    const strands = this.pipeline.getStrandCloud();
    const volume = this.pipeline.getVolume();
    const targetHead = this.pipeline.getTargetHead();
    if (!strands) {
      this.exportPreviewGroup.visible = false;
      return;
    }

    const groupKey = resolveExportGroupIdList(this.exportPreview.filter).join(
      ','
    );
    const geoCfg = this.currentConfig.geometry;
    const tform = sanitizeGroomExportTransform(this.exportPreview.transform);
    const nextGeoKey = [
      this.exportPreviewStrandsVersion,
      this.targetHeadVersion,
      groupKey,
      geoCfg.strandWidth.toFixed(6),
      (geoCfg.facialStrandWidth ?? 0.0042).toFixed(6),
      (geoCfg.tipTaperPower ?? 0.68).toFixed(4),
      tform.scale.toFixed(5),
      tform.offsetXCm.toFixed(4),
      tform.offsetYCm.toFixed(4),
      tform.offsetZCm.toFixed(4),
    ].join('|');

    if (nextGeoKey !== this.exportPreviewGeoKey) {
      this.exportPreviewGeoKey = nextGeoKey;

      const built = this.pipeline.buildPhysicalExportPreviewGeometries(
        this.currentConfig.geometry,
        this.exportPreview.filter,
        tform
      );

      const prevHairGeo = this.exportPreviewHairMesh.geometry;
      this.exportPreviewHairMesh.geometry =
        built?.hairGeometry ?? new THREE.BufferGeometry();
      prevHairGeo.dispose();

      const prevGuidesGeo = this.exportPreviewGuidesLines.geometry;
      this.exportPreviewGuidesLines.geometry =
        built?.guidesGeometry ?? new THREE.BufferGeometry();
      prevGuidesGeo.dispose();

      const prevAxesGeo = this.exportPreviewAxesLines.geometry;
      if (!targetHead) {
        const xf = createCoordinateTransformer(
          'ue5MetaHumanCentimeters',
          volume,
          tform
        );
        this.exportPreviewAxesLines.geometry = buildUE5PivotTriadGeometry(
          xf.pivotThree,
          xf.baseCmPerNormalizedUnit
        );
      } else {
        this.exportPreviewAxesLines.geometry = new THREE.BufferGeometry();
      }
      prevAxesGeo.dispose();
    }

    // Physical preview geometry already has exact preview/native-target coordinates baked in
    this.exportPreviewGroup.scale.setScalar(1);
    this.exportPreviewGroup.position.set(0, 0, 0);
    this.exportPreviewGuidesLines.visible = this.exportPreview.showGuides;
    this.exportPreviewAxesLines.visible =
      !targetHead && !isIdentityGroomExportTransform(tform);
    this.targetHeadPreviewContainer.visible =
      Boolean(targetHead) && (this.exportPreview.showTargetHead ?? true);
  }

  public updatePipelineConfig(
    nextConfig: Mesh2HairPipelineConfig,
    options?: PipelineRunOptions
  ): void {
    this.currentConfig = {
      segmentation: {
        ...nextConfig.segmentation,
        manualTriangleOverrides: this.manualOverrides,
        manualOverrideVersion: this.manualVersionCounter,
      },
      trace: { ...nextConfig.trace },
      geometry: { ...nextConfig.geometry },
      shader: { ...nextConfig.shader },
    };

    updateHairShaderUniforms(
      this.hairMaterial,
      this.currentConfig.shader,
      undefined,
      this.resolveActiveChromaDespill(this.currentConfig)
    );

    if (!this.pipeline.hasSource()) {
      this.ctx.requestRender();
      return;
    }

    this.executePipelineRun(this.currentConfig, options);
  }

  private resolveActiveChromaDespill(config: Mesh2HairPipelineConfig): number {
    const surface = this.pipeline.getSurface();
    const chromaActive =
      (config.segmentation.useChromaKey ?? true) &&
      config.segmentation.chromaThreshold > 0.005 &&
      Boolean(surface?.hasChromaKeyMask);
    return chromaActive
      ? (config.segmentation.chromaSpillSuppression ?? 0.92)
      : 0;
  }

  public updateShaderOnly(shaderConfig: HairShaderConfig): void {
    this.currentConfig.shader = { ...shaderConfig };
    updateHairShaderUniforms(this.hairMaterial, shaderConfig);
    this.ctx.requestRender();
  }

  public setWizardStep(step: WizardStepId): void {
    if (this.wizardStep === step) return;
    this.wizardStep = step;

    if (
      this.isHairStep &&
      this.pipeline.hasSource() &&
      !this.pipeline.getStrandCloud()
    ) {
      this.executePipelineRun(this.currentConfig);
      return;
    }

    this.applyDisplayVisibilityAndClipping();
    this.emitCurrentStats();
    this.ctx.requestRender();
  }

  private emitCurrentStats(): void {
    const surface = this.pipeline.getSurface();
    const volume = this.pipeline.getVolume();
    if (!surface || !volume) return;

    const strands = this.pipeline.getStrandCloud();
    const hasHair = this.isHairStep && strands !== null;

    let active = 0;
    let deleted = 0;
    let generatedTriangles = 0;
    let groomStrandCounts = {
      headHair: 0,
      mustache: 0,
      beard: 0,
      stubble: 0,
      eyebrows: 0,
      guides: 0,
    };
    let resolvedMethod = resolveGenerationMethod(
      volume,
      this.currentConfig.trace
    );

    if (hasHair && strands) {
      const indexAttr = this.hairMesh.geometry.getIndex();
      const totalTriCount = indexAttr ? Math.floor(indexAttr.count / 3) : 0;
      const counts = countActiveStrands(strands);
      active = counts.active;
      deleted = counts.deleted;
      const activeRatio =
        strands.strandCount > 0 ? active / strands.strandCount : 1;
      generatedTriangles = Math.round(totalTriCount * activeRatio);
      groomStrandCounts = countStrandsByGroomGroup(strands);
      resolvedMethod = strands.resolvedGenerationMethod;
    }

    this.callbacks.onStatsChange({
      modelName: surface.name,
      sourceTriangles: surface.totalTriangles,
      hairRegionTriangles: volume.activeSampleIndices.length,
      hasHairGenerated: hasHair,
      generatedStrands: active,
      deletedStrands: deleted,
      hasSculptEdits: hasHair ? this.hasSculptEdits : false,
      generatedTriangles,
      hasChromaKeyHead: surface.hasChromaKeyMask,
      detectedArchetype: volume.semantics.detectedArchetype,
      resolvedArchetype: volume.semantics.resolvedArchetype,
      resolvedHairstyle: volume.semantics.resolvedHairstyle,
      resolvedFacialHair: volume.semantics.resolvedFacialHair,
      detectedHairstyle: volume.semantics.detectedHairstyle,
      detectedFacialHair: volume.semantics.detectedFacialHair,
      detectedZones: volume.semantics.detectedZones,
      resolvedZones: volume.semantics.resolvedZones,
      zoneTriangleCounts: volume.zoneTriangleCounts,
      groomStrandCounts,
      resolvedGenerationMethod: resolvedMethod,
      macroLockCount: volume.macroLocks.locks.length,
      manualStrokeCount: this.manualUndoStack.length,
      overriddenTriangleCount: this.countOverriddenTriangles(),
      hairRootPoints: volume.semantics.hairRootPoints.map((p) => [
        p[0],
        p[1],
        p[2],
      ]),
      isCustomRootPoints: volume.semantics.isCustomRootPoints,
      timings: this.lastTimings,
    });
  }

  private syncRootAndOverlayVisuals(
    volume: NonNullable<ReturnType<Mesh2HairPipeline['getVolume']>>
  ): void {
    if (
      this.viewportSettings.showSemanticZones ||
      this.brushConfig.enabled ||
      this.wizardStep === 'semantics'
    ) {
      this.rebuildSemanticZonesPreview();
    }
    if (this.viewportSettings.showMacroLocks) {
      this.rebuildMacroLocksPreview();
    }
    if (this.viewportSettings.showFlowGuides) {
      this.rebuildFlowGuides();
    }
    if (this.viewportSettings.showGrowthZone || this.rootEditMode) {
      this.rebuildGrowthZoneGuides();
    }
    if (
      !this.isDraggingRootSurface &&
      !this.ctx.isTransformGizmoDragging()
    ) {
      this.workingRootPoints = volume.semantics.hairRootPoints.map((p) => [
        p[0],
        p[1],
        p[2],
      ]);
      if (this.workingRootPoints.length > 0) {
        if (
          this.selectedRootIndex < 0 ||
          this.selectedRootIndex >= this.workingRootPoints.length
        ) {
          this.selectedRootIndex = Math.min(
            Math.max(0, this.selectedRootIndex),
            this.workingRootPoints.length - 1
          );
          this.callbacks.onRootEditSelectionChange?.(this.selectedRootIndex);
        }
      } else {
        this.selectedRootIndex = -1;
      }
      this.rebuildRootNodeVisuals();
      if (this.rootEditMode) {
        this.attachRootEditGizmoIfNeeded();
      }
    }
  }

  private executePipelineRun(
    config: Mesh2HairPipelineConfig,
    options?: PipelineRunOptions
  ): void {
    if (!this.isHairStep) {
      const segOut = this.pipeline.runSegmentation(config.segmentation, {
        forceSegment: options?.forceSegment,
      });
      this.lastTimings = segOut.timings;

      if (!this.pipeline.getStrandCloud()) {
        this.hasSculptEdits = false;
        const prevHairGeo = this.hairMesh.geometry;
        if (prevHairGeo && prevHairGeo.getAttribute('position')) {
          this.hairMesh.geometry = new THREE.BufferGeometry();
          prevHairGeo.dispose();
        }
      }

      if (this.fullMannequinGeo !== segOut.mannequinGeometry) {
        this.fullMannequinGeo = segOut.mannequinGeometry;
        if (this.faceOnlyMannequinGeo) {
          this.faceOnlyMannequinGeo.dispose();
        }
        this.faceOnlyMannequinGeo =
          this.pipeline.buildFaceOnlyMannequinGeometry();
        if (this.keyedPreviewGeo) {
          this.keyedPreviewGeo.dispose();
        }
        this.keyedPreviewGeo = this.pipeline.buildKeyedPreviewGeometry();
      }

      updateHairShaderUniforms(
        this.hairMaterial,
        config.shader,
        undefined,
        this.resolveActiveChromaDespill(config)
      );
      this.syncRootAndOverlayVisuals(segOut.volume);
      this.applyDisplayVisibilityAndClipping();
      this.emitCurrentStats();
      this.ctx.requestRender();
      return;
    }

    const prevStrandsRef = this.pipeline.getStrandCloud();
    const out = this.pipeline.run(config, options);
    this.lastTimings = out.timings;

    if (out.strands !== prevStrandsRef) {
      this.hasSculptEdits = false;
    }

    const prevHairGeo = this.hairMesh.geometry;
    this.hairMesh.geometry = out.hairGeometry;
    if (prevHairGeo && prevHairGeo !== out.hairGeometry) {
      prevHairGeo.dispose();
    }

    if (this.fullMannequinGeo !== out.mannequinGeometry) {
      this.fullMannequinGeo = out.mannequinGeometry;
      if (this.faceOnlyMannequinGeo) {
        this.faceOnlyMannequinGeo.dispose();
      }
      this.faceOnlyMannequinGeo =
        this.pipeline.buildFaceOnlyMannequinGeometry();
      if (this.keyedPreviewGeo) {
        this.keyedPreviewGeo.dispose();
      }
      this.keyedPreviewGeo = this.pipeline.buildKeyedPreviewGeometry();
    }

    this.exportPreviewStrandsVersion++;
    this.mannequinMesh.position.set(0, 0, 0);
    this.mannequinMesh.quaternion.identity();
    this.simulator.bind(out.strands, out.volume);
    this.simulator.attachGpuSkinning(out.hairGeometry, config.geometry);
    this.simulator.restoreRestGpu(this.hairMaterial, this.mannequinMesh);

    updateHairShaderUniforms(
      this.hairMaterial,
      config.shader,
      undefined,
      this.resolveActiveChromaDespill(config)
    );
    this.syncRootAndOverlayVisuals(out.volume);

    if (this.physicsConfig.enabled && this.physicsConfig.showColliders) {
      this.rebuildColliderWireframe();
    }
    if (this.wizardStep === 'simulation' && this.exportPreview.enabled) {
      this.syncExportPreviewGeometryAndTransform();
    }

    this.applyDisplayVisibilityAndClipping();
    this.emitCurrentStats();
    this.ctx.requestRender();
  }

  private rebuildSemanticZonesPreview(): void {
    const prev = this.semanticZonesMesh.geometry;
    this.semanticZonesMesh.geometry = this.pipeline.buildSemanticZonesPreview();
    prev.dispose();
  }

  private rebuildMacroLocksPreview(): void {
    const prevMeshGeo = this.macroLocksMesh.geometry;
    const prevSpineGeo = this.macroLockSpinesLines.geometry;
    const { coloredLocksMeshGeometry, lockSpinesLineGeometry } =
      this.pipeline.buildMacroLocksPreview();
    this.macroLocksMesh.geometry = coloredLocksMeshGeometry;
    this.macroLockSpinesLines.geometry = lockSpinesLineGeometry;
    prevMeshGeo.dispose();
    prevSpineGeo.dispose();
  }

  private rebuildFlowGuides(): void {
    const prev = this.flowGuidesLines.geometry;
    this.flowGuidesLines.geometry = this.pipeline.buildFlowGuides(
      this.currentConfig.trace.textureFlowWeight,
      1500
    );
    prev.dispose();
  }

  private rebuildGrowthZoneGuides(): void {
    const prev = this.growthZoneLines.geometry;
    this.growthZoneLines.geometry = this.pipeline.buildGrowthZoneGuides(
      this.currentConfig.trace.rootDepth,
      1600
    );
    prev.dispose();
  }

  private rebuildColliderWireframe(): void {
    const prev = this.colliderLines.geometry;
    this.colliderLines.geometry =
      this.simulator.buildColliderWireframeGeometry();
    prev.dispose();
  }

  public applyViewportSettings(settings: HairViewportSettings): void {
    const prevSemantic = this.viewportSettings.showSemanticZones;
    const prevMacro = this.viewportSettings.showMacroLocks;
    const prevFlow = this.viewportSettings.showFlowGuides;
    const prevGrowth = this.viewportSettings.showGrowthZone;
    this.viewportSettings = { ...settings };

    if (
      settings.showSemanticZones &&
      !prevSemantic &&
      this.pipeline.hasSource()
    ) {
      this.rebuildSemanticZonesPreview();
    }
    if (settings.showMacroLocks && !prevMacro && this.pipeline.hasSource()) {
      this.rebuildMacroLocksPreview();
    }
    if (settings.showFlowGuides && !prevFlow && this.pipeline.hasSource()) {
      this.rebuildFlowGuides();
    }
    if (settings.showGrowthZone && !prevGrowth && this.pipeline.hasSource()) {
      this.rebuildGrowthZoneGuides();
    }

    this.applyDisplayVisibilityAndClipping();

    // Sync grid, sun direction, and native WebGPU 50/50 split plane with core StudioViewportEngine
    const isSplit = this.isHairStep && settings.displayMode === 'split';
    this.ctx.engine.applyEnvironmentSettings({
      showGrid: settings.showGrid,
      sunAzimuth: settings.sunAzimuth,
      sunElevation: settings.sunElevation,
      splitEnabled: isSplit,
      splitPosition: settings.splitPosition,
    });
  }

  private setNormalizedSceneNodesAttached(attached: boolean): void {
    const ensureParent = (obj: THREE.Object3D, parent: THREE.Object3D) => {
      if (attached) {
        if (obj.parent !== parent) parent.add(obj);
      } else if (obj.parent === parent) {
        parent.remove(obj);
      }
    };
    ensureParent(this.hairMesh, this.ctx.rightClipGroup);
    ensureParent(this.mannequinMesh, this.ctx.rightClipGroup);
    ensureParent(this.semanticZonesMesh, this.ctx.rightClipGroup);
    ensureParent(this.macroLocksGroup, this.ctx.rightClipGroup);
    ensureParent(this.originalContainer, this.ctx.leftClipGroup);
    ensureParent(this.flowGuidesLines, this.ctx.subjectRoot);
    ensureParent(this.growthZoneLines, this.ctx.subjectRoot);
    ensureParent(this.rootEditGroup, this.ctx.subjectRoot);
    ensureParent(this.colliderLines, this.ctx.subjectRoot);
  }

  private syncViewportCameraAndFraming(
    showingExportPreview: boolean
  ): void {
    const targetHead = this.pipeline.getTargetHead();
    const wantNativeTargetFraming =
      showingExportPreview && targetHead !== null;
    const perspCam = this.ctx.getPerspCamera();
    const orthoCam = this.ctx.getOrthoCamera();
    const engineWithControls = this.ctx.engine as unknown as {
      orbitControls?: { minDistance: number; maxDistance: number };
    };
    const fog = this.ctx.scene.fog as THREE.FogExp2 | null;

    if (wantNativeTargetFraming && targetHead) {
      const needsReframe =
        !this.isNativeTargetFramingActive ||
        this.framedTargetHeadVersion !== this.targetHeadVersion;
      this.setNormalizedSceneNodesAttached(false);
      this.isNativeTargetFramingActive = true;
      this.isClosePhysicalInspectionActive = true;
      this.framedTargetHeadVersion = this.targetHeadVersion;

      const spanX = targetHead.boundsMax[0] - targetHead.boundsMin[0];
      const spanY = targetHead.boundsMax[1] - targetHead.boundsMin[1];
      const spanZ = targetHead.boundsMax[2] - targetHead.boundsMin[2];
      const headSpan = Math.max(0.05, spanX, spanY, spanZ);
      const maxCoord = Math.max(
        1,
        Math.abs(targetHead.boundsMin[0]),
        Math.abs(targetHead.boundsMax[0]),
        Math.abs(targetHead.boundsMin[1]),
        Math.abs(targetHead.boundsMax[1]),
        Math.abs(targetHead.boundsMin[2]),
        Math.abs(targetHead.boundsMax[2])
      );
      const unitScale = targetHead.unitToCm === 1 ? 100 : 1;

      perspCam.near = Math.max(0.002, Math.min(0.05, headSpan * 0.008));
      perspCam.far = Math.max(100, maxCoord * 12 + headSpan * 40);
      perspCam.updateProjectionMatrix();

      orthoCam.near = -perspCam.far;
      orthoCam.far = perspCam.far;
      orthoCam.updateProjectionMatrix();

      if (fog && typeof fog.density === 'number') {
        fog.density = 0.035 / unitScale;
      }
      if (engineWithControls.orbitControls) {
        engineWithControls.orbitControls.minDistance = Math.max(
          0.04,
          headSpan * 0.14
        );
        engineWithControls.orbitControls.maxDistance = Math.max(
          14,
          maxCoord * 6 + headSpan * 16
        );
      }

      if (needsReframe) {
        this.ctx.frameSubject();
      }
      return;
    }

    const wasNativeTarget = this.isNativeTargetFramingActive;
    if (wasNativeTarget) {
      this.setNormalizedSceneNodesAttached(true);
      this.isNativeTargetFramingActive = false;
      this.framedTargetHeadVersion = -1;
    }

    if (showingExportPreview) {
      this.isClosePhysicalInspectionActive = true;
      perspCam.near = 0.004;
      perspCam.far = 100;
      perspCam.updateProjectionMatrix();
      orthoCam.near = -50;
      orthoCam.far = 100;
      orthoCam.updateProjectionMatrix();
      if (fog && typeof fog.density === 'number') {
        fog.density = 0.035;
      }
      if (engineWithControls.orbitControls) {
        engineWithControls.orbitControls.minDistance = 0.08;
        engineWithControls.orbitControls.maxDistance = 14;
      }
    } else if (wasNativeTarget || this.isClosePhysicalInspectionActive) {
      this.isClosePhysicalInspectionActive = false;
      perspCam.near = 0.05;
      perspCam.far = 100;
      perspCam.updateProjectionMatrix();
      orthoCam.near = -50;
      orthoCam.far = 100;
      orthoCam.updateProjectionMatrix();
      if (fog && typeof fog.density === 'number') {
        fog.density = 0.035;
      }
      if (engineWithControls.orbitControls) {
        engineWithControls.orbitControls.minDistance = 0.55;
        engineWithControls.orbitControls.maxDistance = 14;
      }
    }

    if (wasNativeTarget) {
      this.ctx.frameSubject();
    }
  }

  private applyDisplayVisibilityAndClipping(): void {
    const {
      displayMode,
      baseMeshVisibility,
      splitPosition,
      showSemanticZones,
      showMacroLocks,
      showFlowGuides,
      showGrowthZone,
    } = this.viewportSettings;

    let showingExportPreview = false;

    if (this.wizardStep === 'model') {
      const surface = this.pipeline.getSurface();
      const chromaActive =
        (this.currentConfig.segmentation.useChromaKey ?? true) &&
        this.currentConfig.segmentation.chromaThreshold > 0.005 &&
        Boolean(surface?.hasChromaKeyMask);
      const showKeyed =
        chromaActive &&
        (this.viewportSettings.showKeyedPreview ?? true) &&
        Boolean(this.keyedPreviewGeo);

      this.hairMesh.visible = false;
      this.exportPreviewGroup.visible = false;
      this.semanticZonesMesh.visible = false;
      this.macroLocksGroup.visible = false;
      this.flowGuidesLines.visible = false;
      this.growthZoneLines.visible = false;
      this.rootEditGroup.visible = false;
      this.colliderLines.visible = false;

      if (showKeyed && this.keyedPreviewGeo) {
        this.mannequinMesh.position.set(0, 0, 0);
        this.mannequinMesh.quaternion.identity();
        this.mannequinMesh.geometry = this.keyedPreviewGeo;
        this.mannequinMesh.visible = true;
        this.originalContainer.visible = false;
      } else {
        this.mannequinMesh.visible = false;
        this.originalContainer.visible = true;
      }
    } else if (this.wizardStep === 'semantics') {
      this.hairMesh.visible = false;
      this.exportPreviewGroup.visible = false;
      this.mannequinMesh.visible = false;
      this.colliderLines.visible = false;

      const showingMacro = showMacroLocks && displayMode !== 'original';
      const showingZones =
        !showingMacro && showSemanticZones && displayMode !== 'original';

      this.semanticZonesMesh.visible = showingZones;
      this.macroLocksGroup.visible = showingMacro;
      this.originalContainer.visible = !showingZones && !showingMacro;
      this.flowGuidesLines.visible =
        showFlowGuides && displayMode !== 'original';
      this.growthZoneLines.visible =
        (showGrowthZone || this.rootEditMode) &&
        (this.rootEditMode || displayMode !== 'original');
      this.rootEditGroup.visible =
        this.rootEditMode || (showGrowthZone && displayMode !== 'original');
    } else {
      const isConvertedOrSplit =
        displayMode === 'converted' || displayMode === 'split';
      const hideAllBaseMesh =
        displayMode === 'hairOnly' ||
        (isConvertedOrSplit && baseMeshVisibility === 'hidden');

      if (
        isConvertedOrSplit &&
        baseMeshVisibility === 'faceOnly' &&
        this.faceOnlyMannequinGeo
      ) {
        this.mannequinMesh.geometry = this.faceOnlyMannequinGeo;
      } else if (this.fullMannequinGeo) {
        this.mannequinMesh.geometry = this.fullMannequinGeo;
      }

      const showingSemanticOverlay =
        showSemanticZones &&
        displayMode !== 'original' &&
        !this.physicsConfig.enabled;
      const showingMacroDecomposition =
        !showingSemanticOverlay && showMacroLocks && displayMode !== 'original';
      const canShowHair =
        !showingSemanticOverlay &&
        !showingMacroDecomposition &&
        (isConvertedOrSplit || displayMode === 'hairOnly');
      showingExportPreview =
        this.wizardStep === 'simulation' &&
        this.exportPreview.enabled &&
        canShowHair &&
        Boolean(this.pipeline.getStrandCloud());
      const hasTargetHead =
        showingExportPreview && this.pipeline.getTargetHead() !== null;

      if (showingExportPreview) {
        this.simulator.restoreRestGpu(this.hairMaterial, this.mannequinMesh);
        this.syncExportPreviewGeometryAndTransform();
      }

      this.semanticZonesMesh.visible = showingSemanticOverlay;
      this.macroLocksGroup.visible = showingMacroDecomposition;
      this.exportPreviewGroup.visible = showingExportPreview;
      this.hairMesh.visible = canShowHair && !showingExportPreview;
      this.mannequinMesh.visible =
        !hasTargetHead &&
        !showingSemanticOverlay &&
        isConvertedOrSplit &&
        !hideAllBaseMesh;
      this.originalContainer.visible =
        !hasTargetHead &&
        (displayMode === 'original' || displayMode === 'split');
      this.colliderLines.visible =
        this.physicsConfig.enabled &&
        !showingExportPreview &&
        this.physicsConfig.showColliders &&
        displayMode !== 'original';
      this.flowGuidesLines.visible =
        !hasTargetHead && showFlowGuides && displayMode !== 'original';
      this.growthZoneLines.visible =
        !hasTargetHead &&
        (showGrowthZone || this.rootEditMode) &&
        (this.rootEditMode || displayMode !== 'original');
      this.rootEditGroup.visible =
        !hasTargetHead &&
        (this.rootEditMode || (showGrowthZone && displayMode !== 'original'));
    }

    // Only keep exportPreviewGroup inside rightClipGroup when active so inactive Target .GLB
    // geometry never skews StudioViewportEngine.frameModel() bounding boxes
    if (showingExportPreview) {
      if (this.exportPreviewGroup.parent !== this.ctx.rightClipGroup) {
        this.ctx.rightClipGroup.add(this.exportPreviewGroup);
      }
    } else if (this.exportPreviewGroup.parent === this.ctx.rightClipGroup) {
      this.ctx.rightClipGroup.remove(this.exportPreviewGroup);
    }

    this.syncViewportCameraAndFraming(showingExportPreview);

    const isSplit =
      this.isHairStep &&
      displayMode === 'split' &&
      !(showingExportPreview && this.pipeline.getTargetHead() !== null);
    this.ctx.setSplitPlane(isSplit, splitPosition);
  }

  // ============================================================================
  // Multi-Format Groom Exporters (.glb, .json, .obj, .abc, MetaHuman Python)
  // ============================================================================

  public async exportHairGLB(
    filterOrIncludeMannequin: boolean | GroomExportFilter = false,
    exportTransform?: Partial<GroomExportTransform> | null
  ): Promise<Blob> {
    if (!this.pipeline.getStrandCloud() && this.pipeline.hasSource()) {
      this.pipeline.run(this.currentConfig);
    }
    const isFilterObj =
      typeof filterOrIncludeMannequin === 'object' &&
      filterOrIncludeMannequin !== null;
    const exportFilter = isFilterObj ? filterOrIncludeMannequin : null;
    // Scalp Only strictly excludes mannequin as well as mustache/beard/facial hair
    const includeMannequin = isFilterObj
      ? exportFilter!.preset !== 'scalpOnly' &&
        Boolean(exportFilter!.includeMannequin)
      : Boolean(filterOrIncludeMannequin);
    const cleanTransform = sanitizeGroomExportTransform(
      exportTransform ?? this.exportPreview.transform
    );

    const exportRoot = new THREE.Group();
    exportRoot.name = 'Mesh2HairExport';

    const targetHead = this.pipeline.getTargetHead();
    const srcGeo = targetHead
      ? (this.pipeline.buildPhysicalExportPreviewGeometries(
          this.currentConfig.geometry,
          exportFilter,
          cleanTransform
        )?.hairGeometry ?? new THREE.BufferGeometry())
      : this.pipeline.buildCleanExportGeometry(
          this.currentConfig.geometry,
          exportFilter
        );
    const pos = srcGeo.getAttribute('position');
    const hasHairVertices = Boolean(pos && pos.count > 0);

    if (!hasHairVertices && !includeMannequin) {
      srcGeo.dispose();
      throw new Error(
        'No active hair strands match the selected export group filter.'
      );
    }

    let cleanGeo: THREE.BufferGeometry | null = null;
    let stdHairMat: THREE.MeshStandardMaterial | null = null;
    let mannequinExportGeo: THREE.BufferGeometry | null = null;
    let mannequinExportMat: THREE.MeshStandardMaterial | null = null;
    const hasCustomTransform =
      !targetHead && !isIdentityGroomExportTransform(cleanTransform);
    const xf = hasCustomTransform
      ? createCoordinateTransformer(
          'threeYUpNormalized',
          this.pipeline.getVolume(),
          cleanTransform
        )
      : null;

    if (hasHairVertices) {
      cleanGeo = new THREE.BufferGeometry();
      const norm = srcGeo.getAttribute('normal');
      const uvAttr = srcGeo.getAttribute('uv');
      const col = srcGeo.getAttribute('color');
      const idx = srcGeo.getIndex();

      if (pos) {
        const clonedPos = pos.clone() as THREE.BufferAttribute;
        if (xf) {
          const arr = clonedPos.array as Float32Array;
          for (let i = 0; i < arr.length; i += 3) {
            const [tx, ty, tz] = xf.transformPointToThreePreview(
              arr[i],
              arr[i + 1],
              arr[i + 2]
            );
            arr[i] = tx;
            arr[i + 1] = ty;
            arr[i + 2] = tz;
          }
          clonedPos.needsUpdate = true;
        }
        cleanGeo.setAttribute('position', clonedPos);
      }
      if (norm) cleanGeo.setAttribute('normal', norm.clone());
      if (uvAttr) cleanGeo.setAttribute('uv', uvAttr.clone());
      if (col) cleanGeo.setAttribute('color', col.clone());
      if (idx) cleanGeo.setIndex(idx.clone());

      stdHairMat = new THREE.MeshStandardMaterial({
        name: 'StylizedHairVertexColor',
        vertexColors: true,
        roughness: 0.56,
        metalness: 0.04,
        side: THREE.DoubleSide,
      });
      const hairExportMesh = new THREE.Mesh(cleanGeo, stdHairMat);
      hairExportMesh.name = 'StylizedHair';
      exportRoot.add(hairExportMesh);
    }
    srcGeo.dispose();

    if (includeMannequin) {
      mannequinExportGeo = this.mannequinMesh.geometry.clone();
      if (xf) {
        const mPos = mannequinExportGeo.getAttribute(
          'position'
        ) as THREE.BufferAttribute | undefined;
        if (mPos) {
          const arr = mPos.array as Float32Array;
          for (let i = 0; i < arr.length; i += 3) {
            const [tx, ty, tz] = xf.transformPointToThreePreview(
              arr[i],
              arr[i + 1],
              arr[i + 2]
            );
            arr[i] = tx;
            arr[i + 1] = ty;
            arr[i + 2] = tz;
          }
          mPos.needsUpdate = true;
          mannequinExportGeo.computeBoundingBox();
          mannequinExportGeo.computeBoundingSphere();
        }
      }
      mannequinExportMat = new THREE.MeshStandardMaterial({
        name: 'MannequinBase',
        vertexColors: true,
        roughness: 0.8,
        metalness: 0.05,
      });
      const baseExport = new THREE.Mesh(mannequinExportGeo, mannequinExportMat);
      baseExport.name = 'MannequinHead';
      exportRoot.add(baseExport);
    }

    try {
      const exporter = new GLTFExporter();
      const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
        exporter.parse(
          exportRoot,
          (res) => {
            if (res instanceof ArrayBuffer) {
              resolve(res);
            } else {
              reject(new Error('Expected binary GLB ArrayBuffer output.'));
            }
          },
          (err) => reject(err),
          { binary: true }
        );
      });

      return new Blob([arrayBuffer], { type: 'model/gltf-binary' });
    } finally {
      cleanGeo?.dispose();
      stdHairMat?.dispose();
      mannequinExportGeo?.dispose();
      mannequinExportMat?.dispose();
    }
  }

  public exportCurvesJSON(
    coordinateSpace: GroomCoordinateSpace = 'blenderZUpMeters',
    exportFilter?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): SerializedHairCurveDocument {
    if (!this.pipeline.getStrandCloud() && this.pipeline.hasSource()) {
      this.pipeline.run(this.currentConfig);
    }
    return this.pipeline.exportCurvesJSON(
      100000,
      coordinateSpace,
      this.currentConfig.geometry.strandWidth,
      exportFilter,
      exportTransform ?? this.exportPreview.transform,
      this.currentConfig.geometry.facialStrandWidth,
      this.currentConfig.geometry.tipTaperPower ?? 0.68
    );
  }

  public exportBlenderCurvesOBJ(
    coordinateSpace: GroomCoordinateSpace = 'blenderZUpMeters',
    exportFilter?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): string {
    if (!this.pipeline.getStrandCloud() && this.pipeline.hasSource()) {
      this.pipeline.run(this.currentConfig);
    }
    return this.pipeline.exportBlenderCurvesOBJ(
      coordinateSpace,
      exportFilter,
      exportTransform ?? this.exportPreview.transform
    );
  }

  public exportBlenderMetaHumanScript(
    jsonFilename: string,
    abcFilename: string,
    locale: 'en' | 'ru' = 'en',
    exportFilter?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): string {
    return this.pipeline.exportBlenderMetaHumanScript(
      jsonFilename,
      abcFilename,
      locale,
      exportFilter,
      exportTransform ?? this.exportPreview.transform
    );
  }

  public exportGroomAlembic(
    coordinateSpace: GroomCoordinateSpace = 'ue5MetaHumanCentimeters',
    exportFilter?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): Blob {
    if (!this.pipeline.getStrandCloud() && this.pipeline.hasSource()) {
      this.pipeline.run(this.currentConfig);
    }
    return this.pipeline.exportGroomAlembic(
      coordinateSpace,
      this.currentConfig.geometry.strandWidth,
      this.currentConfig.geometry.tipTaperPower ?? 0.68,
      exportFilter,
      exportTransform ?? this.exportPreview.transform,
      this.currentConfig.geometry.facialStrandWidth
    );
  }

  private clearTargetHeadContainer(): void {
    while (this.targetHeadPreviewContainer.children.length > 0) {
      const child = this.targetHeadPreviewContainer.children[0];
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else if (obj.material) {
            obj.material.dispose();
          }
        }
      });
      this.targetHeadPreviewContainer.remove(child);
    }
  }

  private clearOriginalContainer(): void {
    while (this.originalContainer.children.length > 0) {
      const child = this.originalContainer.children[0];
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else if (obj.material) {
            obj.material.dispose();
          }
        }
      });
      this.originalContainer.remove(child);
    }
  }

  public dispose(): void {
    this.pipeline.dispose();
    this.simulator.dispose();
    if (this.faceOnlyMannequinGeo) {
      this.faceOnlyMannequinGeo.dispose();
      this.faceOnlyMannequinGeo = null;
    }
    if (this.keyedPreviewGeo) {
      this.keyedPreviewGeo.dispose();
      this.keyedPreviewGeo = null;
    }
    this.hairMesh.geometry.dispose();
    this.exportPreviewHairMesh.geometry.dispose();
    this.exportPreviewHairMaterial.dispose();
    this.exportPreviewGuidesLines.geometry.dispose();
    this.exportPreviewGuidesMaterial.dispose();
    this.exportPreviewAxesLines.geometry.dispose();
    this.exportPreviewAxesMaterial.dispose();
    this.clearTargetHeadContainer();
    const fallbackTex = this.hairMaterial.userData._fallbackGuideTex as
      | THREE.DataTexture
      | undefined;
    fallbackTex?.dispose();
    this.hairMaterial.dispose();
    this.semanticZonesMesh.geometry.dispose();
    this.semanticZonesMaterial.dispose();
    this.brushCursorPrimary.geometry.dispose();
    this.brushCursorPrimaryMat.dispose();
    this.brushCursorMirror.geometry.dispose();
    this.brushCursorMirrorMat.dispose();
    this.macroLocksMesh.geometry.dispose();
    this.macroLocksMaterial.dispose();
    this.macroLockSpinesLines.geometry.dispose();
    this.macroLockSpinesMaterial.dispose();
    this.mannequinMaterial.dispose();
    this.flowGuidesLines.geometry.dispose();
    this.flowGuidesMaterial.dispose();
    this.growthZoneLines.geometry.dispose();
    this.growthZoneMaterial.dispose();
    this.colliderLines.geometry.dispose();
    this.colliderLinesMaterial.dispose();
    this.rootConnectorLine.geometry.dispose();
    this.rootConnectorMaterial.dispose();
    this.rootNodeCoreGeo.dispose();
    this.rootNodeHaloGeo.dispose();
    this.rootNodePickGeo.dispose();
    this.rootNodeSelectedMat.dispose();
    this.rootNodeDefaultMat.dispose();
    this.rootNodeHaloSelectedMat.dispose();
    this.rootNodeHaloDefaultMat.dispose();
    this.rootNodePickMat.dispose();
    this.clearOriginalContainer();
  }
}

export function createMesh2HairStudioPlugin(
  options: CreateMesh2HairPluginOptions
): StudioPlugin<Mesh2HairPluginController> {
  return {
    id: 'studio.plugin.mesh2hair',
    name: 'Mesh2Hair Grooming & WebGPU Physics Suite',
    version: '1.0.0',
    activate(ctx) {
      return new Mesh2HairPluginRuntime(ctx, options);
    },
  };
}
