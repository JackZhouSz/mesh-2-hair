import type * as THREE from 'three';
import type {
  ChaosPhysicsConfig,
  GroomCoordinateSpace,
  GroomExportBoundsCm,
  GroomExportFilter,
  GroomExportTransform,
  GroomGroupStrandCounts,
  GroomPhysicalExportMetrics,
  GroomSculptConfig,
  GroomSculptToolId,
  HairRootPoint,
  HairShaderConfig,
  HairStylePresetId,
  ManualTriangleZoneCode,
  Mesh2HairPipelineConfig,
  PipelineRunOptions,
  PipelineStageTimings,
  ResolvedFacialHairMode,
  ResolvedGenerationMethod,
  ResolvedHairstyleType,
  SemanticZonePresenceFlags,
  SemanticZoneTriangleCounts,
  SerializedHairCurveDocument,
  StrandSculptSnapshot,
} from './mesh2hair';

export type WizardStepId = 'model' | 'semantics' | 'shape' | 'simulation';

export type ExampleModelId = 'tripoMale' | 'femaleLong';

export interface ExampleModelAsset {
  id: ExampleModelId;
  url: string;
  name: string;
}

export type ViewDisplayMode =
  | 'converted'
  | 'split'
  | 'hairOnly'
  | 'original';

export type BaseMeshVisibility = 'full' | 'faceOnly' | 'hidden';

export interface SemanticBrushConfig {
  enabled: boolean;
  /** 1..5 = groom_group_id 0..4, 0 = force skin/exclude, -1 = restore auto */
  targetZoneCode: ManualTriangleZoneCode;
  /** World-space brush radius (0.02..0.24 in 1.8m normalized portrait units) */
  radius: number;
  /** Mirror brush strokes across anatomical head X-symmetry plane */
  mirrorX: boolean;
}

export interface SculptOverlayState {
  visible: boolean;
  tool: GroomSculptToolId;
  x: number;
  y: number;
  radiusPx: number;
  invert: boolean;
  isCutting: boolean;
  cutStartX: number;
  cutStartY: number;
  cutEndX: number;
  cutEndY: number;
}

export interface HairViewportSettings {
  displayMode: ViewDisplayMode;
  baseMeshVisibility: BaseMeshVisibility;
  /** -0.65..0.65 world X split plane position when displayMode === 'split' */
  splitPosition: number;
  /** Show chroma-keyed bust + despilled remaining hair on Step 01 instead of raw green GLB */
  showKeyedPreview?: boolean;
  showSemanticZones: boolean;
  showMacroLocks: boolean;
  showGrowthZone: boolean;
  showFlowGuides: boolean;
  showGrid: boolean;
  sunAzimuth: number;
  sunElevation: number;
}

export interface TargetHeadSummary {
  name: string;
  triangleCount: number;
  scalpTriangleCount: number;
  hasMeshUVs: boolean;
  detectedUnit: 'm' | 'cm';
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
}

export interface ExportPreviewConfig {
  enabled: boolean;
  showGuides: boolean;
  showTargetHead?: boolean;
  transform: GroomExportTransform;
  filter: GroomExportFilter;
}

export interface HairStats {
  modelName: string;
  hasHairGenerated: boolean;
  sourceTriangles: number;
  hairRegionTriangles: number;
  generatedStrands: number;
  deletedStrands: number;
  hasSculptEdits: boolean;
  generatedTriangles: number;
  hasChromaKeyHead: boolean;
  detectedArchetype: 'female' | 'male';
  resolvedArchetype: 'female' | 'male';
  resolvedHairstyle: ResolvedHairstyleType;
  resolvedFacialHair: ResolvedFacialHairMode;
  detectedHairstyle: ResolvedHairstyleType;
  detectedFacialHair: ResolvedFacialHairMode;
  detectedZones: SemanticZonePresenceFlags;
  resolvedZones: SemanticZonePresenceFlags;
  zoneTriangleCounts: SemanticZoneTriangleCounts;
  groomStrandCounts: GroomGroupStrandCounts;
  resolvedGenerationMethod: ResolvedGenerationMethod;
  macroLockCount: number;
  manualStrokeCount: number;
  overriddenTriangleCount: number;
  hairRootPoints: HairRootPoint[];
  isCustomRootPoints: boolean;
  timings: PipelineStageTimings;
}

