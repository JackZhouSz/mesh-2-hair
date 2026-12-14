export type ManipMode = 'orbit' | 'translate' | 'rotate' | 'scale';
export type ProjectionMode = 'perspective' | 'orthographic';

export type CameraPreset =
  | 'front'
  | 'back'
  | 'right'
  | 'left'
  | 'top'
  | 'bottom'
  | 'home';

export type CameraViewKey =
  | 'perspective'
  | 'ortho'
  | 'front'
  | 'back'
  | 'right'
  | 'left'
  | 'top'
  | 'bottom';

export type WebGPUBackendKind = 'initializing' | 'webgpu' | 'webgl2-fallback';

export interface CameraBasisState {
  matrixElements: number[];
  projection: ProjectionMode;
  viewKey: CameraViewKey;
}

export interface ModelTransformSnapshot {
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
}

export interface StudioEnvironmentSettings {
  showGrid: boolean;
  sunAzimuth: number;
  sunElevation: number;
  splitEnabled: boolean;
  /** World-space X split plane coordinate (-0.65..0.65) */
  splitPosition: number;
}

export interface StudioEngineCallbacks {
  onCameraBasisChange: (basis: CameraBasisState) => void;
  onBackendReady?: (backend: WebGPUBackendKind) => void;
  onLoadingChange?: (loading: boolean, error?: string | null) => void;
  onTransformCommit?: (transform: ModelTransformSnapshot) => void;
  onModelIngested?: (modelName: string) => void;
}
