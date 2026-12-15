export {
  createMesh2HairStudioPlugin,
  type CreateMesh2HairPluginOptions,
} from './Mesh2HairStudioPlugin';
export {
  I18nProvider,
  useI18n,
  type Locale,
  type TranslationCatalog,
} from './i18n';
export * from './mesh2hair';
export type {
  BaseMeshVisibility,
  ExampleModelAsset,
  ExampleModelId,
  ExportPreviewConfig,
  HairStats,
  HairViewportSettings,
  Mesh2HairPluginCallbacks,
  Mesh2HairPluginController,
  Mesh2HairPluginHistorySlice,
  SculptOverlayState,
  SemanticBrushConfig,
  TargetHeadSummary,
  ViewDisplayMode,
  WizardStepId,
} from './types';
export {
  Mesh2HairWorkspace,
  type Mesh2HairWorkspaceProps,
} from './ui/Mesh2HairWorkspace';
export {
  PipelineSplashModal,
  type PipelineSplashModalProps,
  type PipelineStageImages,
} from './ui/PipelineSplashModal';
export { PropertiesSidebar } from './ui/PropertiesSidebar';
export { SculptAssetShelf } from './ui/SculptAssetShelf';
