import type {
  ChaosPhysicsConfig,
  HairStylePresetId,
  Mesh2HairPipelineConfig,
} from './types';

export interface LibraryStylePreset {
  id: HairStylePresetId;
  label: string;
  subtitle: string;
  patch: {
    trace?: Partial<Mesh2HairPipelineConfig['trace']>;
    geometry?: Partial<Mesh2HairPipelineConfig['geometry']>;
    shader?: Partial<Mesh2HairPipelineConfig['shader']>;
  };
}

export function createDefaultChaosPhysicsConfig(): ChaosPhysicsConfig {
  return {
    enabled: false,
    gravity: 1.0,
    bendStiffness: 0.62,
    rootCanalStiffness: 0.74,
    damping: 0.14,
    windStrength: 0.24,
    windAngleDeg: 35,
    windTurbulence: 0.38,
    collisionFriction: 0.32,
    headMotion: 'nodYesNo',
    motionIntensity: 1.0,
    showColliders: false,
    simulateHeadHair: true,
    simulateBeard: true,
    simulateMustache: false,
  };
}

export function createDefaultPipelineConfig(): Mesh2HairPipelineConfig {
  return {
    segmentation: {
      characterArchetype: 'auto',
      hairstyleType: 'auto',
      facialHairMode: 'auto',
      enableScalpHair: 'auto',
      enableMustache: 'auto',
      enableBeard: 'auto',
      enableStubble: 'auto',
      enableEyebrows: 'auto',
      customRootPoints: null,
      templeUnderlayerFill: 0.85,
      useChromaKey: true,
      chromaThreshold: 0.14,
      chromaSpillSuppression: 0.92,
      useAccessoryKey: true,
      accessoryThreshold: 0.16,
      manualTriangleOverrides: null,
      manualOverrideVersion: 0,
    },
    trace: {
      generationMethod: 'macroLocks',
      seed: 1337,
      strandCount: 11500,
      strandLength: 0.215,
      segments: 20,
      rootDepth: 0.88,
      volumeFill: 0.78,
      autoCleanInterior: true,
      underfillRefinement: 0,
      scalpUnderlayerRatio: 0.3,
      rootShingling: 0.82,
      silhouetteLock: 0.8,
      clumping: 0.56,
      lockRoundness: 0.64,
      lockInternalDisarray: 0.52,
      lockRootLift: 0.45,
      mustacheStrandCount: 3800,
      mustacheLengthScale: 1.0,
      mustacheWidthScale: 1.0,
      mustacheExitAngleDeg: 14.5,
      mustacheWingSweep: 0.55,
      mustacheLayerFill: 0.82,
      mustacheDensityScale: 1.0,
      beardStrandCount: 2600,
      beardLengthScale: 1.0,
      beardWidthScale: 1.0,
      beardWaveAmount: 0.22,
      beardSilhouetteLock: 0.8,
      stubbleStrandCount: 3200,
      stubbleLengthScale: 1.0,
      stubbleWidthScale: 1.0,
      eyebrowStrandCount: 950,
      eyebrowLengthScale: 1.0,
      eyebrowWidthScale: 1.0,
      curlAmount: 0.16,
      curlFrequency: 2.2,
      tipFlyaways: 0.14,
      textureMode: 'alongStrand',
      textureFlowWeight: 0.55,
    },
    geometry: {
      geometryType: 'vLocks',
      strandWidth: 0.0165,
      facialStrandWidth: 0.0042,
      physicalFiberDiameterMm: 0.1,
      tipTaperPower: 0.68,
    },
    shader: {
      normalTransfer: 0.76,
      anisotropyStrength: 0.74,
      specularSharpness: 38,
      rimTransmission: 0.52,
      rootAO: 0.64,
      strandVariation: 0.14,
      colorSaturation: 1.08,
      fiberMicroDetail: 0.76,
    },
  };
}