export interface Mesh2HairPluginHistorySlice {
  config: Mesh2HairPipelineConfig;
  activePreset: HairStylePresetId;
  physics: ChaosPhysicsConfig;
  manualOverrides: Int8Array | null;
  sculptSnapshot: StrandSculptSnapshot | null;
}

export interface Mesh2HairPluginCallbacks {
  onStatsChange: (stats: HairStats) => void;
  onManualBrushChange?: (
    strokeCount: number,
    overriddenTriangles: number
  ) => void;
  onBrushCommit?: (overrides: Int8Array | null) => void;
  onSculptCommit?: (snapshot: StrandSculptSnapshot | null) => void;
  onSculptOverlayChange?: (overlay: SculptOverlayState) => void;
  onRootPointsCommit?: (points: HairRootPoint[] | null) => void;
  onRootEditSelectionChange?: (selectedIndex: number) => void;
}

export interface Mesh2HairPluginController {
  setWizardStep(step: WizardStepId): void;
  updatePipelineConfig(
    nextConfig: Mesh2HairPipelineConfig,
    options?: PipelineRunOptions
  ): void;
  updateShaderOnly(shaderConfig: HairShaderConfig): void;
  applyViewportSettings(settings: HairViewportSettings): void;
  setSemanticBrushConfig(brush: SemanticBrushConfig): void;
  setGroomSculptConfig(sculpt: GroomSculptConfig): void;
  setRootEditMode(enabled: boolean): void;
  selectRootPoint(index: number): void;
  addRootPoint(pos?: HairRootPoint): void;
  deleteSelectedRootPoint(): void;
  applyStrandSculptSnapshot(snapshot: StrandSculptSnapshot | null): void;
  resetSculptEdits(): void;
  undoBrushStroke(): boolean;
  clearBrushStrokes(): void;
  getManualOverridesSnapshot(): Int8Array | null;
  applyManualOverridesSnapshot(snapshot: Int8Array | null): void;
  updatePhysicsConfig(nextPhysics: ChaosPhysicsConfig): void;
  triggerPhysicsImpulse(): void;
  resetPhysicsState(): void;
  loadTargetHeadFromFile(file: File): Promise<TargetHeadSummary>;
  setTargetHeadObject(
    rawRoot: THREE.Object3D | null,
    name?: string
  ): TargetHeadSummary | null;
  clearTargetHead(): void;
  getTargetHeadSummary(): TargetHeadSummary | null;
  setExportPreview(config: ExportPreviewConfig): void;
  getExportBoundsCm(
    exportFilter?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): GroomExportBoundsCm | null;
  getPhysicalExportMetrics(
    exportFilter?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): GroomPhysicalExportMetrics | null;
  exportHairGLB(
    filterOrIncludeMannequin?: boolean | GroomExportFilter,
    exportTransform?: Partial<GroomExportTransform> | null
  ): Promise<Blob>;
  exportCurvesJSON(
    coordinateSpace?: GroomCoordinateSpace,
    exportFilter?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): SerializedHairCurveDocument;
  exportBlenderCurvesOBJ(
    coordinateSpace?: GroomCoordinateSpace,
    exportFilter?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): string;
  exportBlenderMetaHumanScript(
    jsonFilename: string,
    abcFilename: string,
    locale?: 'en' | 'ru',
    exportFilter?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): string;
  exportGroomAlembic(
    coordinateSpace?: GroomCoordinateSpace,
    exportFilter?: GroomExportFilter | readonly number[] | null,
    exportTransform?: Partial<GroomExportTransform> | null
  ): Blob;
}
