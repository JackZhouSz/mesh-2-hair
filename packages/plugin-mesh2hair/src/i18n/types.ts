export type Locale = 'en' | 'ru';

export type CameraViewKey =
  | 'perspective'
  | 'ortho'
  | 'front'
  | 'back'
  | 'right'
  | 'left'
  | 'top'
  | 'bottom';

export interface TranslationCatalog {
  topBar: {
    result: string;
    macroLocks: string;
    growthZone: string;
    splitCompare: string;
    original: string;
    uploadGlb: string;
    languageTooltip: string;
    undoTitle: string;
    redoTitle: string;
  };
  viewportPreview: {
    semanticMap: string;
    macroLocks: string;
    growthRoots: string;
    hideMannequin: string;
    showFaceContour: string;
  };
  toolRail: {
    orbit: string;
    translate: string;
    rotate: string;
    scale: string;
    brush: string;
    sculptShelf: string;
    rootEditMode: string;
    resetTransform: string;
    renderMenu: string;
    semanticZones: string;
    macroLocks: string;
    growthZone: string;
    flowGuides: string;
    baseReference: string;
    splitCompare: string;
    grid: string;
    hideSidebar: string;
    showSidebar: string;
    renderDrawerTitle: string;
    closeRenderMenu: string;
    uvColorInheritance: string;
    uvAlongStrand: string;
    uvRootOnly: string;
    normalTransfer: string;
    anisotropyStrength: string;
    rimTransmission: string;
    rootAO: string;
    fiberMicroDetail: string;
    colorSaturation: string;
    sunAzimuth: string;
    sunElevation: string;
  };
  axisGizmo: {
    sphereTitle: string;
    toOrthoTitle: string;
    toPerspTitle: string;
    frameSelectedTitle: string;
    homeTitle: string;
  };
  cameraViews: Record<CameraViewKey, string>;
  app: {
    splitRawGlb: string;
    splitCleanHair: string;
    brushActiveHint: string;
    rootEditHint: string;
    sculptCutHint: string;
    sculptBrushHint: string;
    radiusShortcut: string;
    altInvertShortcut: string;
    mmbOrbit: string;
    rmbPan: string;
    ctrlZUndo: string;
    lmbMmbOrbit: string;
    rmbShiftPan: string;
    renderLightShortcut: string;
    loadingPipeline: string;
    closeError: string;
    dropGlbPrompt: string;
    errorLoadGlb: string;
    errorParseGlb: string;
    errorExportGlb: string;
    errorExportCurvesJson: string;
    errorExportBlenderObj: string;
    errorExportMetaHuman: string;
    errorExportAlembic: string;
    errorLoadTargetGlb: string;
  };
  sidebar: {
    analyzingModel: string;
    noModelLoaded: string;
    curvesUnit: string;
    guidesUnit: string;
    msUnit: string;
    steps: {
      model: { num: string; label: string };
      semantics: { num: string; label: string };
      shape: { num: string; label: string };
      simulation: { num: string; label: string };
    };
    step1: {
      title: string;
      description: string;
      openPipelineGuide: string;
      femaleTitle: string;
      femaleSubtitle: string;
      maleTitle: string;
      maleSubtitle: string;
      uploadOwn: string;
      chromaTitle: string;
      chromaFound: string;
      chromaMissing: string;
      chromaPreviewKeyed: string;
      chromaPreviewRaw: string;
      chromaThresholdLabel: string;
      chromaDespillLabel: string;
      chromaOff: string;
    };
    step2: {
      archetypeTitle: string;
      autoPrefix: string;
      femaleHead: string;
      maleHead: string;
      archetypeOptions: {
        auto: string;
        female: string;
        male: string;
      };
      semanticVolumesTitle: string;
      zoneLabels: {
        headHair: string;
        mustache: string;
        beard: string;
        stubble: string;
        eyebrows: string;
      };
      strandsSuffix: string;
      autoFound: string;
      autoNone: string;
      zoneToggles: {
        auto: string;
        on: string;
        off: string;
      };
      hairstyleProfile: string;
      hairstyleOptions: {
        auto: string;
        longFemale: string;
        shortMedium: string;
      };
      templeUnderlayerFill: string;
      brushTitle: string;
      brushActive: string;
      brushEnable: string;
      brushTargets: {
        headHair: string;
        mustache: string;
        beard: string;
        stubble: string;
        eyebrows: string;
        skinErase: string;
      };
      brushRadius: string;
      unitsSuffix: string;
      mirrorX: string;
      polygonsCount: string;
      undoStroke: string;
      redoStroke: string;
      clearOverrides: string;
    };
    step3: {
      algorithmTitle: string;
      generationMethods: {
        macroLocks: string;
        flowField: string;
        auto: string;
      };
      geometryTypes: {
        vLocks: string;
        ribbons: string;
        strands: string;
        tubes: string;
      };
      strandWidth: string;
      mmSuffix: string;
      macroSectionTitle: string;
      lockRoundness: string;
      lockInternalDisarray: string;
      lockRootLift: string;
      densityShapeTitle: string;
      strandCount: string;
      strandLengthMacro: string;
      strandLengthFlow: string;
      rootDepth: string;
      rootShingling: string;
      scalpUnderlayerRatio: string;
      volumeFill: string;
      underfillRefinement: string;
      autoCleanInterior: string;
      autoCleanInteriorHint: string;
      silhouetteLock: string;
      clumping: string;
      curlAmount: string;
      tipFlyaways: string;
      domainTabs: {
        headHair: string;
        facialHair: string;
      };
      facialSubTabs: {
        mustache: string;
        stubble: string;
        beard: string;
        eyebrows: string;
      };
      facialPanel: {
        zoneActivityLabel: string;
        curvesUnit: string;
        zoneInactiveNote: string;
        facialBaseWidthTitle: string;
        facialStrandWidth: string;
        resetZoneBtn: string;
        mustacheTitle: string;
        mustacheCount: string;
        mustacheLength: string;
        mustacheWidth: string;
        mustacheExitAngle: string;
        mustacheWingSweep: string;
        mustacheLayerFill: string;
        stubbleTitle: string;
        stubbleCount: string;
        stubbleLength: string;
        stubbleWidth: string;
        beardTitle: string;
        beardCount: string;
        beardLength: string;
        beardWidth: string;
        beardWave: string;
        beardSilhouette: string;
        eyebrowsTitle: string;
        eyebrowCount: string;
        eyebrowLength: string;
        eyebrowWidth: string;
      };
      mustacheLength: string;
      mustacheDensity: string;
      stubbleLength: string;
      eyebrowLength: string;
    };
    step4: {
      physicsTitle: string;
      simActive: string;
      simStart: string;
      headImpulse: string;
      resetRest: string;
      headMotionLabel: string;
      headMotions: {
        nodYesNo: string;
        whipTurn: string;
        walkCycle: string;
        idle: string;
        manualDrag: string;
      };
      manualDragHint: string;
      motionIntensity: string;
      bendStiffness: string;
      rootCanalStiffness: string;
      gravity: string;
      damping: string;
      windStrength: string;
      windCalm: string;
      windSpeedSuffix: string;
      windDirection: string;
      showColliders: string;
      simZones: {
        headHair: string;
        beard: string;
        mustache: string;
      };
      exportTitle: string;
      exportCoordLabel: string;
      exportSpaces: {
        blenderZUpMeters: string;
        ue5MetaHumanCentimeters: string;
        threeYUpNormalized: string;
      };
      exportFilterLabel: string;
      exportCurvesCountSuffix: string;
      exportPresets: {
        allHair: string;
        scalpOnly: string;
        facialOnly: string;
        custom: string;
      };
      exportGroups: {
        headHair: string;
        mustache: string;
        beard: string;
        stubble: string;
        eyebrows: string;
        mannequinGlb: string;
      };
      exportFilterEmptyHint: string;
      targetHeadLabel: string;
      targetHeadUploadBtn: string;
      targetHeadReplaceBtn: string;
      targetHeadClearBtn: string;
      targetHeadShowMeshLabel: string;
      targetHeadFittedSuffix: string;
      physicalPreviewLabel: string;
      physicalPreviewToggle: string;
      physicalPreviewGuidesToggle: string;
      physicalVisibleLabel: string;
      physicalLongSuffix: string;
      physicalShortSuffix: string;
      physicalRootDiameterLabel: string;
      exportTransformTitle: string;
      exportPreviewBtn: string;
      exportPreviewActiveBtn: string;
      exportPreviewGuidesLabel: string;
      exportTransformResetBtn: string;
      exportTransformUnitsNote: string;
      exportAxisLegendX: string;
      exportAxisLegendY: string;
      exportAxisLegendZ: string;
      exportAxisLegendPivot: string;
      exportScaleLabel: string;
      exportOffsetXLabel: string;
      exportOffsetYLabel: string;
      exportOffsetZLabel: string;
      exportBoundsTitle: string;
      exportGuidesCountSuffix: string;
      exportAbcBtn: string;
      exportAbcTitle: string;
      exportBundleBtn: string;
      exportObjBtn: string;
      exportObjTitle: string;
      exportGlbBtn: string;
      exportGlbTitle: string;
      exportJsonBtn: string;
      copiedBtn: string;
      sdkConfigBtn: string;
      scriptNotePart1: string;
      scriptNotePart2: string;
      scriptNotePart3: string;
      scriptNotePart4: string;
      scriptNotePart5: string;
    };
    footer: {
      back: string;
      next: string;
      exportMetaHuman: string;
    };
  };
  presets: {
    sculpted: { label: string; subtitle: string };
    anime: { label: string; subtitle: string };
    natural: { label: string; subtitle: string };
    braided: { label: string; subtitle: string };
  };
  sculpt: {
    shelfTitle: string;
    hideShelf: string;
    showShelf: string;
    orbitExit: string;
    radius: string;
    strength: string;
    frontOnly: string;
    frontOnlyTitle: string;
    xRayThrough: string;
    xRayThroughTitle: string;
    mirrorX: string;
    mirrorXTitle: string;
    keepLength: string;
    keepLengthTitle: string;
    invertLabel: string;
    invertTitle: string;
    resetSculpt: string;
    resetSculptTitle: string;
    deletedBadge: string;
    tools: {
      comb: { label: string; tip: string };
      cut: { label: string; tip: string };
      delete: { label: string; tip: string };
      smooth: { label: string; tip: string };
      pinch: { label: string; tip: string };
      growShrink: { label: string; tip: string };
      puff: { label: string; tip: string };
    };
  };
  rootEdit: {
    modeBadge: string;
    sectionTitle: string;
    enterBtn: string;
    exitBtn: string;
    addBtn: string;
    addTitle: string;
    deleteBtn: string;
    deleteTitle: string;
    resetAutoBtn: string;
    resetAutoTitle: string;
    customBadge: string;
    autoBadge: string;
    pointsCountSuffix: string;
    pointPrefix: string;
    helperText: string;
    doneBtn: string;
  };
  splash: {
    title: string;
    subtitle: string;
    hideAndTestBtn: string;
    closeBtn: string;
    stages: {
      step1Title: string;
      step1Desc: string;
      step1Alt: string;
      step2Title: string;
      step2Desc: string;
      step2Alt: string;
      step3Title: string;
      step3Desc: string;
      step3Alt: string;
      step4Title: string;
      step4Desc: string;
      step4Alt: string;
    };
    dropzoneTitle: string;
    dropzoneHint: string;
    selectFileBtn: string;
    samplesHeading: string;
    femaleSampleTitle: string;
    femaleSampleMeta: string;
    maleSampleTitle: string;
    maleSampleMeta: string;
  };
}