export const LIBRARY_STYLE_PRESETS: LibraryStylePreset[] = [
  {
    id: 'sculpted',
    label: 'Sculpted Locks',
    subtitle: 'Volumetric V-locks grown from root zones without base mesh',
    patch: {
      geometry: { geometryType: 'vLocks', strandWidth: 0.0165 },
      trace: {
        strandCount: 11500,
        strandLength: 0.215,
        segments: 20,
        rootDepth: 0.88,
        volumeFill: 0.78,
        silhouetteLock: 0.8,
        clumping: 0.56,
        lockRoundness: 0.64,
        lockInternalDisarray: 0.52,
        lockRootLift: 0.45,
        curlAmount: 0.2,
        tipFlyaways: 0.16,
      },
      shader: {
        normalTransfer: 0.76,
        anisotropyStrength: 0.74,
        specularSharpness: 38,
        rimTransmission: 0.52,
        rootAO: 0.64,
        strandVariation: 0.14,
        fiberMicroDetail: 0.76,
      },
    },
  },
  {
    id: 'anime',
    label: 'Anime / Stylized',
    subtitle: 'Dense ribbons with sculpt normal transfer',
    patch: {
      geometry: { geometryType: 'ribbons', strandWidth: 0.022 },
      trace: {
        strandCount: 8200,
        strandLength: 0.23,
        segments: 20,
        rootDepth: 0.85,
        volumeFill: 0.82,
        silhouetteLock: 0.88,
        clumping: 0.74,
        lockRoundness: 0.48,
        lockInternalDisarray: 0.26,
        lockRootLift: 0.36,
        curlAmount: 0.1,
        tipFlyaways: 0.08,
      },
      shader: {
        normalTransfer: 0.92,
        anisotropyStrength: 0.88,
        specularSharpness: 64,
        rimTransmission: 0.42,
        rootAO: 0.54,
        strandVariation: 0.08,
        fiberMicroDetail: 0.55,
      },
    },
  },
  {
    id: 'natural',
    label: 'Natural Fibers',
    subtitle: 'Dense multi-layer strands from roots (MetaHuman style)',
    patch: {
      geometry: { geometryType: 'strands', strandWidth: 0.0095 },
      trace: {
        strandCount: 16000,
        strandLength: 0.225,
        segments: 20,
        rootDepth: 0.94,
        volumeFill: 0.84,
        silhouetteLock: 0.72,
        clumping: 0.42,
        lockRoundness: 0.78,
        lockInternalDisarray: 0.74,
        lockRootLift: 0.54,
        curlAmount: 0.26,
        tipFlyaways: 0.26,
      },
      shader: {
        normalTransfer: 0.48,
        anisotropyStrength: 0.82,
        specularSharpness: 32,
        rimTransmission: 0.72,
        rootAO: 0.7,
        strandVariation: 0.2,
        fiberMicroDetail: 0.9,
      },
    },
  },
  {
    id: 'braided',
    label: 'Dense Braids',
    subtitle: 'Structured 3D tubes with deep root seating',
    patch: {
      geometry: { geometryType: 'tubes', strandWidth: 0.0175 },
      trace: {
        strandCount: 7200,
        strandLength: 0.22,
        segments: 20,
        rootDepth: 0.9,
        volumeFill: 0.8,
        silhouetteLock: 0.84,
        clumping: 0.8,
        lockRoundness: 0.92,
        lockInternalDisarray: 0.3,
        lockRootLift: 0.42,
        curlAmount: 0.42,
        tipFlyaways: 0.12,
      },
      shader: {
        normalTransfer: 0.68,
        anisotropyStrength: 0.65,
        specularSharpness: 28,
        rimTransmission: 0.45,
        rootAO: 0.72,
        strandVariation: 0.16,
        fiberMicroDetail: 0.65,
      },
    },
  },
];

export function applyPresetToConfig(
  base: Mesh2HairPipelineConfig,
  presetId: HairStylePresetId
): Mesh2HairPipelineConfig {
  const found = LIBRARY_STYLE_PRESETS.find((p) => p.id === presetId);
  if (!found) return base;
  return {
    ...base,
    trace: { ...base.trace, ...found.patch.trace },
    geometry: { ...base.geometry, ...found.patch.geometry },
    shader: { ...base.shader, ...found.patch.shader },
  };
}
