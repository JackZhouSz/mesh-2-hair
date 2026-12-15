import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Crosshair,
  Download,
  Eye,
  FileCode2,
  FileJson,
  Paintbrush,
  Pause,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Shield,
  Trash2,
  Undo2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useI18n } from '../i18n';
import {
  LIBRARY_STYLE_PRESETS,
  countFilteredExportStrands,
  createGroomExportFilter,
  deriveGroomExportPreset,
  type ChaosPhysicsConfig,
  type CharacterHeadArchetype,
  type GroomCoordinateSpace,
  type GroomExportBoundsCm,
  type GroomExportFilter,
  type GroomExportTransform,
  type GroomPhysicalExportMetrics,
  type HairGenerationMethod,
  type HairGeometryType,
  type HairStylePresetId,
  type HairstyleSemanticType,
  type HeadMotionPreset,
  type ManualTriangleZoneCode,
  type Mesh2HairPipelineConfig,
  type SemanticZoneToggle,
} from '../mesh2hair';
import type {
  ExampleModelId,
  HairStats,
  SemanticBrushConfig,
  TargetHeadSummary,
  WizardStepId,
} from '../types';

interface PropertiesSidebarProps {
  wizardStep: WizardStepId;
  config: Mesh2HairPipelineConfig;
  physics: ChaosPhysicsConfig;
  brush: SemanticBrushConfig;
  rootEditMode: boolean;
  selectedRootIndex: number;
  exportSpace: GroomCoordinateSpace;
  exportFilter: GroomExportFilter;
  exportTransform: GroomExportTransform;
  exportPreviewEnabled: boolean;
  exportPreviewShowGuides: boolean;
  exportPreviewShowTargetHead: boolean;
  exportBoundsCm: GroomExportBoundsCm | null;
  targetHeadSummary: TargetHeadSummary | null;
  physicalExportMetrics: GroomPhysicalExportMetrics | null;
  activePreset: HairStylePresetId;
  activeExample: ExampleModelId | null;
  stats: HairStats | null;
  loading?: boolean;
  exportingGlb: boolean;
  canUndo: boolean;
  canRedo: boolean;
  showKeyedPreview?: boolean;
  onToggleKeyedPreview?: (showKeyed: boolean) => void;
  onOpenPipelineGuide?: () => void;
  onSelectStep: (step: WizardStepId) => void;
  onSelectPreset: (presetId: HairStylePresetId) => void;
  onUpdateConfig: (next: Mesh2HairPipelineConfig) => void;
  onUpdatePhysics: (patch: Partial<ChaosPhysicsConfig>) => void;
  onTriggerPhysicsImpulse: () => void;
  onResetPhysics: () => void;
  onUpdateBrush: (patch: Partial<SemanticBrushConfig>) => void;
  onToggleRootEditMode: () => void;
  onSelectRootPoint: (index: number) => void;
  onAddRootPoint: () => void;
  onDeleteSelectedRootPoint: () => void;
  onResetRootPoints: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onClearBrush: () => void;
  onLoadExample: (exampleId: ExampleModelId) => void;
  onUploadFile: (file: File) => void;
  onUploadTargetHeadFile: (file: File) => void;
  onClearTargetHead: () => void;
  onChangeExportSpace: (space: GroomCoordinateSpace) => void;
  onChangeExportFilter: (filter: GroomExportFilter) => void;
  onChangeExportTransform: (next: GroomExportTransform) => void;
  onToggleExportPreview: (enabled: boolean) => void;
  onToggleExportPreviewGuides: (showGuides: boolean) => void;
  onToggleExportPreviewTargetHead: (showTargetHead: boolean) => void;
  onExportAlembic: () => void;
  onExportMetaHumanBundle: () => void;
  onExportBlenderOBJ: () => void;
  onExportCurvesJSON: () => void;
  onExportGLB: () => void;
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format?: (val: number) => string;
  live?: boolean;
  debounceMs?: number;
  onChange: (val: number) => void;
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  format,
  live = false,
  debounceMs = 260,
  onChange,
}: SliderRowProps) {
  const [draftValue, setDraftValue] = useState<number | null>(null);
  const pendingValueRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const flushPending = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingValueRef.current;
    if (pending !== null) {
      pendingValueRef.current = null;
      setDraftValue(null);
      onChangeRef.current(pending);
    }
  }, []);

  const handleInputChange = useCallback(
    (nextVal: number) => {
      if (live) {
        onChangeRef.current(nextVal);
        return;
      }
      pendingValueRef.current = nextVal;
      setDraftValue(nextVal);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const committed = pendingValueRef.current;
        pendingValueRef.current = null;
        setDraftValue(null);
        if (committed !== null) {
          onChangeRef.current(committed);
        }
      }, debounceMs);
    },
    [debounceMs, live]
  );

  const shownValue = draftValue ?? value;
  const display = format ? format(shownValue) : shownValue.toFixed(2);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-[#c5cbd6] truncate">{label}</span>
        <span className="font-mono text-[11px] text-[#e6e8ec] tabular-nums shrink-0">
          {display}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={shownValue}
        onChange={(e) => handleInputChange(Number(e.target.value))}
        onPointerUp={flushPending}
        onPointerCancel={flushPending}
        onKeyUp={flushPending}
        onBlur={flushPending}
        className="w-full studio-slider"
      />
    </div>
  );
}

