import type * as THREE from 'three/webgpu';
import type { StudioViewportEngine } from './core/StudioViewportEngine';
import type { ManipMode, ProjectionMode } from './types';

export interface StudioPointerEventContext {
  clientX: number;
  clientY: number;
  /** Canvas-relative X in CSS pixels */
  localX: number;
  /** Canvas-relative Y in CSS pixels */
  localY: number;
  insideCanvas: boolean;
  width: number;
  height: number;
  button: number;
  altKey: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  /** Pre-configured Raycaster aligned with the pointer and active camera */
  raycaster: THREE.Raycaster;
}

export interface StudioPluginContext {
  readonly engine: StudioViewportEngine;
  readonly scene: THREE.Scene;
  /** Root Object3D transformed by workspace Move/Rotate/Scale tools */
  readonly subjectRoot: THREE.Group;
  /** Native WebGPU ClippingGroup clipped to X <= splitPosition when split mode is active */
  readonly leftClipGroup: THREE.ClippingGroup;
  /** Native WebGPU ClippingGroup clipped to X >= splitPosition when split mode is active */
  readonly rightClipGroup: THREE.ClippingGroup;

  getActiveCamera(): THREE.PerspectiveCamera | THREE.OrthographicCamera;
  getPerspCamera(): THREE.PerspectiveCamera;
  getOrthoCamera(): THREE.OrthographicCamera;
  getProjection(): ProjectionMode;
  getManipMode(): ManipMode;
  isSoftwareRasterizer(): boolean;
  getSunDirection(target?: THREE.Vector3): THREE.Vector3;

  setOrbitEnabled(enabled: boolean): void;
  setCanvasCursor(cursor: string): void;
  setSplitPlane(enabled: boolean, positionX: number): void;

  /** Attaches workspace TransformControls to a plugin-managed sub-object (e.g. a curve control point) */
  attachCustomGizmo(
    target: THREE.Object3D,
    mode?: 'translate' | 'rotate' | 'scale',
    size?: number
  ): void;
  /** Restores workspace TransformControls back to default subjectRoot behavior */
  detachCustomGizmo(): void;
  isTransformGizmoHovered(): boolean;
  isTransformGizmoDragging(): boolean;
  getTransformGizmoObject(): THREE.Object3D | undefined;

  frameSubject(): void;
  requestRender(): void;
}

export interface StudioPluginInstance<TApi = unknown> {
  /** Strongly-typed imperative controller API exposed to plugin UI components */
  readonly api?: TApi;

  /** Invoked whenever the workspace ingests a new GLB/GLTF or Object3D asset */
  onModelLoaded?(
    rawScene: THREE.Object3D,
    modelName: string
  ): Promise<void> | void;

  /**
   * Invoked on every rendered frame with clamped delta time `dt` (seconds).
   * Return `true` to keep the WebGPU continuous render loop running (e.g. active physics simulation).
   */
  onTick?(dt: number, nowSec: number): boolean;

  /** Invoked when the studio key light (sun azimuth/elevation) changes */
  onSunDirectionChange?(sunDir: THREE.Vector3): void;

  /**
   * Invoked when the user switches Orbit / Move / Rotate / Scale mode.
   * Return `true` if the plugin handled custom gizmo attachment itself.
   */
  onManipModeChange?(mode: ManipMode): boolean | void;

  /** Capture-phase pointerdown hook before OrbitControls. Return `true` to consume the event. */
  onPointerDown?(e: PointerEvent, ptr: StudioPointerEventContext): boolean;
  /** Window pointermove hook. Return `true` if handled exclusively by the plugin. */
  onPointerMove?(e: PointerEvent, ptr: StudioPointerEventContext): boolean;
  /** Window pointerup hook. */
  onPointerUp?(e: PointerEvent, ptr: StudioPointerEventContext): void;
  /** Canvas pointerleave hook. */
  onPointerLeave?(): void;

  /** Invoked continuously while a plugin's custom TransformControls target is dragged */
  onTransformGizmoChange?(object: THREE.Object3D): void;
  /** Invoked on drag release when a plugin's custom TransformControls target finishes moving */
  onTransformGizmoCommit?(object: THREE.Object3D): void;

  /**
   * Optional custom world-space focus bounding box for `frameModel()` and camera view presets
   * (e.g. active fitted target head cranial region + fitted hair strands).
   */
  getCustomFocusBounds?(
    targetBox: THREE.Box3
  ): { forwardSignZ?: 1 | -1 } | boolean;

  /** Clean up GPU geometries, NodeMaterials, textures, and state */
  dispose?(): void;
}

export interface StudioPlugin<TApi = unknown> {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  activate(ctx: StudioPluginContext): StudioPluginInstance<TApi>;
}