export function PropertiesSidebar({
  wizardStep,
  config,
  physics,
  brush,
  rootEditMode,
  selectedRootIndex,
  exportSpace,
  exportFilter,
  exportPreviewEnabled,
  exportPreviewShowGuides,
  exportPreviewShowTargetHead,
  targetHeadSummary,
  physicalExportMetrics,
  activePreset,
  activeExample,
  stats,
  loading = false,
  exportingGlb,
  canUndo,
  canRedo,
  showKeyedPreview = true,
  onToggleKeyedPreview,
  onOpenPipelineGuide,
  onSelectStep,
  onSelectPreset,
  onUpdateConfig,
  onUpdatePhysics,
  onTriggerPhysicsImpulse,
  onResetPhysics,
  onUpdateBrush,
  onToggleRootEditMode,
  onSelectRootPoint,
  onAddRootPoint,
  onDeleteSelectedRootPoint,
  onResetRootPoints,
  onUndo,
  onRedo,
  onClearBrush,
  onLoadExample,
  onUploadFile,
  onUploadTargetHeadFile,
  onClearTargetHead,
  onChangeExportSpace,
  onChangeExportFilter,
  onToggleExportPreview,
  onToggleExportPreviewGuides,
  onToggleExportPreviewTargetHead,
  onExportAlembic,
  onExportMetaHumanBundle,
  onExportBlenderOBJ,
  onExportCurvesJSON,
  onExportGLB,
}: PropertiesSidebarProps) {
  const { t, formatNumber } = useI18n();
  const [shapeDomainPanel, setShapeDomainPanel] = useState<
    'headHair' | 'facialHair'
  >('headHair');
  const [facialSubTab, setFacialSubTab] = useState<
    'mustache' | 'stubble' | 'beard' | 'eyebrows'
  >('mustache');
  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const targetHeadFileInputRef = useRef<HTMLInputElement | null>(null);

  const stepItems: { id: WizardStepId; num: string; label: string }[] = [
    { id: 'model', ...t.sidebar.steps.model },
    { id: 'semantics', ...t.sidebar.steps.semantics },
    { id: 'shape', ...t.sidebar.steps.shape },
    { id: 'simulation', ...t.sidebar.steps.simulation },
  ];

  const generationMethods: { id: HairGenerationMethod; label: string }[] = [
    { id: 'macroLocks', label: t.sidebar.step3.generationMethods.macroLocks },
    { id: 'flowField', label: t.sidebar.step3.generationMethods.flowField },
    { id: 'auto', label: t.sidebar.step3.generationMethods.auto },
  ];

  const archetypeOptions: { id: CharacterHeadArchetype; label: string }[] = [
    { id: 'auto', label: t.sidebar.step2.archetypeOptions.auto },
    { id: 'female', label: t.sidebar.step2.archetypeOptions.female },
    { id: 'male', label: t.sidebar.step2.archetypeOptions.male },
  ];

  const hairstyleSuboptions: { id: HairstyleSemanticType; label: string }[] = [
    { id: 'auto', label: t.sidebar.step2.hairstyleOptions.auto },
    { id: 'longFemale', label: t.sidebar.step2.hairstyleOptions.longFemale },
    { id: 'shortMedium', label: t.sidebar.step2.hairstyleOptions.shortMedium },
  ];

  const zoneToggles: { id: SemanticZoneToggle; label: string }[] = [
    { id: 'auto', label: t.sidebar.step2.zoneToggles.auto },
    { id: 'on', label: t.sidebar.step2.zoneToggles.on },
    { id: 'off', label: t.sidebar.step2.zoneToggles.off },
  ];

  const brushTargets: {
    code: ManualTriangleZoneCode;
    label: string;
    swatch: string;
  }[] = [
    { code: 1, label: t.sidebar.step2.brushTargets.headHair, swatch: '#f58524' },
    { code: 2, label: t.sidebar.step2.brushTargets.mustache, swatch: '#f24570' },
    { code: 3, label: t.sidebar.step2.brushTargets.beard, swatch: '#38d18f' },
    { code: 4, label: t.sidebar.step2.brushTargets.stubble, swatch: '#38bff5' },
    { code: 5, label: t.sidebar.step2.brushTargets.eyebrows, swatch: '#b87af9' },
    { code: 0, label: t.sidebar.step2.brushTargets.skinErase, swatch: '#525866' },
  ];

  const geometryTypes: { id: HairGeometryType; label: string }[] = [
    { id: 'vLocks', label: t.sidebar.step3.geometryTypes.vLocks },
    { id: 'ribbons', label: t.sidebar.step3.geometryTypes.ribbons },
    { id: 'strands', label: t.sidebar.step3.geometryTypes.strands },
    { id: 'tubes', label: t.sidebar.step3.geometryTypes.tubes },
  ];

  const headMotions: { id: HeadMotionPreset; label: string }[] = [
    { id: 'nodYesNo', label: t.sidebar.step4.headMotions.nodYesNo },
    { id: 'whipTurn', label: t.sidebar.step4.headMotions.whipTurn },
    { id: 'walkCycle', label: t.sidebar.step4.headMotions.walkCycle },
    { id: 'idle', label: t.sidebar.step4.headMotions.idle },
    { id: 'manualDrag', label: t.sidebar.step4.headMotions.manualDrag },
  ];

  const exportSpaces: { id: GroomCoordinateSpace; label: string }[] = [
    {
      id: 'blenderZUpMeters',
      label: t.sidebar.step4.exportSpaces.blenderZUpMeters,
    },
    {
      id: 'ue5MetaHumanCentimeters',
      label: t.sidebar.step4.exportSpaces.ue5MetaHumanCentimeters,
    },
    {
      id: 'threeYUpNormalized',
      label: t.sidebar.step4.exportSpaces.threeYUpNormalized,
    },
  ];

  const stepIndex = stepItems.findIndex((s) => s.id === wizardStep);
  const prevStep = stepIndex > 0 ? stepItems[stepIndex - 1].id : null;
  const nextStep =
    stepIndex < stepItems.length - 1 ? stepItems[stepIndex + 1].id : null;

  const isMacroLocksActive = stats?.resolvedGenerationMethod === 'macroLocks';

  const matchingExportCurves = stats
    ? countFilteredExportStrands(stats.groomStrandCounts, exportFilter)
    : 0;
  const canExportCurves = Boolean(stats) && matchingExportCurves > 0;
  const canExportGlb =
    Boolean(stats) &&
    !exportingGlb &&
    (matchingExportCurves > 0 ||
      (exportFilter.includeMannequin && exportFilter.preset !== 'scalpOnly'));

  const handleToggleExportGroup = (
    field: keyof Omit<GroomExportFilter, 'preset'>,
    checked: boolean
  ) => {
    const nextFlags: Omit<GroomExportFilter, 'preset'> = {
      headHair: exportFilter.headHair,
      mustache: exportFilter.mustache,
      beard: exportFilter.beard,
      stubble: exportFilter.stubble,
      eyebrows: exportFilter.eyebrows,
      includeMannequin: exportFilter.includeMannequin,
      [field]: checked,
    };
    onChangeExportFilter({
      ...nextFlags,
      preset: deriveGroomExportPreset(nextFlags),
    });
  };

  const semanticRows: {
    key:
      | 'enableScalpHair'
      | 'enableMustache'
      | 'enableBeard'
      | 'enableStubble'
      | 'enableEyebrows';
    groomName: string;
    label: string;
    swatch: string;
    detected: boolean;
    active: boolean;
    strands: number;
    triangles: number;
  }[] = [
    {
      key: 'enableScalpHair',
      groomName: '0 · head_hair',
      label: t.sidebar.step2.zoneLabels.headHair,
      swatch: '#f58524',
      detected: stats?.detectedZones.headHair ?? false,
      active: stats?.resolvedZones.headHair ?? false,
      strands: stats?.groomStrandCounts.headHair ?? 0,
      triangles: stats?.zoneTriangleCounts.headHair ?? 0,
    },
    {
      key: 'enableMustache',
      groomName: '1 · mustache',
      label: t.sidebar.step2.zoneLabels.mustache,
      swatch: '#f24570',
      detected: stats?.detectedZones.mustache ?? false,
      active: stats?.resolvedZones.mustache ?? false,
      strands: stats?.groomStrandCounts.mustache ?? 0,
      triangles: stats?.zoneTriangleCounts.mustache ?? 0,
    },
    {
      key: 'enableBeard',
      groomName: '2 · beard',
      label: t.sidebar.step2.zoneLabels.beard,
      swatch: '#38d18f',
      detected: stats?.detectedZones.beard ?? false,
      active: stats?.resolvedZones.beard ?? false,
      strands: stats?.groomStrandCounts.beard ?? 0,
      triangles: stats?.zoneTriangleCounts.beard ?? 0,
    },
    {
      key: 'enableStubble',
      groomName: '3 · stubble',
      label: t.sidebar.step2.zoneLabels.stubble,
      swatch: '#38bff5',
      detected: stats?.detectedZones.stubble ?? false,
      active: stats?.resolvedZones.stubble ?? false,
      strands: stats?.groomStrandCounts.stubble ?? 0,
      triangles: stats?.zoneTriangleCounts.stubble ?? 0,
    },
    {
      key: 'enableEyebrows',
      groomName: '4 · eyebrows',
      label: t.sidebar.step2.zoneLabels.eyebrows,
      swatch: '#b87af9',
      detected: stats?.detectedZones.eyebrows ?? false,
      active: stats?.resolvedZones.eyebrows ?? false,
      strands: stats?.groomStrandCounts.eyebrows ?? 0,
      triangles: stats?.zoneTriangleCounts.eyebrows ?? 0,
    },
  ];

  return (
    <aside className="w-[372px] h-full bg-[#17191e] border-l border-white/10 flex flex-col shrink-0 select-none z-20">
      {/* Persistent Model Header & 4-Step Master Stepper */}
      <div className="px-4 pt-3.5 pb-3 border-b border-white/10 flex flex-col gap-2.5">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold text-white truncate">
            {stats
              ? stats.modelName
              : loading
                ? t.sidebar.analyzingModel
                : t.sidebar.noModelLoaded}
          </h2>
          {stats && (
            <div className="flex items-center flex-wrap gap-x-1.5 text-[11px] text-[#9aa1ae] font-mono tabular-nums">
              {(wizardStep === 'shape' || wizardStep === 'simulation') &&
              stats.hasHairGenerated ? (
                <>
                  <span className="text-[#e6e8ec] font-semibold">
                    {formatNumber(stats.generatedStrands)}
                  </span>
                  <span>{t.sidebar.curvesUnit}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {formatNumber(stats.groomStrandCounts.guides)}{' '}
                    {t.sidebar.guidesUnit}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {Math.round(stats.timings.totalMs)} {t.sidebar.msUnit}
                  </span>
                </>
              ) : (
                <>
                  <span className="text-[#e6e8ec] font-semibold">
                    {formatNumber(
                      wizardStep === 'model'
                        ? stats.sourceTriangles
                        : stats.hairRegionTriangles
                    )}
                  </span>
                  <span>{t.sidebar.step2.polygonsCount}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {Math.round(stats.timings.totalMs)} {t.sidebar.msUnit}
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        <div className="grid grid-cols-4 gap-1 p-1 bg-[#111317] rounded-md">
          {stepItems.map((step) => {
            const active = wizardStep === step.id;
            const isLocked = step.id !== 'model' && !stats;
            return (
              <button
                key={step.id}
                type="button"
                disabled={isLocked}
                onClick={() => onSelectStep(step.id)}
                className={`py-1.5 px-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap truncate cursor-pointer disabled:opacity-35 disabled:pointer-events-none ${
                  active
                    ? 'bg-[#f58220] text-[#15171b] font-semibold'
                    : 'text-[#8e96a4] hover:text-[#e6e8ec]'
                }`}
              >
                {step.num}. {step.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Wizard Step Body */}
      <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-5">
        {wizardStep === 'model' && (
          <>
            <section className="flex flex-col gap-3">
              <h3 className="text-xs font-semibold text-white">
                {t.sidebar.step1.title}
              </h3>
              <p className="text-xs text-[#9aa1ae] leading-relaxed">
                {t.sidebar.step1.description}
              </p>

              {onOpenPipelineGuide && (
                <button
                  type="button"
                  onClick={onOpenPipelineGuide}
                  className="py-2 px-3 rounded-lg bg-[#1d2027] hover:bg-[#262b35] border border-white/10 text-xs font-medium text-[#e6e8ec] hover:text-white flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5 text-[#f58220]" />
                  <span>{t.sidebar.step1.openPipelineGuide}</span>
                </button>
              )}

              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => onLoadExample('femaleLong')}
                  className={`p-3 rounded-lg text-left transition-colors border cursor-pointer ${
                    activeExample === 'femaleLong'
                      ? 'bg-[#24201c] border-[#f58220] text-white'
                      : 'bg-[#1d2027] border-white/8 text-[#c5cbd6] hover:border-white/20 hover:text-white'
                  }`}
                >
                  <div className="text-xs font-semibold">
                    {t.sidebar.step1.femaleTitle}
                  </div>
                  <div className="text-[11px] text-[#9aa1ae] mt-0.5">
                    {t.sidebar.step1.femaleSubtitle}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onLoadExample('tripoMale')}
                  className={`p-3 rounded-lg text-left transition-colors border cursor-pointer ${
                    activeExample === 'tripoMale'
                      ? 'bg-[#24201c] border-[#f58220] text-white'
                      : 'bg-[#1d2027] border-white/8 text-[#c5cbd6] hover:border-white/20 hover:text-white'
                  }`}
                >
                  <div className="text-xs font-semibold">
                    {t.sidebar.step1.maleTitle}
                  </div>
                  <div className="text-[11px] text-[#9aa1ae] mt-0.5">
                    {t.sidebar.step1.maleSubtitle}
                  </div>
                </button>
              </div>

              <input
                ref={localFileInputRef}
                type="file"
                accept=".glb,.gltf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUploadFile(file);
                  e.currentTarget.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => localFileInputRef.current?.click()}
                className="py-2.5 px-3 rounded-lg bg-[#232730] hover:bg-[#2d323d] border border-white/10 text-xs font-medium text-white flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                {t.sidebar.step1.uploadOwn}
              </button>
            </section>

            <div className="h-px bg-white/10" />

            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between text-xs">
                <h3 className="font-semibold text-white">
                  {t.sidebar.step1.chromaTitle}
                </h3>
                {stats && (
                  <span className="text-[11px] text-[#9aa1ae]">
                    {stats.hasChromaKeyHead
                      ? t.sidebar.step1.chromaFound
                      : t.sidebar.step1.chromaMissing}
                  </span>
                )}
              </div>

              {stats?.hasChromaKeyHead && onToggleKeyedPreview && (
                <div className="grid grid-cols-2 gap-1 p-1 bg-[#111317] rounded-md">
                  <button
                    type="button"
                    onClick={() => onToggleKeyedPreview(true)}
                    className={`py-1.5 px-2.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      showKeyedPreview &&
                      config.segmentation.chromaThreshold > 0.005
                        ? 'bg-[#2a2d37] text-white shadow-sm'
                        : 'text-[#9aa1ae] hover:text-white'
                    }`}
                  >
                    {t.sidebar.step1.chromaPreviewKeyed}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleKeyedPreview(false)}
                    className={`py-1.5 px-2.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      !showKeyedPreview ||
                      config.segmentation.chromaThreshold <= 0.005
                        ? 'bg-[#2a2d37] text-white shadow-sm'
                        : 'text-[#9aa1ae] hover:text-white'
                    }`}
                  >
                    {t.sidebar.step1.chromaPreviewRaw}
                  </button>
                </div>
              )}

              <SliderRow
                label={t.sidebar.step1.chromaThresholdLabel}
                value={config.segmentation.chromaThreshold}
                min={0}
                max={0.45}
                step={0.01}
                format={(v) =>
                  v <= 0.005 ? t.sidebar.step1.chromaOff : v.toFixed(2)
                }
                onChange={(chromaThreshold) =>
                  onUpdateConfig({
                    ...config,
                    segmentation: {
                      ...config.segmentation,
                      useChromaKey: chromaThreshold > 0.005,
                      chromaThreshold,
                    },
                  })
                }
              />

              <div
                className={
                  config.segmentation.chromaThreshold <= 0.005
                    ? 'opacity-40 pointer-events-none'
                    : ''
                }
              >
                <SliderRow
                  label={t.sidebar.step1.chromaDespillLabel}
                  value={config.segmentation.chromaSpillSuppression ?? 0.92}
                  min={0}
                  max={1}
                  step={0.01}
                  format={(v) =>
                    v <= 0.005
                      ? t.sidebar.step1.chromaOff
                      : `${Math.round(v * 100)}%`
                  }
                  onChange={(chromaSpillSuppression) =>
                    onUpdateConfig({
                      ...config,
                      segmentation: {
                        ...config.segmentation,
                        chromaSpillSuppression,
                      },
                    })
                  }
                />
              </div>
            </section>
          </>
        )}

        {wizardStep === 'semantics' && (
          <>
            {/* Character Archetype */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between text-xs">
                <h3 className="font-semibold text-white">
                  {t.sidebar.step2.archetypeTitle}
                </h3>
                {stats && (
                  <span className="text-[11px] text-[#9aa1ae]">
                    {t.sidebar.step2.autoPrefix}{' '}
                    {stats.detectedArchetype === 'female'
                      ? t.sidebar.step2.femaleHead
                      : t.sidebar.step2.maleHead}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-1 p-1 bg-[#111317] rounded-md">
                {archetypeOptions.map((opt) => {
                  const current =
                    config.segmentation.characterArchetype ?? 'auto';
                  const active = current === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        const nextHairstyle: HairstyleSemanticType =
                          opt.id === 'female'
                            ? 'longFemale'
                            : opt.id === 'male'
                              ? 'shortMedium'
                              : 'auto';
                        onUpdateConfig({
                          ...config,
                          segmentation: {
                            ...config.segmentation,
                            characterArchetype: opt.id,
                            hairstyleType: nextHairstyle,
                            facialHairMode: 'auto',
                          },
                        });
                      }}
                      className={`py-1.5 px-2 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#f58220] text-[#15171b] font-semibold'
                          : 'text-[#8e96a4] hover:text-[#e6e8ec]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 5 MetaHuman Semantic Groom Volumes */}
            <section className="flex flex-col gap-2.5">
              <h3 className="text-xs font-semibold text-white">
                {t.sidebar.step2.semanticVolumesTitle}
              </h3>

              <div className="flex flex-col divide-y divide-white/8 border border-white/10 rounded-lg bg-[#13151a]">
                {semanticRows.map((row) => {
                  const currentToggle: SemanticZoneToggle =
                    config.segmentation[row.key] ?? 'auto';
                  return (
                    <div
                      key={row.key}
                      className="p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex flex-col gap-0.5">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: row.swatch }}
                          />
                          <span className="text-xs font-medium text-white truncate">
                            {row.label}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#8e96a4] font-mono tabular-nums pl-4.5 truncate">
                          <span>{row.groomName}</span>
                          <span className="mx-1">·</span>
                          <span>
                            {row.active
                              ? `${formatNumber(row.triangles)} ${t.sidebar.step2.polygonsCount}`
                              : row.detected
                                ? t.sidebar.step2.autoFound
                                : t.sidebar.step2.autoNone}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-0.5 p-0.5 bg-[#1b1e26] rounded shrink-0">
                        {zoneToggles.map((toggleOpt) => {
                          const selected = currentToggle === toggleOpt.id;
                          return (
                            <button
                              key={toggleOpt.id}
                              type="button"
                              onClick={() =>
                                onUpdateConfig({
                                  ...config,
                                  segmentation: {
                                    ...config.segmentation,
                                    [row.key]: toggleOpt.id,
                                  },
                                })
                              }
                              className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                                selected
                                  ? toggleOpt.id === 'on'
                                    ? 'bg-[#f58220] text-[#15171b] font-semibold'
                                    : 'bg-[#2c313d] text-white'
                                  : 'text-[#8e96a4] hover:text-white'
                              }`}
                            >
                              {toggleOpt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Scalp Hair Length Sub-Type */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-xs text-[#c5cbd6]">
                  {t.sidebar.step2.hairstyleProfile}
                </span>
                <div className="flex items-center gap-1 p-0.5 bg-[#111317] rounded">
                  {hairstyleSuboptions.map((opt) => {
                    const active =
                      (config.segmentation.hairstyleType ?? 'auto') === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          onUpdateConfig({
                            ...config,
                            segmentation: {
                              ...config.segmentation,
                              hairstyleType: opt.id,
                            },
                          })
                        }
                        className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-[#2a2f3a] text-white'
                            : 'text-[#8e96a4] hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(stats?.resolvedZones.headHair ?? true) && (
                <SliderRow
                  label={t.sidebar.step2.templeUnderlayerFill}
                  value={config.segmentation.templeUnderlayerFill ?? 0.85}
                  min={0}
                  max={1}
                  step={0.05}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(templeUnderlayerFill) =>
                    onUpdateConfig({
                      ...config,
                      segmentation: {
                        ...config.segmentation,
                        templeUnderlayerFill,
                      },
                    })
                  }
                />
              )}
            </section>

            <div className="h-px bg-white/10" />

            {/* Interactive 3D Semantic Brush */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-white">
                  {t.sidebar.step2.brushTitle}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateBrush({ enabled: !brush.enabled })
                  }
                  className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                    brush.enabled
                      ? 'bg-[#f58220] text-[#15171b] font-semibold'
                      : 'bg-[#242832] text-[#e6e8ec] hover:bg-[#2f3542]'
                  }`}
                >
                  <Paintbrush className="w-3.5 h-3.5" />
                  {brush.enabled
                    ? t.sidebar.step2.brushActive
                    : t.sidebar.step2.brushEnable}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {brushTargets.map((item) => {
                  const selected =
                    brush.enabled && brush.targetZoneCode === item.code;
                  return (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() =>
                        onUpdateBrush({
                          enabled: true,
                          targetZoneCode: item.code,
                        })
                      }
                      className={`px-2.5 py-1.5 rounded text-xs font-medium flex items-center gap-2 transition-colors border cursor-pointer ${
                        selected
                          ? 'bg-[#26221e] border-[#f58220] text-white'
                          : 'bg-[#1b1e25] border-white/8 text-[#c5cbd6] hover:border-white/20 hover:text-white'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: item.swatch }}
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <SliderRow
                label={t.sidebar.step2.brushRadius}
                value={brush.radius}
                min={0.02}
                max={0.22}
                step={0.005}
                live
                format={(v) =>
                  `${Math.round(v * 1000)} ${t.sidebar.step2.unitsSuffix}`
                }
                onChange={(radius) => onUpdateBrush({ radius })}
              />

              <div className="flex items-center justify-between gap-2 text-xs">
                <label className="flex items-center gap-2 text-[#c5cbd6] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={brush.mirrorX}
                    onChange={(e) =>
                      onUpdateBrush({ mirrorX: e.target.checked })
                    }
                    className="accent-[#f58220] rounded"
                  />
                  <span>{t.sidebar.step2.mirrorX}</span>
                </label>

                {stats && stats.overriddenTriangleCount > 0 && (
                  <span className="text-[11px] font-mono text-[#9aa1ae] tabular-nums">
                    {formatNumber(stats.overriddenTriangleCount)}{' '}
                    {t.sidebar.step2.polygonsCount}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={onUndo}
                  title={t.topBar.undoTitle}
                  className="py-1.5 px-2 rounded bg-[#232730] hover:bg-[#2d323d] disabled:opacity-40 text-xs font-medium text-white flex items-center justify-center gap-1 transition-colors cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span className="truncate">{t.sidebar.step2.undoStroke}</span>
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={onRedo}
                  title={t.topBar.redoTitle}
                  className="py-1.5 px-2 rounded bg-[#232730] hover:bg-[#2d323d] disabled:opacity-40 text-xs font-medium text-white flex items-center justify-center gap-1 transition-colors cursor-pointer"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                  <span className="truncate">{t.sidebar.step2.redoStroke}</span>
                </button>
                <button
                  type="button"
                  disabled={!stats || stats.overriddenTriangleCount === 0}
                  onClick={onClearBrush}
                  className="py-1.5 px-2 rounded bg-[#232730] hover:bg-[#2d323d] disabled:opacity-40 text-xs font-medium text-[#c5cbd6] hover:text-white flex items-center justify-center gap-1 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="truncate">{t.sidebar.step2.clearOverrides}</span>
                </button>
              </div>
            </section>

            <div className="h-px bg-white/10" />

            {/* Blender-Style Growth Root Points Edit Mode (Tab) */}
            <section className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <h3 className="text-xs font-semibold text-white truncate">
                    {t.rootEdit.sectionTitle}
                  </h3>
                  {stats && (
                    <span className="text-[10px] font-mono text-[#9aa1ae] shrink-0">
                      {stats.isCustomRootPoints
                        ? t.rootEdit.customBadge
                        : t.rootEdit.autoBadge}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onToggleRootEditMode}
                  className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                    rootEditMode
                      ? 'bg-[#f58220] text-[#15171b] font-semibold'
                      : 'bg-[#242832] text-[#e6e8ec] hover:bg-[#2f3542]'
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>
                    {rootEditMode ? t.rootEdit.exitBtn : t.rootEdit.enterBtn}
                  </span>
                </button>
              </div>

              <p className="text-[11px] text-[#9aa1ae] leading-relaxed">
                {t.rootEdit.helperText}
              </p>

              {stats && stats.hairRootPoints.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {stats.hairRootPoints.map((_, idx) => {
                    const active = rootEditMode && idx === selectedRootIndex;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          if (!rootEditMode) onToggleRootEditMode();
                          onSelectRootPoint(idx);
                        }}
                        className={`px-2 py-1 rounded text-[11px] font-mono transition-colors border cursor-pointer ${
                          active
                            ? 'bg-[#26221e] border-[#f58220] text-white font-semibold'
                            : 'bg-[#1b1e25] border-white/10 text-[#c5cbd6] hover:border-white/25 hover:text-white'
                        }`}
                      >
                        {t.rootEdit.pointPrefix} #{idx + 1}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={onAddRootPoint}
                  disabled={(stats?.hairRootPoints.length ?? 0) >= 12}
                  title={t.rootEdit.addTitle}
                  className="py-1.5 px-2 rounded bg-[#232730] hover:bg-[#2d323d] disabled:opacity-40 text-xs font-medium text-white flex items-center justify-center gap-1 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#38d39f]" />
                  <span className="truncate">{t.rootEdit.addBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={onDeleteSelectedRootPoint}
                  disabled={
                    !rootEditMode || !stats || stats.hairRootPoints.length === 0
                  }
                  title={t.rootEdit.deleteTitle}
                  className="py-1.5 px-2 rounded bg-[#232730] hover:bg-[#3a2026] disabled:opacity-40 text-xs font-medium text-[#fda4af] hover:text-white flex items-center justify-center gap-1 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="truncate">{t.rootEdit.deleteBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={onResetRootPoints}
                  disabled={!stats?.isCustomRootPoints}
                  title={t.rootEdit.resetAutoTitle}
                  className="py-1.5 px-2 rounded bg-[#232730] hover:bg-[#2d323d] disabled:opacity-40 text-xs font-medium text-[#c5cbd6] hover:text-white flex items-center justify-center gap-1 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="truncate">{t.rootEdit.resetAutoBtn}</span>
                </button>
              </div>
            </section>
          </>
        )}

        {wizardStep === 'shape' && (
          <>
            {/* Top-Level Hair Domain Switcher: Head Hair (groupId = 0) vs Mustache & Facial Hair (groupId = 1..4) */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#111317] rounded-md">
              <button
                type="button"
                onClick={() => setShapeDomainPanel('headHair')}
                className={`py-1.5 px-2 text-xs rounded transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap truncate cursor-pointer ${
                  shapeDomainPanel === 'headHair'
                    ? 'bg-[#f58220] text-[#15171b] font-semibold'
                    : 'text-[#9aa1ae] hover:text-white font-medium'
                }`}
              >
                <span className="truncate">
                  {t.sidebar.step3.domainTabs.headHair}
                </span>
                {stats && (
                  <span
                    className={`font-mono text-[10px] tabular-nums shrink-0 ${
                      shapeDomainPanel === 'headHair'
                        ? 'text-[#15171b]/80'
                        : 'text-[#7c8494]'
                    }`}
                  >
                    {formatNumber(stats.groomStrandCounts.headHair)}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setShapeDomainPanel('facialHair');
                  if (stats) {
                    const currentZoneActive =
                      (facialSubTab === 'mustache' &&
                        stats.resolvedZones.mustache) ||
                      (facialSubTab === 'stubble' &&
                        stats.resolvedZones.stubble) ||
                      (facialSubTab === 'beard' && stats.resolvedZones.beard) ||
                      (facialSubTab === 'eyebrows' &&
                        stats.resolvedZones.eyebrows);
                    if (!currentZoneActive) {
                      if (stats.resolvedZones.mustache)
                        setFacialSubTab('mustache');
                      else if (stats.resolvedZones.stubble)
                        setFacialSubTab('stubble');
                      else if (stats.resolvedZones.beard)
                        setFacialSubTab('beard');
                      else if (stats.resolvedZones.eyebrows)
                        setFacialSubTab('eyebrows');
                    }
                  }
                }}
                className={`py-1.5 px-2 text-xs rounded transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap truncate cursor-pointer ${
                  shapeDomainPanel === 'facialHair'
                    ? 'bg-[#f58220] text-[#15171b] font-semibold'
                    : 'text-[#9aa1ae] hover:text-white font-medium'
                }`}
              >
                <span className="truncate">
                  {t.sidebar.step3.domainTabs.facialHair}
                </span>
                {stats && (
                  <span
                    className={`font-mono text-[10px] tabular-nums shrink-0 ${
                      shapeDomainPanel === 'facialHair'
                        ? 'text-[#15171b]/80'
                        : 'text-[#7c8494]'
                    }`}
                  >
                    {formatNumber(
                      stats.groomStrandCounts.mustache +
                        stats.groomStrandCounts.beard +
                        stats.groomStrandCounts.stubble +
                        stats.groomStrandCounts.eyebrows
                    )}
                  </span>
                )}
              </button>
            </div>

            {shapeDomainPanel === 'headHair' && (
              <>
                {/* Generation Paradigm & Presets (Head Hair Only) */}
                <section className="flex flex-col gap-3">
                  <div className="flex items-center justify-between text-xs">
                    <h3 className="font-semibold text-white">
                      {t.sidebar.step3.algorithmTitle}
                    </h3>
                {stats && config.trace.generationMethod === 'auto' && (
                  <span className="text-[11px] text-[#9aa1ae]">
                    {stats.resolvedGenerationMethod === 'macroLocks'
                      ? t.sidebar.step3.generationMethods.macroLocks
                      : t.sidebar.step3.generationMethods.flowField}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-1 p-1 bg-[#111317] rounded-md">
                {generationMethods.map((m) => {
                  const active =
                    (config.trace.generationMethod ?? 'macroLocks') === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        onUpdateConfig({
                          ...config,
                          trace: { ...config.trace, generationMethod: m.id },
                        })
                      }
                      className={`py-1.5 px-1.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap truncate cursor-pointer ${
                        active
                          ? 'bg-[#f58220] text-[#15171b] font-semibold'
                          : 'text-[#8e96a4] hover:text-[#e6e8ec]'
                      }`}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-1">
                {LIBRARY_STYLE_PRESETS.map((preset) => {
                  const isSelected = activePreset === preset.id;
                  const localizedPreset = t.presets[preset.id];
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onSelectPreset(preset.id)}
                      title={localizedPreset.subtitle}
                      className={`px-2.5 py-2 rounded-md text-left text-xs font-medium transition-colors cursor-pointer border ${
                        isSelected
                          ? 'bg-[#26221e] border-[#f58220] text-white'
                          : 'bg-[#1d2027] border-white/8 text-[#b8c0cc] hover:border-white/20 hover:text-white'
                      }`}
                    >
                      <div className="truncate">{localizedPreset.label}</div>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-4 gap-1 p-1 bg-[#111317] rounded-md">
                {geometryTypes.map((g) => {
                  const active = config.geometry.geometryType === g.id;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() =>
                        onUpdateConfig({
                          ...config,
                          geometry: { ...config.geometry, geometryType: g.id },
                        })
                      }
                      className={`py-1.5 px-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap truncate cursor-pointer ${
                        active
                          ? 'bg-[#2a2f3a] text-white'
                          : 'text-[#8e96a4] hover:text-[#e6e8ec]'
                      }`}
                    >
                      {g.label}
                    </button>
                  );
                })}
              </div>

              <SliderRow
                label={t.sidebar.step3.strandWidth}
                value={config.geometry.strandWidth}
                min={0.004}
                max={0.032}
                step={0.0005}
                format={(v) =>
                  `${(v * 1000).toFixed(1)} ${t.sidebar.step3.mmSuffix}`
                }
                onChange={(strandWidth) =>
                  onUpdateConfig({
                    ...config,
                    geometry: { ...config.geometry, strandWidth },
                  })
                }
              />
            </section>

            {isMacroLocksActive && (
              <>
                <div className="h-px bg-white/10" />
                <section className="flex flex-col gap-3">
                  <h3 className="text-xs font-semibold text-white">
                    {t.sidebar.step3.macroSectionTitle}
                  </h3>

                  <SliderRow
                    label={t.sidebar.step3.lockRoundness}
                    value={config.trace.lockRoundness ?? 0.64}
                    min={0}
                    max={1}
                    step={0.02}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(lockRoundness) =>
                      onUpdateConfig({
                        ...config,
                        trace: { ...config.trace, lockRoundness },
                      })
                    }
                  />

                  <SliderRow
                    label={t.sidebar.step3.lockInternalDisarray}
                    value={config.trace.lockInternalDisarray ?? 0.52}
                    min={0}
                    max={1}
                    step={0.02}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(lockInternalDisarray) =>
                      onUpdateConfig({
                        ...config,
                        trace: { ...config.trace, lockInternalDisarray },
                      })
                    }
                  />

                  <SliderRow
                    label={t.sidebar.step3.lockRootLift}
                    value={config.trace.lockRootLift ?? 0.45}
                    min={0}
                    max={1}
                    step={0.02}
                    format={(v) => `${Math.round(v * 100)}%`}
                    onChange={(lockRootLift) =>
                      onUpdateConfig({
                        ...config,
                        trace: { ...config.trace, lockRootLift },
                      })
                    }
                  />
                </section>
              </>
            )}

            <div className="h-px bg-white/10" />

            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-white">
                  {t.sidebar.step3.densityShapeTitle}
                </h3>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={onToggleRootEditMode}
                    title={t.toolRail.rootEditMode}
                    className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                      rootEditMode
                        ? 'bg-[#f58220] text-[#15171b] font-semibold'
                        : 'bg-[#232730] text-[#c5cbd6] hover:bg-[#2d323d] hover:text-white'
                    }`}
                  >
                    <Crosshair className="w-3 h-3" />
                    <span>
                      {rootEditMode ? t.rootEdit.exitBtn : t.rootEdit.enterBtn}
                    </span>
                  </button>
                  {stats?.isCustomRootPoints && (
                    <button
                      type="button"
                      onClick={onResetRootPoints}
                      title={t.rootEdit.resetAutoTitle}
                      className="p-1 rounded bg-[#232730] text-[#9aa1ae] hover:bg-[#2d323d] hover:text-white transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              <SliderRow
                label={t.sidebar.step3.strandCount}
                value={config.trace.strandCount}
                min={2000}
                max={36000}
                step={250}
                format={(v) => formatNumber(v)}
                onChange={(strandCount) =>
                  onUpdateConfig({
                    ...config,
                    trace: { ...config.trace, strandCount },
                  })
                }
              />

              <SliderRow
                label={
                  isMacroLocksActive
                    ? t.sidebar.step3.strandLengthMacro
                    : t.sidebar.step3.strandLengthFlow
                }
                value={config.trace.strandLength}
                min={0.1}
                max={0.32}
                step={0.005}
                format={(v) =>
                  isMacroLocksActive
                    ? `${Math.round((v / 0.215) * 100)}%`
                    : v.toFixed(3)
                }
                onChange={(strandLength) =>
                  onUpdateConfig({
                    ...config,
                    trace: { ...config.trace, strandLength },
                  })
                }
              />

              <SliderRow
                label={t.sidebar.step3.rootDepth}
                value={config.trace.rootDepth}
                min={0}
                max={1}
                step={0.02}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(rootDepth) =>
                  onUpdateConfig({
                    ...config,
                    trace: { ...config.trace, rootDepth },
                  })
                }
              />

              <SliderRow
                label={t.sidebar.step3.rootShingling}
                value={config.trace.rootShingling ?? 0.82}
                min={0}
                max={1}
                step={0.02}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(rootShingling) =>
                  onUpdateConfig({
                    ...config,
                    trace: { ...config.trace, rootShingling },
                  })
                }
              />

              <SliderRow
                label={t.sidebar.step3.scalpUnderlayerRatio}
                value={config.trace.scalpUnderlayerRatio ?? 0.3}
                min={0}
                max={0.55}
                step={0.02}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(scalpUnderlayerRatio) =>
                  onUpdateConfig({
                    ...config,
                    trace: { ...config.trace, scalpUnderlayerRatio },
                  })
                }
              />

              <SliderRow
                label={t.sidebar.step3.volumeFill}
                value={config.trace.volumeFill}
                min={0}
                max={1}
                step={0.02}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(volumeFill) =>
                  onUpdateConfig({
                    ...config,
                    trace: { ...config.trace, volumeFill },
                  })
                }
              />

              <SliderRow
                label={t.sidebar.step3.underfillRefinement}
                value={config.trace.underfillRefinement ?? 0}
                min={0}
                max={1}
                step={0.05}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(underfillRefinement) =>
                  onUpdateConfig({
                    ...config,
                    trace: { ...config.trace, underfillRefinement },
                  })
                }
              />

              <SliderRow
                label={t.sidebar.step3.silhouetteLock}
                value={config.trace.silhouetteLock}
                min={0}
                max={1}
                step={0.02}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(silhouetteLock) =>
                  onUpdateConfig({
                    ...config,
                    trace: { ...config.trace, silhouetteLock },
                  })
                }
              />

              <SliderRow
                label={t.sidebar.step3.clumping}
                value={config.trace.clumping}
                min={0}
                max={1}
                step={0.02}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(clumping) =>
                  onUpdateConfig({
                    ...config,
                    trace: { ...config.trace, clumping },
                  })
                }
              />

              <SliderRow
                label={t.sidebar.step3.curlAmount}
                value={config.trace.curlAmount}
                min={0}
                max={0.85}
                step={0.02}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(curlAmount) =>
                  onUpdateConfig({
                    ...config,
                    trace: { ...config.trace, curlAmount },
                  })
                }
              />

              <SliderRow
                label={t.sidebar.step3.tipFlyaways}
                value={config.trace.tipFlyaways}
                min={0}
                max={0.75}
                step={0.02}
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(tipFlyaways) =>
                  onUpdateConfig({
                    ...config,
                    trace: { ...config.trace, tipFlyaways },
                  })
                }
              />

              <label
                title={t.sidebar.step3.autoCleanInteriorHint}
                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-md bg-[#1a1d24] border border-white/8 hover:border-white/16 transition-colors cursor-pointer select-none"
              >
                <span className="text-xs text-[#d6dce6]">
                  {t.sidebar.step3.autoCleanInterior}
                </span>
                <input
                  type="checkbox"
                  checked={config.trace.autoCleanInterior ?? true}
                  onChange={(e) =>
                    onUpdateConfig({
                      ...config,
                      trace: {
                        ...config.trace,
                        autoCleanInterior: e.target.checked,
                      },
                    })
                  }
                  className="w-3.5 h-3.5 accent-[#f58220] cursor-pointer"
                />
              </label>
            </section>
              </>
            )}

            {shapeDomainPanel === 'facialHair' && (
              <>
                {/* Modular Facial Hair Sub-Zone Selector (Mustache | Stubble | Beard | Eyebrows) */}
                <section className="flex flex-col gap-3">
                  <div className="grid grid-cols-4 gap-1 p-1 bg-[#111317] rounded-md">
                    {(
                      [
                        {
                          id: 'mustache' as const,
                          label: t.sidebar.step3.facialSubTabs.mustache,
                          activeZone: stats?.resolvedZones.mustache ?? false,
                        },
                        {
                          id: 'stubble' as const,
                          label: t.sidebar.step3.facialSubTabs.stubble,
                          activeZone: stats?.resolvedZones.stubble ?? false,
                        },
                        {
                          id: 'beard' as const,
                          label: t.sidebar.step3.facialSubTabs.beard,
                          activeZone: stats?.resolvedZones.beard ?? false,
                        },
                        {
                          id: 'eyebrows' as const,
                          label: t.sidebar.step3.facialSubTabs.eyebrows,
                          activeZone: stats?.resolvedZones.eyebrows ?? false,
                        },
                      ]
                    ).map((sub) => {
                      const isSelected = facialSubTab === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => setFacialSubTab(sub.id)}
                          className={`py-1.5 px-1 text-[11px] rounded transition-colors whitespace-nowrap truncate cursor-pointer ${
                            isSelected
                              ? 'bg-[#2a2f3a] text-white font-semibold'
                              : sub.activeZone
                                ? 'text-[#c5cbd6] hover:text-white font-medium'
                                : 'text-[#6c7382] hover:text-[#b8c0cc]'
                          }`}
                        >
                          {sub.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Dedicated Sub-Panel 1: Mustache (groom_group_id = 1) */}
                  {facialSubTab === 'mustache' && (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <h3 className="text-xs font-semibold text-white truncate">
                            {t.sidebar.step3.facialPanel.mustacheTitle}
                          </h3>
                          <div className="flex items-center gap-1.5 text-[11px] text-[#8e96a4] tabular-nums">
                            <span>1 · mustache</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {formatNumber(
                                stats?.groomStrandCounts.mustache ?? 0
                              )}{' '}
                              {t.sidebar.step3.facialPanel.curvesUnit}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          title={t.sidebar.step3.facialPanel.resetZoneBtn}
                          onClick={() =>
                            onUpdateConfig({
                              ...config,
                              trace: {
                                ...config.trace,
                                mustacheStrandCount: 3800,
                                mustacheLengthScale: 1.0,
                                mustacheWidthScale: 1.0,
                                mustacheExitAngleDeg: 14.5,
                                mustacheWingSweep: 0.55,
                                mustacheLayerFill: 0.82,
                                mustacheDensityScale: 1.0,
                              },
                            })
                          }
                          className="p-1.5 rounded bg-[#232730] text-[#9aa1ae] hover:bg-[#2d323d] hover:text-white transition-colors cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-[#c5cbd6]">
                          {t.sidebar.step3.facialPanel.zoneActivityLabel}
                        </span>
                        <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#111317] rounded">
                          {zoneToggles.map((zt) => {
                            const cur =
                              config.segmentation.enableMustache ?? 'auto';
                            const isSel = cur === zt.id;
                            return (
                              <button
                                key={zt.id}
                                type="button"
                                onClick={() =>
                                  onUpdateConfig({
                                    ...config,
                                    segmentation: {
                                      ...config.segmentation,
                                      enableMustache: zt.id,
                                    },
                                  })
                                }
                                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                                  isSel
                                    ? 'bg-[#2a2f3a] text-white'
                                    : 'text-[#8e96a4] hover:text-white'
                                }`}
                              >
                                {zt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {stats && !stats.resolvedZones.mustache && (
                        <p className="text-[11px] leading-relaxed text-[#9aa1ae]">
                          {t.sidebar.step3.facialPanel.zoneInactiveNote}
                        </p>
                      )}

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.mustacheCount}
                        value={config.trace.mustacheStrandCount ?? 3800}
                        min={600}
                        max={8000}
                        step={100}
                        format={(v) => formatNumber(v)}
                        onChange={(mustacheStrandCount) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, mustacheStrandCount },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.mustacheLength}
                        value={config.trace.mustacheLengthScale ?? 1.0}
                        min={0.5}
                        max={1.8}
                        step={0.05}
                        format={(v) => `${Math.round(v * 100)}%`}
                        onChange={(mustacheLengthScale) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, mustacheLengthScale },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.mustacheWidth}
                        value={config.trace.mustacheWidthScale ?? 1.0}
                        min={0.45}
                        max={2.0}
                        step={0.05}
                        format={(v) => `${Math.round(v * 100)}%`}
                        onChange={(mustacheWidthScale) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, mustacheWidthScale },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.mustacheExitAngle}
                        value={config.trace.mustacheExitAngleDeg ?? 14.5}
                        min={8}
                        max={28}
                        step={0.5}
                        format={(v) => `${v.toFixed(1)}°`}
                        onChange={(mustacheExitAngleDeg) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, mustacheExitAngleDeg },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.mustacheWingSweep}
                        value={config.trace.mustacheWingSweep ?? 0.55}
                        min={0}
                        max={1}
                        step={0.02}
                        format={(v) => `${Math.round(v * 100)}%`}
                        onChange={(mustacheWingSweep) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, mustacheWingSweep },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.mustacheLayerFill}
                        value={config.trace.mustacheLayerFill ?? 0.82}
                        min={0}
                        max={1}
                        step={0.02}
                        format={(v) => `${Math.round(v * 100)}%`}
                        onChange={(mustacheLayerFill) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, mustacheLayerFill },
                          })
                        }
                      />
                    </div>
                  )}

                  {/* Dedicated Sub-Panel 2: Jaw & Cheek Stubble (groom_group_id = 3) */}
                  {facialSubTab === 'stubble' && (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <h3 className="text-xs font-semibold text-white truncate">
                            {t.sidebar.step3.facialPanel.stubbleTitle}
                          </h3>
                          <div className="flex items-center gap-1.5 text-[11px] text-[#8e96a4] tabular-nums">
                            <span>3 · stubble</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {formatNumber(
                                stats?.groomStrandCounts.stubble ?? 0
                              )}{' '}
                              {t.sidebar.step3.facialPanel.curvesUnit}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          title={t.sidebar.step3.facialPanel.resetZoneBtn}
                          onClick={() =>
                            onUpdateConfig({
                              ...config,
                              trace: {
                                ...config.trace,
                                stubbleStrandCount: 3200,
                                stubbleLengthScale: 1.0,
                                stubbleWidthScale: 1.0,
                              },
                            })
                          }
                          className="p-1.5 rounded bg-[#232730] text-[#9aa1ae] hover:bg-[#2d323d] hover:text-white transition-colors cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-[#c5cbd6]">
                          {t.sidebar.step3.facialPanel.zoneActivityLabel}
                        </span>
                        <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#111317] rounded">
                          {zoneToggles.map((zt) => {
                            const cur =
                              config.segmentation.enableStubble ?? 'auto';
                            const isSel = cur === zt.id;
                            return (
                              <button
                                key={zt.id}
                                type="button"
                                onClick={() =>
                                  onUpdateConfig({
                                    ...config,
                                    segmentation: {
                                      ...config.segmentation,
                                      enableStubble: zt.id,
                                    },
                                  })
                                }
                                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                                  isSel
                                    ? 'bg-[#2a2f3a] text-white'
                                    : 'text-[#8e96a4] hover:text-white'
                                }`}
                              >
                                {zt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {stats && !stats.resolvedZones.stubble && (
                        <p className="text-[11px] leading-relaxed text-[#9aa1ae]">
                          {t.sidebar.step3.facialPanel.zoneInactiveNote}
                        </p>
                      )}

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.stubbleCount}
                        value={config.trace.stubbleStrandCount ?? 3200}
                        min={600}
                        max={8000}
                        step={100}
                        format={(v) => formatNumber(v)}
                        onChange={(stubbleStrandCount) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, stubbleStrandCount },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.stubbleLength}
                        value={config.trace.stubbleLengthScale ?? 1.0}
                        min={0.35}
                        max={2.2}
                        step={0.05}
                        format={(v) =>
                          `${(v * 4.5).toFixed(1)} ${t.sidebar.step3.mmSuffix}`
                        }
                        onChange={(stubbleLengthScale) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, stubbleLengthScale },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.stubbleWidth}
                        value={config.trace.stubbleWidthScale ?? 1.0}
                        min={0.45}
                        max={2.0}
                        step={0.05}
                        format={(v) => `${Math.round(v * 100)}%`}
                        onChange={(stubbleWidthScale) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, stubbleWidthScale },
                          })
                        }
                      />
                    </div>
                  )}

                  {/* Dedicated Sub-Panel 3: Sculpted Beard (groom_group_id = 2) */}
                  {facialSubTab === 'beard' && (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <h3 className="text-xs font-semibold text-white truncate">
                            {t.sidebar.step3.facialPanel.beardTitle}
                          </h3>
                          <div className="flex items-center gap-1.5 text-[11px] text-[#8e96a4] tabular-nums">
                            <span>2 · beard</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {formatNumber(
                                stats?.groomStrandCounts.beard ?? 0
                              )}{' '}
                              {t.sidebar.step3.facialPanel.curvesUnit}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          title={t.sidebar.step3.facialPanel.resetZoneBtn}
                          onClick={() =>
                            onUpdateConfig({
                              ...config,
                              trace: {
                                ...config.trace,
                                beardStrandCount: 2600,
                                beardLengthScale: 1.0,
                                beardWidthScale: 1.0,
                                beardWaveAmount: 0.22,
                                beardSilhouetteLock: 0.8,
                              },
                            })
                          }
                          className="p-1.5 rounded bg-[#232730] text-[#9aa1ae] hover:bg-[#2d323d] hover:text-white transition-colors cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-[#c5cbd6]">
                          {t.sidebar.step3.facialPanel.zoneActivityLabel}
                        </span>
                        <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#111317] rounded">
                          {zoneToggles.map((zt) => {
                            const cur =
                              config.segmentation.enableBeard ?? 'auto';
                            const isSel = cur === zt.id;
                            return (
                              <button
                                key={zt.id}
                                type="button"
                                onClick={() =>
                                  onUpdateConfig({
                                    ...config,
                                    segmentation: {
                                      ...config.segmentation,
                                      enableBeard: zt.id,
                                    },
                                  })
                                }
                                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                                  isSel
                                    ? 'bg-[#2a2f3a] text-white'
                                    : 'text-[#8e96a4] hover:text-white'
                                }`}
                              >
                                {zt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {stats && !stats.resolvedZones.beard && (
                        <p className="text-[11px] leading-relaxed text-[#9aa1ae]">
                          {t.sidebar.step3.facialPanel.zoneInactiveNote}
                        </p>
                      )}

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.beardCount}
                        value={config.trace.beardStrandCount ?? 2600}
                        min={500}
                        max={7000}
                        step={100}
                        format={(v) => formatNumber(v)}
                        onChange={(beardStrandCount) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, beardStrandCount },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.beardLength}
                        value={config.trace.beardLengthScale ?? 1.0}
                        min={0.5}
                        max={1.8}
                        step={0.05}
                        format={(v) => `${Math.round(v * 100)}%`}
                        onChange={(beardLengthScale) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, beardLengthScale },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.beardWidth}
                        value={config.trace.beardWidthScale ?? 1.0}
                        min={0.45}
                        max={2.0}
                        step={0.05}
                        format={(v) => `${Math.round(v * 100)}%`}
                        onChange={(beardWidthScale) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, beardWidthScale },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.beardWave}
                        value={config.trace.beardWaveAmount ?? 0.22}
                        min={0}
                        max={0.85}
                        step={0.02}
                        format={(v) => `${Math.round(v * 100)}%`}
                        onChange={(beardWaveAmount) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, beardWaveAmount },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.beardSilhouette}
                        value={config.trace.beardSilhouetteLock ?? 0.8}
                        min={0}
                        max={1}
                        step={0.02}
                        format={(v) => `${Math.round(v * 100)}%`}
                        onChange={(beardSilhouetteLock) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, beardSilhouetteLock },
                          })
                        }
                      />
                    </div>
                  )}

                  {/* Dedicated Sub-Panel 4: Supra-Orbital Eyebrows (groom_group_id = 4) */}
                  {facialSubTab === 'eyebrows' && (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <h3 className="text-xs font-semibold text-white truncate">
                            {t.sidebar.step3.facialPanel.eyebrowsTitle}
                          </h3>
                          <div className="flex items-center gap-1.5 text-[11px] text-[#8e96a4] tabular-nums">
                            <span>4 · eyebrows</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {formatNumber(
                                stats?.groomStrandCounts.eyebrows ?? 0
                              )}{' '}
                              {t.sidebar.step3.facialPanel.curvesUnit}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          title={t.sidebar.step3.facialPanel.resetZoneBtn}
                          onClick={() =>
                            onUpdateConfig({
                              ...config,
                              trace: {
                                ...config.trace,
                                eyebrowStrandCount: 950,
                                eyebrowLengthScale: 1.0,
                                eyebrowWidthScale: 1.0,
                              },
                            })
                          }
                          className="p-1.5 rounded bg-[#232730] text-[#9aa1ae] hover:bg-[#2d323d] hover:text-white transition-colors cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-[#c5cbd6]">
                          {t.sidebar.step3.facialPanel.zoneActivityLabel}
                        </span>
                        <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#111317] rounded">
                          {zoneToggles.map((zt) => {
                            const cur =
                              config.segmentation.enableEyebrows ?? 'auto';
                            const isSel = cur === zt.id;
                            return (
                              <button
                                key={zt.id}
                                type="button"
                                onClick={() =>
                                  onUpdateConfig({
                                    ...config,
                                    segmentation: {
                                      ...config.segmentation,
                                      enableEyebrows: zt.id,
                                    },
                                  })
                                }
                                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                                  isSel
                                    ? 'bg-[#2a2f3a] text-white'
                                    : 'text-[#8e96a4] hover:text-white'
                                }`}
                              >
                                {zt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {stats && !stats.resolvedZones.eyebrows && (
                        <p className="text-[11px] leading-relaxed text-[#9aa1ae]">
                          {t.sidebar.step3.facialPanel.zoneInactiveNote}
                        </p>
                      )}

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.eyebrowCount}
                        value={config.trace.eyebrowStrandCount ?? 950}
                        min={250}
                        max={2600}
                        step={50}
                        format={(v) => formatNumber(v)}
                        onChange={(eyebrowStrandCount) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, eyebrowStrandCount },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.eyebrowLength}
                        value={config.trace.eyebrowLengthScale ?? 1.0}
                        min={0.4}
                        max={2.0}
                        step={0.05}
                        format={(v) =>
                          `${(v * 8.5).toFixed(1)} ${t.sidebar.step3.mmSuffix}`
                        }
                        onChange={(eyebrowLengthScale) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, eyebrowLengthScale },
                          })
                        }
                      />

                      <SliderRow
                        label={t.sidebar.step3.facialPanel.eyebrowWidth}
                        value={config.trace.eyebrowWidthScale ?? 1.0}
                        min={0.45}
                        max={2.0}
                        step={0.05}
                        format={(v) => `${Math.round(v * 100)}%`}
                        onChange={(eyebrowWidthScale) =>
                          onUpdateConfig({
                            ...config,
                            trace: { ...config.trace, eyebrowWidthScale },
                          })
                        }
                      />
                    </div>
                  )}
                </section>

                <div className="h-px bg-white/10" />

                {/* Shared Facial Bristle Geometry (Independent of Scalp Hair Width & Presets) */}
                <section className="flex flex-col gap-3">
                  <h3 className="text-xs font-semibold text-white">
                    {t.sidebar.step3.facialPanel.facialBaseWidthTitle}
                  </h3>

                  <SliderRow
                    label={t.sidebar.step3.facialPanel.facialStrandWidth}
                    value={config.geometry.facialStrandWidth ?? 0.0042}
                    min={0.001}
                    max={0.014}
                    step={0.0002}
                    format={(v) =>
                      `${(v * 1000).toFixed(1)} ${t.sidebar.step3.mmSuffix}`
                    }
                    onChange={(facialStrandWidth) =>
                      onUpdateConfig({
                        ...config,
                        geometry: { ...config.geometry, facialStrandWidth },
                      })
                    }
                  />
                </section>
              </>
            )}
          </>
        )}

        {wizardStep === 'simulation' && (
          <>
            {/* Real-Time Chaos / Niagara Groom Physics */}
            <section className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-white">
                  {t.sidebar.step4.physicsTitle}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onUpdatePhysics({ enabled: !physics.enabled })
                  }
                  className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                    physics.enabled
                      ? 'bg-[#f58220] text-[#15171b]'
                      : 'bg-[#242832] text-white hover:bg-[#2f3542]'
                  }`}
                >
                  {physics.enabled ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      {t.sidebar.step4.simActive}
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      {t.sidebar.step4.simStart}
                    </>
                  )}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (!physics.enabled) {
                      onUpdatePhysics({ enabled: true });
                    }
                    onTriggerPhysicsImpulse();
                  }}
                  className="py-1.5 px-2.5 rounded bg-[#232730] hover:bg-[#2d323d] text-xs font-medium text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5 text-[#f58220]" />
                  {t.sidebar.step4.headImpulse}
                </button>

                <button
                  type="button"
                  onClick={onResetPhysics}
                  className="py-1.5 px-2.5 rounded bg-[#232730] hover:bg-[#2d323d] text-xs font-medium text-[#c5cbd6] hover:text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {t.sidebar.step4.resetRest}
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] text-[#9aa1ae]">
                  {t.sidebar.step4.headMotionLabel}
                </span>
                <div className="grid grid-cols-2 gap-1">
                  {headMotions.map((m) => {
                    const active = physics.headMotion === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          onUpdatePhysics({
                            enabled: true,
                            headMotion: m.id,
                          })
                        }
                        className={`py-1.5 px-2 text-[11px] font-medium rounded transition-colors whitespace-nowrap truncate cursor-pointer ${
                          active
                            ? 'bg-[#2a2f3a] text-white border border-[#f58220]/60'
                            : 'bg-[#13151a] text-[#8e96a4] border border-white/6 hover:text-white'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
                {physics.headMotion === 'manualDrag' && (
                  <span className="text-[11px] text-[#f58220]">
                    {t.sidebar.step4.manualDragHint}
                  </span>
                )}
              </div>

              <SliderRow
                label={t.sidebar.step4.motionIntensity}
                value={physics.motionIntensity}
                min={0.2}
                max={1.8}
                step={0.05}
                live
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(motionIntensity) =>
                  onUpdatePhysics({ motionIntensity })
                }
              />

              <SliderRow
                label={t.sidebar.step4.bendStiffness}
                value={physics.bendStiffness}
                min={0.08}
                max={0.95}
                step={0.02}
                live
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(bendStiffness) => onUpdatePhysics({ bendStiffness })}
              />

              <SliderRow
                label={t.sidebar.step4.rootCanalStiffness}
                value={physics.rootCanalStiffness ?? 0.74}
                min={0}
                max={1}
                step={0.02}
                live
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(rootCanalStiffness) =>
                  onUpdatePhysics({ rootCanalStiffness })
                }
              />

              <SliderRow
                label={t.sidebar.step4.gravity}
                value={physics.gravity}
                min={0}
                max={2}
                step={0.05}
                live
                format={(v) => `${v.toFixed(2)} G`}
                onChange={(gravity) => onUpdatePhysics({ gravity })}
              />

              <SliderRow
                label={t.sidebar.step4.damping}
                value={physics.damping}
                min={0.03}
                max={0.45}
                step={0.01}
                live
                format={(v) => `${Math.round(v * 100)}%`}
                onChange={(damping) => onUpdatePhysics({ damping })}
              />

              <SliderRow
                label={t.sidebar.step4.windStrength}
                value={physics.windStrength}
                min={0}
                max={1.4}
                step={0.03}
                live
                format={(v) =>
                  v <= 0.01
                    ? t.sidebar.step4.windCalm
                    : `${(v * 8).toFixed(1)} ${t.sidebar.step4.windSpeedSuffix}`
                }
                onChange={(windStrength) => onUpdatePhysics({ windStrength })}
              />

              {physics.windStrength > 0.01 && (
                <SliderRow
                  label={t.sidebar.step4.windDirection}
                  value={physics.windAngleDeg}
                  min={-180}
                  max={180}
                  step={5}
                  live
                  format={(v) => `${Math.round(v)}°`}
                  onChange={(windAngleDeg) => onUpdatePhysics({ windAngleDeg })}
                />
              )}

              <div className="flex flex-col gap-1.5 pt-1 text-xs text-[#c5cbd6]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={physics.showColliders}
                    onChange={(e) =>
                      onUpdatePhysics({ showColliders: e.target.checked })
                    }
                    className="accent-[#f58220]"
                  />
                  <Shield className="w-3.5 h-3.5 text-[#38d39f]" />
                  <span>{t.sidebar.step4.showColliders}</span>
                </label>

                <div className="flex items-center flex-wrap gap-3 pt-1 text-[11px] text-[#9aa1ae]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={physics.simulateHeadHair}
                      onChange={(e) =>
                        onUpdatePhysics({ simulateHeadHair: e.target.checked })
                      }
                      className="accent-[#f58220]"
                    />
                    <span>{t.sidebar.step4.simZones.headHair}</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={physics.simulateBeard}
                      onChange={(e) =>
                        onUpdatePhysics({ simulateBeard: e.target.checked })
                      }
                      className="accent-[#f58220]"
                    />
                    <span>{t.sidebar.step4.simZones.beard}</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={physics.simulateMustache}
                      onChange={(e) =>
                        onUpdatePhysics({ simulateMustache: e.target.checked })
                      }
                      className="accent-[#f58220]"
                    />
                    <span>{t.sidebar.step4.simZones.mustache}</span>
                  </label>
                </div>
              </div>
            </section>

            <div className="h-px bg-white/10" />

            {/* Blender 4.x & Unreal Engine 5 / MetaHuman Groom Export Hub */}
            <section className="flex flex-col gap-3">
              <h3 className="text-xs font-semibold text-white">
                {t.sidebar.step4.exportTitle}
              </h3>

              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] text-[#9aa1ae]">
                  {t.sidebar.step4.exportCoordLabel}
                </span>
                <div className="grid grid-cols-1 gap-1 p-1 bg-[#111317] rounded-md">
                  {exportSpaces.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => onChangeExportSpace(sp.id)}
                      className={`py-1.5 px-2.5 text-left text-[11px] font-medium rounded transition-colors cursor-pointer ${
                        exportSpace === sp.id
                          ? 'bg-[#2a2f3a] text-white'
                          : 'text-[#8e96a4] hover:text-white'
                      }`}
                    >
                      {sp.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Independent Export Group Filter (does not alter Step 2/3 silhouette) */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#9aa1ae]">
                    {t.sidebar.step4.exportFilterLabel}
                  </span>
                  <span className="text-[10px] font-mono text-[#c5cbd6]">
                    {stats
                      ? `${formatNumber(matchingExportCurves)} ${t.sidebar.step4.exportCurvesCountSuffix}`
                      : '—'}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1 p-1 bg-[#111317] rounded-md">
                  {(
                    [
                      {
                        id: 'allHair',
                        label: t.sidebar.step4.exportPresets.allHair,
                      },
                      {
                        id: 'scalpOnly',
                        label: t.sidebar.step4.exportPresets.scalpOnly,
                      },
                      {
                        id: 'facialOnly',
                        label: t.sidebar.step4.exportPresets.facialOnly,
                      },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        onChangeExportFilter(createGroomExportFilter(preset.id))
                      }
                      className={`py-1 px-2 text-center text-[11px] font-medium rounded transition-colors cursor-pointer ${
                        exportFilter.preset === preset.id
                          ? 'bg-[#f58220] text-[#15171b] font-semibold'
                          : 'text-[#8e96a4] hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5 px-2.5 py-2 bg-[#111317] rounded-md text-[11px] text-[#c5cbd6]">
                  {(
                    [
                      {
                        field: 'headHair',
                        label: t.sidebar.step4.exportGroups.headHair,
                        swatchClass: 'bg-[#f58524]',
                        count: stats?.groomStrandCounts.headHair ?? 0,
                        checked: exportFilter.headHair,
                      },
                      {
                        field: 'mustache',
                        label: t.sidebar.step4.exportGroups.mustache,
                        swatchClass: 'bg-[#f24570]',
                        count: stats?.groomStrandCounts.mustache ?? 0,
                        checked:
                          exportFilter.preset === 'scalpOnly'
                            ? false
                            : exportFilter.mustache,
                      },
                      {
                        field: 'beard',
                        label: t.sidebar.step4.exportGroups.beard,
                        swatchClass: 'bg-[#38d18f]',
                        count: stats?.groomStrandCounts.beard ?? 0,
                        checked:
                          exportFilter.preset === 'scalpOnly'
                            ? false
                            : exportFilter.beard,
                      },
                      {
                        field: 'stubble',
                        label: t.sidebar.step4.exportGroups.stubble,
                        swatchClass: 'bg-[#38bff5]',
                        count: stats?.groomStrandCounts.stubble ?? 0,
                        checked:
                          exportFilter.preset === 'scalpOnly'
                            ? false
                            : exportFilter.stubble,
                      },
                      {
                        field: 'eyebrows',
                        label: t.sidebar.step4.exportGroups.eyebrows,
                        swatchClass: 'bg-[#b87af9]',
                        count: stats?.groomStrandCounts.eyebrows ?? 0,
                        checked:
                          exportFilter.preset === 'scalpOnly'
                            ? false
                            : exportFilter.eyebrows,
                      },
                    ] as const
                  ).map((item) => (
                    <label
                      key={item.field}
                      className="flex items-center justify-between gap-1 cursor-pointer select-none"
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={item.checked}
                          onChange={(e) =>
                            handleToggleExportGroup(
                              item.field,
                              e.target.checked
                            )
                          }
                          className="accent-[#f58220]"
                        />
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${item.swatchClass}`}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {stats && (
                        <span className="text-[10px] font-mono text-[#7c8494]">
                          {formatNumber(item.count)}
                        </span>
                      )}
                    </label>
                  ))}

                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={
                        exportFilter.preset === 'scalpOnly'
                          ? false
                          : exportFilter.includeMannequin
                      }
                      onChange={(e) =>
                        handleToggleExportGroup(
                          'includeMannequin',
                          e.target.checked
                        )
                      }
                      className="accent-[#f58220]"
                    />
                    <span className="truncate">
                      {t.sidebar.step4.exportGroups.mannequinGlb}
                    </span>
                  </label>
                </div>

                {stats && matchingExportCurves === 0 && (
                  <span className="text-[10px] text-[#f58220]">
                    {t.sidebar.step4.exportFilterEmptyHint}
                  </span>
                )}
              </div>

              {/* Separate Lightweight MetaHuman Target Head (.GLB) Loader */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] text-[#9aa1ae]">
                  {t.sidebar.step4.targetHeadLabel}
                </span>

                <input
                  ref={targetHeadFileInputRef}
                  type="file"
                  accept=".glb,.gltf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      onUploadTargetHeadFile(file);
                    }
                    e.target.value = '';
                  }}
                />

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => targetHeadFileInputRef.current?.click()}
                    className="flex-1 py-1.5 px-2.5 rounded bg-[#232730] hover:bg-[#2d323d] disabled:opacity-40 text-[11px] font-medium text-white flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {targetHeadSummary
                        ? t.sidebar.step4.targetHeadReplaceBtn
                        : t.sidebar.step4.targetHeadUploadBtn}
                    </span>
                  </button>

                  {targetHeadSummary && (
                    <button
                      type="button"
                      onClick={onClearTargetHead}
                      className="py-1.5 px-2.5 rounded bg-[#1d2027] hover:bg-[#2a2f3a] text-[11px] font-medium text-[#c5cbd6] hover:text-white flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <X className="w-3 h-3 shrink-0" />
                      {t.sidebar.step4.targetHeadClearBtn}
                    </button>
                  )}
                </div>

                {targetHeadSummary && (
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-mono tabular-nums text-[#9aa1ae]">
                    <span className="text-[#e6e8ec] truncate max-w-[140px]">
                      {targetHeadSummary.name}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{targetHeadSummary.detectedUnit}</span>
                    {physicalExportMetrics?.hasTargetHeadFit && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {formatNumber(
                            physicalExportMetrics.fittedTargetRoots
                          )}
                          /
                          {formatNumber(
                            physicalExportMetrics.totalTargetScalpRoots
                          )}{' '}
                          {t.sidebar.step4.targetHeadFittedSuffix}
                        </span>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Physical Export Preview & True Exported Fiber Metrics */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] text-[#9aa1ae]">
                  {t.sidebar.step4.physicalPreviewLabel}
                </span>

                <div className="flex items-center gap-1 p-1 bg-[#111317] rounded-md">
                  <button
                    type="button"
                    disabled={!canExportCurves}
                    onClick={() =>
                      onToggleExportPreview(!exportPreviewEnabled)
                    }
                    className={`flex-1 py-1 px-2 text-center text-[11px] font-medium rounded flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                      exportPreviewEnabled
                        ? 'bg-[#f58220] text-[#15171b] font-semibold'
                        : 'text-[#8e96a4] hover:text-white'
                    }`}
                  >
                    <Eye className="w-3 h-3 shrink-0" />
                    <span>{t.sidebar.step4.physicalPreviewToggle}</span>
                  </button>

                  <button
                    type="button"
                    disabled={!canExportCurves || !exportPreviewEnabled}
                    onClick={() =>
                      onToggleExportPreviewGuides(!exportPreviewShowGuides)
                    }
                    className={`py-1 px-2 text-center text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                      exportPreviewEnabled && exportPreviewShowGuides
                        ? 'bg-[#2a2f3a] text-white'
                        : 'text-[#8e96a4] hover:text-white'
                    }`}
                  >
                    {t.sidebar.step4.physicalPreviewGuidesToggle}
                  </button>

                  {targetHeadSummary && (
                    <button
                      type="button"
                      disabled={!canExportCurves || !exportPreviewEnabled}
                      onClick={() =>
                        onToggleExportPreviewTargetHead(
                          !exportPreviewShowTargetHead
                        )
                      }
                      className={`py-1 px-2 text-center text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                        exportPreviewEnabled && exportPreviewShowTargetHead
                          ? 'bg-[#2a2f3a] text-white'
                          : 'text-[#8e96a4] hover:text-white'
                      }`}
                    >
                      {t.sidebar.step4.targetHeadShowMeshLabel}
                    </button>
                  )}
                </div>

                {physicalExportMetrics &&
                  physicalExportMetrics.visibleRenderCount > 0 && (
                    <div className="flex flex-col gap-0.5 text-[11px] font-mono tabular-nums text-[#9aa1ae]">
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span>
                          {t.sidebar.step4.physicalVisibleLabel}:{' '}
                          <span className="text-[#e6e8ec]">
                            {formatNumber(
                              physicalExportMetrics.visibleRenderCount
                            )}
                          </span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {formatNumber(physicalExportMetrics.longStrandCount)}{' '}
                          {t.sidebar.step4.physicalLongSuffix}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {formatNumber(
                            physicalExportMetrics.shortCoverageCount
                          )}{' '}
                          {t.sidebar.step4.physicalShortSuffix}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {formatNumber(
                            physicalExportMetrics.separateGuideCount
                          )}{' '}
                          {t.sidebar.step4.exportGuidesCountSuffix}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span>
                          {t.sidebar.step4.physicalRootDiameterLabel}:{' '}
                          <span className="text-[#e6e8ec]">
                            {physicalExportMetrics.minRootDiameterMm.toFixed(2)}
                            –
                            {physicalExportMetrics.maxRootDiameterMm.toFixed(2)}{' '}
                            {t.sidebar.step3.mmSuffix}
                          </span>
                        </span>
                      </div>
                    </div>
                  )}
              </div>

              <button
                type="button"
                disabled={!canExportCurves}
                onClick={onExportAlembic}
                title={t.sidebar.step4.exportAbcTitle}
                className="py-2.5 px-3 rounded-lg bg-[#f58220] hover:bg-[#ff9438] disabled:opacity-40 text-xs font-semibold text-[#15171b] flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" />
                {t.sidebar.step4.exportAbcBtn}
              </button>

              <button
                type="button"
                disabled={!canExportCurves}
                onClick={onExportMetaHumanBundle}
                className="py-2 px-3 rounded-lg bg-[#26221e] border border-[#f58220]/50 hover:border-[#f58220] disabled:opacity-40 text-xs font-semibold text-white flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5 text-[#f58220]" />
                {t.sidebar.step4.exportBundleBtn}
              </button>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={!canExportCurves}
                  onClick={onExportBlenderOBJ}
                  title={t.sidebar.step4.exportObjTitle}
                  className="py-2 px-2.5 rounded bg-[#232730] hover:bg-[#2d323d] disabled:opacity-40 text-xs font-medium text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {t.sidebar.step4.exportObjBtn}
                </button>

                <button
                  type="button"
                  disabled={!canExportGlb}
                  onClick={onExportGLB}
                  title={t.sidebar.step4.exportGlbTitle}
                  className="py-2 px-2.5 rounded bg-[#232730] hover:bg-[#2d323d] disabled:opacity-40 text-xs font-medium text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {t.sidebar.step4.exportGlbBtn}
                </button>
              </div>

              <button
                type="button"
                disabled={!canExportCurves}
                onClick={onExportCurvesJSON}
                className="py-1.5 px-2.5 rounded bg-[#1d2027] hover:bg-[#262a33] disabled:opacity-40 text-xs font-medium text-[#c5cbd6] hover:text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <FileJson className="w-3.5 h-3.5" />
                {t.sidebar.step4.exportJsonBtn}
              </button>
            </section>
          </>
        )}
      </div>

      {/* Wizard Step Navigation Footer */}
      <div className="p-3.5 border-t border-white/10 bg-[#15171b] flex items-center justify-between gap-2">
        {prevStep ? (
          <button
            type="button"
            onClick={() => onSelectStep(prevStep)}
            className="px-3 py-1.5 rounded-md bg-[#232730] hover:bg-[#2d323d] text-xs font-medium text-[#e6e8ec] flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t.sidebar.footer.back}
          </button>
        ) : (
          <div />
        )}

        {nextStep ? (
          <button
            type="button"
            disabled={!stats}
            onClick={() => onSelectStep(nextStep)}
            className="px-3.5 py-1.5 rounded-md bg-[#f58220] hover:bg-[#ff9438] disabled:opacity-40 disabled:pointer-events-none text-xs font-semibold text-[#15171b] flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            {t.sidebar.footer.next}
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            disabled={!canExportCurves}
            onClick={onExportMetaHumanBundle}
            className="px-3.5 py-1.5 rounded-md bg-[#f58220] hover:bg-[#ff9438] disabled:opacity-40 text-xs font-semibold text-[#15171b] flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            {t.sidebar.footer.exportMetaHuman}
          </button>
        )}
      </div>
    </aside>
  );
}
