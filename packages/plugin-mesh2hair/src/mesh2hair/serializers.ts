import {
  type UnifiedGroomCurveSet,
  buildUnifiedGroomExportPayload,
} from './groomExportContract';
import { getGroomGroupWidthScale } from './stages/5_geometryBuilder';
import type { TargetHeadSurface } from './targetFitting';
import type {
  AnalyzedSurface,
  GroomCoordinateSpace,
  GroomExportFilter,
  GroomExportPresetId,
  GroomExportTransform,
  GroomGroupStrandCounts,
  ResolvedGenerationMethod,
  SegmentedHairVolume,
  TracedStrandCloud,
} from './types';

export const GROOM_GROUP_NAMES: Record<number, string> = {
  0: 'head_hair',
  1: 'mustache',
  2: 'beard',
  3: 'stubble',
  4: 'eyebrows',
};

export const ALL_GROOM_GROUP_IDS: readonly number[] = [0, 1, 2, 3, 4];

/** Baseline standing MetaHuman / UE5 head-neck pivot elevation above Z = 0 floor in centimeters (1.50 m = 150 cm) */
export const DEFAULT_GROOM_NECK_ELEVATION_CM = 150;

export function createDefaultGroomExportTransform(): GroomExportTransform {
  return {
    scale: 1,
    offsetXCm: 0,
    offsetYCm: 0,
    offsetZCm: 0,
  };
}

export function sanitizeGroomExportTransform(
  transform?: Partial<GroomExportTransform> | null
): GroomExportTransform {
  if (!transform) {
    return createDefaultGroomExportTransform();
  }
  const rawScale = Number(transform.scale);
  const scale = Number.isFinite(rawScale)
    ? Math.min(10, Math.max(0.05, rawScale))
    : 1;
  const clampOffset = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(1000, Math.max(-1000, n)) : 0;
  };
  return {
    scale,
    offsetXCm: clampOffset(transform.offsetXCm),
    offsetYCm: clampOffset(transform.offsetYCm),
    offsetZCm: clampOffset(transform.offsetZCm),
  };
}

export function isIdentityGroomExportTransform(
  transform?: Partial<GroomExportTransform> | null
): boolean {
  if (!transform) return true;
  const clean = sanitizeGroomExportTransform(transform);
  return (
    Math.abs(clean.scale - 1) < 1e-6 &&
    Math.abs(clean.offsetXCm) < 1e-6 &&
    Math.abs(clean.offsetYCm) < 1e-6 &&
    Math.abs(clean.offsetZCm) < 1e-6
  );
}

export function deriveGroomExportPreset(
  flags: Omit<GroomExportFilter, 'preset'>
): GroomExportPresetId {
  if (
    flags.headHair &&
    !flags.mustache &&
    !flags.beard &&
    !flags.stubble &&
    !flags.eyebrows &&
    !flags.includeMannequin
  ) {
    return 'scalpOnly';
  }
  if (
    flags.headHair &&
    flags.mustache &&
    flags.beard &&
    flags.stubble &&
    flags.eyebrows &&
    !flags.includeMannequin
  ) {
    return 'allHair';
  }
  if (
    !flags.headHair &&
    flags.mustache &&
    flags.beard &&
    flags.stubble &&
    flags.eyebrows &&
    !flags.includeMannequin
  ) {
    return 'facialOnly';
  }
  return 'custom';
}

export function createGroomExportFilter(
  preset: 'allHair' | 'scalpOnly' | 'facialOnly' = 'allHair'
): GroomExportFilter {
  if (preset === 'scalpOnly') {
    return {
      preset: 'scalpOnly',
      headHair: true,
      mustache: false,
      beard: false,
      stubble: false,
      eyebrows: false,
      includeMannequin: false,
    };
  }
  if (preset === 'facialOnly') {
    return {
      preset: 'facialOnly',
      headHair: false,
      mustache: true,
      beard: true,
      stubble: true,
      eyebrows: true,
      includeMannequin: false,
    };
  }
  return {
    preset: 'allHair',
    headHair: true,
    mustache: true,
    beard: true,
    stubble: true,
    eyebrows: true,
    includeMannequin: false,
  };
}

/**
 * Resolves an optional `GroomExportFilter` or explicit `groom_group_id` array into a `Set<number>`
 * (`null` means no group restriction, allowing all `0..4`).
 */
export function resolveExportAllowedGroupIds(
  filter?: GroomExportFilter | readonly number[] | null
): Set<number> | null {
  if (!filter) return null;
  if (Array.isArray(filter)) {
    const clean = new Set<number>();
    for (let i = 0; i < filter.length; i++) {
      const id = filter[i];
      if (Number.isInteger(id) && id >= 0 && id <= 4) {
        clean.add(id);
      }
    }
    return clean;
  }
  const f = filter as GroomExportFilter;
  if (f.preset === 'scalpOnly') {
    return new Set<number>([0]);
  }
  const allowed = new Set<number>();
  if (f.headHair) allowed.add(0);
  if (f.mustache) allowed.add(1);
  if (f.beard) allowed.add(2);
  if (f.stubble) allowed.add(3);
  if (f.eyebrows) allowed.add(4);
  return allowed;
}

export function resolveExportGroupIdList(
  filter?: GroomExportFilter | readonly number[] | null
): number[] {
  const set = resolveExportAllowedGroupIds(filter);
  if (!set) return [...ALL_GROOM_GROUP_IDS];
  return Array.from(set).sort((a, b) => a - b);
}

export function countFilteredExportStrands(
  counts: GroomGroupStrandCounts,
  filter: GroomExportFilter
): number {
  if (filter.preset === 'scalpOnly') {
    return counts.headHair;
  }
  let sum = 0;
  if (filter.headHair) sum += counts.headHair;
  if (filter.mustache) sum += counts.mustache;
  if (filter.beard) sum += counts.beard;
  if (filter.stubble) sum += counts.stubble;
  if (filter.eyebrows) sum += counts.eyebrows;
  return sum;
}

export interface SerializedStrandEntry {
  /** Unreal Engine / MetaHuman groom_group_id: 0=head_hair, 1=mustache, 2=beard, 3=stubble, 4=eyebrows */
  groom_group_id: number;
  /** Unreal Engine / MetaHuman groom_guide: 1 = separate simulation guide copy, 0 = visible render strand */
  groom_guide: number;
  /** Physical root fiber width in `coordinateSpace` units */
  groom_width: number;
  /** Physical root fiber diameter in canonical UE5 centimeters (`cm`) */
  groom_width_cm?: number;
  /** Taper exponent along strand (`0..1`) matching Direct `.ABC` */
  tipTaperPower?: number;
  clumpId: number;
  /** 2D `FLOAT2` `[u, v]` root UV (interpolated from Target `.GLB` scalp triangles when fitted, else spherical head UV) */
  groom_root_uv: [number, number];
  /** Inferred inner growth origin [rx, ry, rz] */
  rootOrigin: [number, number, number];
  rootColorLinear: [number, number, number];
  /** Authored per-point linear RGB `[r0, g0, b0, r1, g1, b1, ...]` along the curve */
  colorsLinear?: number[];
  /** Root sculpted proxy normal [nx, ny, nz] for stylized lighting transfer */
  rootProxyNormal: [number, number, number];
  /** Flat `[x0, y0, z0, x1, y1, z1, ...]` control points in `coordinateSpace` */
  points: number[];
}

export interface SerializedHairCurveDocument {
  format: 'mesh2hair.curves.v3';
  generator: 'mesh2hair';
  createdAt: string;
  sourceName: string;
  coordinateSpace: GroomCoordinateSpace;
  unitScaleToMeters: number;
  generationMethod: ResolvedGenerationMethod;
  /** Explicit list of exported groom_group_id groups (e.g. [0] for Scalp Only, [0,1,2,3,4] for All Hair) */
  exportedGroupIds: number[];
  /** Shared UE5 Z-Up export transform baked into exported curve & guide positions */
  exportTransform: {
    scale: number;
    offsetCm: [number, number, number];
    pivotZCm: number;
    axes: 'UE5_Z_UP_CM (+X Forward, +Y Right, +Z Up)';
    targetHeadName?: string;
  };
  semantics?: {
    resolvedArchetype: string;
    resolvedHairstyle: string;
    resolvedFacialHair: string;
    macroLockCount: number;
  };
  groomGroups: { id: number; name: string; count: number; guideCount: number }[];
  /** Active visible render strand count (`groom_guide = 0`) matching `allowedGroups` */
  strandCount: number;
  /** Visible render strand count (`groom_guide = 0`) */
  renderStrandCount: number;
  /** Separate simulation guide copy count (`groom_guide = 1`) */
  guideStrandCount: number;
  /** Total serialized curves (`renderStrandCount + guideStrandCount`) */
  exportedStrandCount: number;
  pointsPerStrand: number;
  tipTaperPower: number;
  normalization?: {
    scale: number;
    offset: [number, number, number];
  };
  strands: SerializedStrandEntry[];
}

function round5(n: number): number {
  return Math.round(n * 100000) / 100000;
}

function round6(n: number): number {
  return Math.round(n * 1000000) / 1000000;
}

function exactF32Number(n: number): number {
  const f = Math.fround(n);
  return Number.isFinite(f) ? Number(f.toPrecision(9)) : 0;
}

/**
 * Computes strand counts per 5 UE5/MetaHuman semantic groom groups + simulation guides.
 */
export function countStrandsByGroomGroup(
  cloud: TracedStrandCloud
): GroomGroupStrandCounts {
  const counts: GroomGroupStrandCounts = {
    headHair: 0,
    mustache: 0,
    beard: 0,
    stubble: 0,
    eyebrows: 0,
    guides: 0,
  };
  const activeMask = cloud.strandActive;
  for (let s = 0; s < cloud.strandCount; s++) {
    if (activeMask && activeMask[s] === 0) continue;
    const gid = cloud.strandGroupIds[s] ?? 0;
    if (gid === 1) counts.mustache++;
    else if (gid === 2) counts.beard++;
    else if (gid === 3) counts.stubble++;
    else if (gid === 4) counts.eyebrows++;
    else counts.headHair++;

    if (cloud.strandGuideFlags[s]) counts.guides++;
  }
  return counts;
}

export interface GroomCoordinateTransformer {
  transformPoint: (x: number, y: number, z: number) => [number, number, number];
  /** Transforms normalized Three.js bust coordinates directly into canonical UE5 Z-Up centimeters (+X Fwd, +Y Right, +Z Up) */
  transformPointToUE5Cm: (
    x: number,
    y: number,
    z: number
  ) => [number, number, number];
  /** Transforms normalized Three.js bust coordinates into transformed Three.js Y-Up preview space matching `exportTransform` */
  transformPointToThreePreview: (
    x: number,
    y: number,
    z: number
  ) => [number, number, number];
  transformVector: (
    vx: number,
    vy: number,
    vz: number
  ) => [number, number, number];
  lengthScale: number;
  unitScaleToMeters: number;
  /** Baseline centimeters per 1.0 normalized Three.js portrait unit (before `exportTransform.scale`) */
  baseCmPerNormalizedUnit: number;
  /** Anatomical head/neck pivot in normalized Three.js space corresponding to UE5 `(0, 0, 150 cm)` */
  pivotThree: [number, number, number];
  exportTransform: GroomExportTransform;
  computeSphericalRootUV: (x: number, y: number, z: number) => [number, number];
}

/**
 * Calibrates normalized bust coordinates into real-world human head dimensions
 * (~7.4 cm forehead-hairline-to-nose-tip `faceUnit`, ~23.5 cm full head height, neck pivot at `Z = 150 cm`),
 * applies the shared **UE5 Export Transform** (`scale` around the neck pivot + `offsetXCm / offsetYCm / offsetZCm`
 * in canonical UE5 Z-Up `+X Forward, +Y Right, +Z Up` centimeters), and converts to the requested target
 * coordinate space (`blenderZUpMeters`, `ue5MetaHumanCentimeters`, or `threeYUpNormalized`).
 */
export function createCoordinateTransformer(
  coordinateSpace: GroomCoordinateSpace,
  volume?: SegmentedHairVolume | null,
  rawExportTransform?: Partial<GroomExportTransform> | null
): GroomCoordinateTransformer {
  const exportTransform = sanitizeGroomExportTransform(rawExportTransform);
  const { scale, offsetXCm, offsetYCm, offsetZCm } = exportTransform;
  const isIdentity = isIdentityGroomExportTransform(exportTransform);

  const faceUnit = volume ? Math.max(0.16, volume.semantics.faceUnit) : 0.42;
  const metersPerNormalizedUnit = 0.074 / faceUnit;
  const baseCmPerNormalizedUnit = metersPerNormalizedUnit * 100;

  const pivotX = volume ? volume.semantics.noseTip[0] : 0;
  const pivotY = volume
    ? volume.semantics.chinY - volume.semantics.faceUnit * 0.28
    : 0.25;
  const pivotZ = volume ? volume.semantics.craniumCenter[2] : 0;

  const cranCx = volume ? volume.semantics.craniumCenter[0] : 0;
  const cranCy = volume ? volume.semantics.craniumCenter[1] : 1.05;
  const cranCz = volume ? volume.semantics.craniumCenter[2] : 0;

  const computeSphericalRootUV = (
    x: number,
    y: number,
    z: number
  ): [number, number] => {
    const dx = x - cranCx;
    const dy = y - cranCy;
    const dz = z - cranCz;
    const r = Math.hypot(dx, dy, dz) || 1;
    const u = 0.5 + Math.atan2(dx, dz) / (Math.PI * 2);
    const v = 0.5 + Math.asin(Math.max(-1, Math.min(1, dy / r))) / Math.PI;
    return [round5(u), round5(v)];
  };

  // Canonical UE5 Z-Up centimeters (+X Forward/Nose, +Y Character Right, +Z Up from Z = 150 cm neck pivot)
  const transformPointToUE5Cm = (
    x: number,
    y: number,
    z: number
  ): [number, number, number] => {
    const localFwdCm = (z - pivotZ) * baseCmPerNormalizedUnit;
    const localRightCm = -(x - pivotX) * baseCmPerNormalizedUnit;
    const localUpCm = (y - pivotY) * baseCmPerNormalizedUnit;
    return [
      localFwdCm * scale + offsetXCm,
      localRightCm * scale + offsetYCm,
      DEFAULT_GROOM_NECK_ELEVATION_CM + localUpCm * scale + offsetZCm,
    ];
  };

  const transformPointToThreePreview = (
    x: number,
    y: number,
    z: number
  ): [number, number, number] => {
    if (isIdentity) {
      return [x, y, z];
    }
    const invCm = 1 / baseCmPerNormalizedUnit;
    return [
      pivotX + (x - pivotX) * scale - offsetYCm * invCm,
      pivotY + (y - pivotY) * scale + offsetZCm * invCm,
      pivotZ + (z - pivotZ) * scale + offsetXCm * invCm,
    ];
  };

  if (coordinateSpace === 'threeYUpNormalized') {
    return {
      transformPoint: (x, y, z) => {
        if (isIdentity) {
          return [round5(x), round5(y), round5(z)];
        }
        const [tx, ty, tz] = transformPointToThreePreview(x, y, z);
        return [round5(tx), round5(ty), round5(tz)];
      },
      transformPointToUE5Cm,
      transformPointToThreePreview,
      transformVector: (vx, vy, vz) => [round5(vx), round5(vy), round5(vz)],
      lengthScale: scale,
      unitScaleToMeters: metersPerNormalizedUnit,
      baseCmPerNormalizedUnit,
      pivotThree: [pivotX, pivotY, pivotZ],
      exportTransform,
      computeSphericalRootUV,
    };
  }

  const isUeCm = coordinateSpace === 'ue5MetaHumanCentimeters';
  const baseMult = isUeCm ? baseCmPerNormalizedUnit : metersPerNormalizedUnit;
  const mult = baseMult * scale;
  const unitFromCm = isUeCm ? 1 : 0.01;

  if (isUeCm) {
    // Canonical UE5 Z-Up centimeters (+X Forward, +Y Right, +Z Up)
    return {
      transformPoint: (x, y, z) => {
        const [ux, uy, uz] = transformPointToUE5Cm(x, y, z);
        return [round5(ux), round5(uy), round5(uz)];
      },
      transformPointToUE5Cm,
      transformPointToThreePreview,
      transformVector: (vx, vy, vz) => [
        round5(vz),
        round5(-vx),
        round5(vy),
      ],
      lengthScale: mult,
      unitScaleToMeters: 0.01,
      baseCmPerNormalizedUnit,
      pivotThree: [pivotX, pivotY, pivotZ],
      exportTransform,
      computeSphericalRootUV,
    };
  }

  const baseZOffset = DEFAULT_GROOM_NECK_ELEVATION_CM * unitFromCm;
  // Upright Blender 4.x Z-Up meters (+X viewer-right/char-left = -ueY*0.01, -Y forward/nose = -ueX*0.01, +Z up = +ueZ*0.01)
  const dxOffset = -offsetYCm * unitFromCm;
  const dyOffset = -offsetXCm * unitFromCm;
  const dzOffset = baseZOffset + offsetZCm * unitFromCm;

  return {
    transformPoint: (x, y, z) => [
      round5((x - pivotX) * mult + dxOffset),
      round5(-(z - pivotZ) * mult + dyOffset),
      round5((y - pivotY) * mult + dzOffset),
    ],
    transformPointToUE5Cm,
    transformPointToThreePreview,
    transformVector: (vx, vy, vz) => [
      round5(vx),
      round5(-vz),
      round5(vy),
    ],
    lengthScale: mult,
    unitScaleToMeters: 1.0,
    baseCmPerNormalizedUnit,
    pivotThree: [pivotX, pivotY, pivotZ],
    exportTransform,
    computeSphericalRootUV,
  };
}


/**
 * Serializes a headless `TracedStrandCloud` into `mesh2hair.curves.v3` JSON
 * using the exact same `buildUnifiedGroomExportPayload` contract as Direct `.ABC`:
 * - Emits **all** visible active render curves (`groom_guide = 0`) PLUS **separate guide copies** (`groom_guide = 1`)
 *   so UE5 Groom Importer never hides visible strands.
 * - Preserves full float32 precision coordinates, physical `groom_width_cm`, `FLOAT2` `groom_root_uv`
 *   (including MetaHuman Target `.GLB` scalp UV fitting when `targetHead` is provided), and authored per-point `colorsLinear`.
 */
export function serializeStrandCloudToJSON(
  cloud: TracedStrandCloud,
  surface?: AnalyzedSurface | null,
  maxStrands = 100000,
  volume?: SegmentedHairVolume | null,
  coordinateSpace: GroomCoordinateSpace = 'blenderZUpMeters',
  baseStrandWidth = 0.0165,
  allowedGroups?: GroomExportFilter | readonly number[] | null,
  exportTransform?: Partial<GroomExportTransform> | null,
  options: {
    targetHead?: TargetHeadSurface | null;
    facialStrandWidth?: number;
    tipTaperPower?: number;
  } = {}
): SerializedHairCurveDocument {
  const cleanTransform = sanitizeGroomExportTransform(exportTransform);
  const tipTaperPower = options.tipTaperPower ?? 0.68;
  const facialStrandWidth = options.facialStrandWidth ?? 0.0042;

  const unified = buildUnifiedGroomExportPayload(cloud, {
    volume,
    targetHead: options.targetHead,
    allowedGroups,
    exportTransform: cleanTransform,
    baseStrandWidth,
    facialStrandWidth,
    tipTaperPower,
  });

  const xf = createCoordinateTransformer(
    coordinateSpace,
    volume,
    cleanTransform
  );
  const ptsCount = cloud.pointsPerStrand;
  const strands: SerializedStrandEntry[] = [];
  const groupCounts = [0, 0, 0, 0, 0];
  const guideCounts = [0, 0, 0, 0, 0];

  const cmToOutWidth =
    coordinateSpace === 'ue5MetaHumanCentimeters'
      ? 1.0
      : coordinateSpace === 'blenderZUpMeters'
        ? 0.01
        : options.targetHead
          ? 1 / options.targetHead.unitToCm
          : 1 / Math.max(1e-4, xf.baseCmPerNormalizedUnit);

  const appendCurveSet = (set: UnifiedGroomCurveSet, maxCount: number) => {
    const stride =
      set.curveCount > maxCount ? Math.ceil(set.curveCount / maxCount) : 1;

    for (let c = 0; c < set.curveCount; c += stride) {
      const s = set.sourceStrandIndices[c];
      const srcBase = s * ptsCount * 3;
      const vtxBase = c * ptsCount;
      const groupId = set.groups[c];
      const isGuide = set.guideFlags[c];

      if (isGuide === 1) {
        guideCounts[groupId]++;
      } else {
        groupCounts[groupId]++;
      }

      const points = new Array<number>(ptsCount * 3);
      const colorsLinear = new Array<number>(ptsCount * 3);

      for (let p = 0; p < ptsCount; p++) {
        const p3 = (vtxBase + p) * 3;
        if (coordinateSpace === 'ue5MetaHumanCentimeters') {
          points[p * 3] = exactF32Number(set.ue5PositionsCm[p3]);
          points[p * 3 + 1] = exactF32Number(set.ue5PositionsCm[p3 + 1]);
          points[p * 3 + 2] = exactF32Number(set.ue5PositionsCm[p3 + 2]);
        } else if (coordinateSpace === 'blenderZUpMeters') {
          points[p * 3] = exactF32Number(set.blenderPositionsM[p3]);
          points[p * 3 + 1] = exactF32Number(set.blenderPositionsM[p3 + 1]);
          points[p * 3 + 2] = exactF32Number(set.blenderPositionsM[p3 + 2]);
        } else {
          points[p * 3] = exactF32Number(set.previewPositions[p3]);
          points[p * 3 + 1] = exactF32Number(set.previewPositions[p3 + 1]);
          points[p * 3 + 2] = exactF32Number(set.previewPositions[p3 + 2]);
        }

        colorsLinear[p * 3] = round6(set.rgb[p3]);
        colorsLinear[p * 3 + 1] = round6(set.rgb[p3 + 1]);
        colorsLinear[p * 3 + 2] = round6(set.rgb[p3 + 2]);
      }

      const rootU = exactF32Number(set.uv[c * 2]);
      const rootV = exactF32Number(set.uv[c * 2 + 1]);
      const [pnx, pny, pnz] = xf.transformVector(
        cloud.proxyNormals[srcBase],
        cloud.proxyNormals[srcBase + 1],
        cloud.proxyNormals[srcBase + 2]
      );

      const widthCm = exactF32Number(set.rootWidthCm[c]);
      const widthOut = exactF32Number(set.rootWidthCm[c] * cmToOutWidth);

      strands.push({
        groom_group_id: groupId,
        groom_guide: isGuide,
        groom_width: widthOut,
        groom_width_cm: widthCm,
        tipTaperPower,
        clumpId: round5(cloud.pointMeta[srcBase + 1]),
        groom_root_uv: [rootU, rootV],
        rootOrigin: [points[0], points[1], points[2]],
        rootColorLinear: [
          colorsLinear[0],
          colorsLinear[1],
          colorsLinear[2],
        ],
        colorsLinear,
        rootProxyNormal: [pnx, pny, pnz],
        points,
      });
    }
  };

  // Emit separate guide copies (`groom_guide = 1`) first, followed by 100% of visible render strands (`groom_guide = 0`)
  appendCurveSet(unified.guides, maxStrands);
  appendCurveSet(unified.renderStrands, maxStrands);

  const renderOutCount = groupCounts.reduce((a, b) => a + b, 0);
  const guideOutCount = guideCounts.reduce((a, b) => a + b, 0);

  return {
    format: 'mesh2hair.curves.v3',
    generator: 'mesh2hair',
    createdAt: new Date().toISOString(),
    sourceName: surface?.name ?? 'unknown',
    coordinateSpace,
    unitScaleToMeters:
      coordinateSpace === 'ue5MetaHumanCentimeters'
        ? 0.01
        : coordinateSpace === 'blenderZUpMeters'
          ? 1.0
          : options.targetHead
            ? options.targetHead.unitToMeters
            : xf.unitScaleToMeters,
    generationMethod: cloud.resolvedGenerationMethod,
    exportedGroupIds: unified.exportedGroupIds,
    exportTransform: {
      scale: round5(cleanTransform.scale),
      offsetCm: [
        round5(cleanTransform.offsetXCm),
        round5(cleanTransform.offsetYCm),
        round5(cleanTransform.offsetZCm),
      ],
      pivotZCm: unified.pivotZCm,
      axes: 'UE5_Z_UP_CM (+X Forward, +Y Right, +Z Up)',
      ...(options.targetHead
        ? { targetHeadName: options.targetHead.name }
        : {}),
    },
    semantics: volume
      ? {
          resolvedArchetype: volume.semantics.resolvedArchetype ?? 'auto',
          resolvedHairstyle: volume.semantics.resolvedHairstyle ?? 'shortMedium',
          resolvedFacialHair: volume.semantics.resolvedFacialHair ?? 'none',
          macroLockCount: volume.macroLocks?.locks?.length ?? 0,
        }
      : undefined,
    groomGroups: [0, 1, 2, 3, 4].map((id) => ({
      id,
      name: GROOM_GROUP_NAMES[id],
      count: groupCounts[id],
      guideCount: guideCounts[id],
    })),
    strandCount: renderOutCount,
    renderStrandCount: renderOutCount,
    guideStrandCount: guideOutCount,
    exportedStrandCount: strands.length,
    pointsPerStrand: ptsCount,
    tipTaperPower,
    normalization: surface
      ? {
          scale: round5(surface.normalizationScale),
          offset: [
            round5(surface.normalizationOffset[0]),
            round5(surface.normalizationOffset[1]),
            round5(surface.normalizationOffset[2]),
          ],
        }
      : undefined,
    strands,
  };
}

/**
 * Serializes the 3D strand cloud into standard Wavefront `.OBJ` polyline curves (`v` + `l`),
 * separated into named objects (`o groom_head_hair_strands`, `o groom_head_hair_guides`, etc.),
 * using the unified render + separate-guides export contract.
 */
export function serializeStrandCloudToBlenderOBJ(
  cloud: TracedStrandCloud,
  volume?: SegmentedHairVolume | null,
  coordinateSpace: GroomCoordinateSpace = 'blenderZUpMeters',
  sourceName = 'model',
  allowedGroups?: GroomExportFilter | readonly number[] | null,
  exportTransform?: Partial<GroomExportTransform> | null,
  targetHead?: TargetHeadSurface | null
): string {
  const { pointsPerStrand } = cloud;
  const cleanTransform = sanitizeGroomExportTransform(exportTransform);
  const unified = buildUnifiedGroomExportPayload(cloud, {
    volume,
    targetHead,
    allowedGroups,
    exportTransform: cleanTransform,
  });

  const buckets = new Map<
    string,
    { set: UnifiedGroomCurveSet; curveIndices: number[] }
  >();

  const collectSet = (set: UnifiedGroomCurveSet, role: 'strands' | 'guides') => {
    for (let c = 0; c < set.curveCount; c++) {
      const gid = set.groups[c];
      const gName = GROOM_GROUP_NAMES[gid] ?? 'head_hair';
      const objName = `groom_${gName}_${role}`;
      let bucket = buckets.get(objName);
      if (!bucket) {
        bucket = { set, curveIndices: [] };
        buckets.set(objName, bucket);
      }
      bucket.curveIndices.push(c);
    }
  };

  collectSet(unified.renderStrands, 'strands');
  collectSet(unified.guides, 'guides');

  const lines: string[] = [
    '# Mesh2Hair — Standard Blender / DCC Polyline Hair Curves (.OBJ)',
    `# Source: ${sourceName} | Visible Strands: ${unified.renderStrands.curveCount} | Separate Guides: ${unified.guides.curveCount} | Points/Strand: ${pointsPerStrand}`,
    `# Coordinate Space: ${coordinateSpace} (Blender: File -> Import -> Wavefront .obj, Forward: -Y, Up: Z, then Object -> Convert -> Curve)`,
    `# UE5 Export Transform (Z-Up cm): scale=${round5(cleanTransform.scale)}, offsetCm=[${round5(cleanTransform.offsetXCm)}, ${round5(cleanTransform.offsetYCm)}, ${round5(cleanTransform.offsetZCm)}] (+X Fwd, +Y Right, +Z Up)`,
    '',
  ];

  let globalVertOffset = 1;
  for (const [objName, { set, curveIndices }] of buckets) {
    if (curveIndices.length === 0) continue;
    lines.push(`o ${objName}`);
    lines.push(`g ${objName}`);

    const polyLines: string[] = [];
    for (let i = 0; i < curveIndices.length; i++) {
      const c = curveIndices[i];
      const vtxBase = c * pointsPerStrand;
      const vIndices = new Array<number>(pointsPerStrand);

      for (let p = 0; p < pointsPerStrand; p++) {
        const p3 = (vtxBase + p) * 3;
        let tx: number;
        let ty: number;
        let tz: number;
        if (coordinateSpace === 'ue5MetaHumanCentimeters') {
          tx = round5(set.ue5PositionsCm[p3]);
          ty = round5(set.ue5PositionsCm[p3 + 1]);
          tz = round5(set.ue5PositionsCm[p3 + 2]);
        } else if (coordinateSpace === 'blenderZUpMeters') {
          tx = round5(set.blenderPositionsM[p3]);
          ty = round5(set.blenderPositionsM[p3 + 1]);
          tz = round5(set.blenderPositionsM[p3 + 2]);
        } else {
          tx = round5(set.previewPositions[p3]);
          ty = round5(set.previewPositions[p3 + 1]);
          tz = round5(set.previewPositions[p3 + 2]);
        }
        lines.push(`v ${tx} ${ty} ${tz}`);
        vIndices[p] = globalVertOffset++;
      }
      polyLines.push(`l ${vIndices.join(' ')}`);
    }

    for (let i = 0; i < polyLines.length; i++) {
      lines.push(polyLines[i]);
    }
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Generates a self-documented Blender 3.6 / 4.x+ Python script (`import_<model>_to_metahuman.py`)
 * that loads `<baseName>-groom-curves.json` into native **Blender Hair Curves (`bpy.data.hair_curves`)**:
 * - Keeps the imported Blender Hair Curves object **upright (`+Z` Up, meters, identity transform)** in the Blender scene.
 * - Preserves 100% of visible render curves (`groom_guide = 0`) PLUS separate simulation guide copies (`groom_guide = 1`).
 * - Writes UE5 Groom schema attributes (`groom_group_id` INT, `groom_guide` INT, `groom_width` POINT FLOAT in UE5 cm,
 *   per-point authored `groom_color` POINT FLOAT_COLOR, and `groom_root_uv` CURVE **FLOAT2**).
 * - Pre-compensates Blender's built-in `copy_yup_from_zup` during `bpy.ops.wm.alembic_export(global_scale=1.0)`
 *   inside a `try ... finally` block so the exported `.abc` writes canonical UE5 Z-Up centimeter coordinates
 *   `(+X Forward, +Y Right, +Z Up)` matching Direct `.ABC` across every single point, then immediately restores
 *   upright Blender Z-up meter positions on the Blender scene object.
 */
export function buildBlenderMetaHumanPythonScript(
  jsonFilename: string,
  abcFilename: string,
  locale: 'en' | 'ru' = 'en',
  allowedGroups?: GroomExportFilter | readonly number[] | null,
  exportTransform?: Partial<GroomExportTransform> | null
): string {
  const isRu = locale === 'ru';
  const allowedGroupIds = resolveExportGroupIdList(allowedGroups);
  const allowedGroupNames = allowedGroupIds
    .map((id) => `${id}:${GROOM_GROUP_NAMES[id] ?? id}`)
    .join(', ');
  const cleanTransform = sanitizeGroomExportTransform(exportTransform);
  const xfSummary = `Scale=${round5(cleanTransform.scale)}x (pivot Z=${DEFAULT_GROOM_NECK_ELEVATION_CM} cm), Offset=[X=${round5(cleanTransform.offsetXCm)}, Y=${round5(cleanTransform.offsetYCm)}, Z=${round5(cleanTransform.offsetZCm)}] cm (UE5 +X Forward, +Y Right, +Z Up)`;

  const headerDoc = isRu
    ? `Инструкция по запуску в Blender 3.6 / 4.x+:
1. Положите этот скрипт и файл кривых "${jsonFilename}" в одну папку (или в Downloads).
   В JSON записаны ВСЕ видимые кривые (\`groom_guide = 0\`) И отдельные копии направляющих (\`groom_guide = 1\`),
   с общим контрактом осей, физических диаметров и трансформом UE5: ${xfSummary}.
2. ВАЖНО О ПРИВЯЗКЕ К МЕШУ:
   - Если перед запуском в сцене активен MESH-объект, скрипт выставляет ТОЛЬКО ссылки метаданных
     \`curve_data.surface\` и имя активного UV-слоя \`curve_data.surface_uv_map\`.
   - Скрипт НЕ пересчитывает и НЕ притягивает (no snap) 3D-позиции корней к мешу в Blender и НЕ перезаписывает
     \`groom_root_uv\` (\`FLOAT2\`): если в Mesh2Hair был загружен MetaHuman Target .GLB, корни и UV уже посажены на его скальп.
3. Откройте вкладку Scripting в Blender -> Open -> выберите этот .py файл -> Run Script (Alt+P).
4. Скрипт оставляет объект Blender Hair Curves вертикальным (+Z Up, метры), записывает атрибуты UE5 Groom
   (\`groom_group_id\` INT, \`groom_guide\` INT, \`groom_width\` POINT FLOAT в см, \`groom_color\` POINT FLOAT_COLOR,
   \`groom_root_uv\` CURVE FLOAT2) и экспортирует "${abcFilename}" с точным совпадением всех координат с Direct .ABC.`
    : `How to run in Blender 3.6 / 4.x+:
1. Place this script and "${jsonFilename}" in the same folder (or in Downloads).
   The JSON contains 100% of visible render curves (\`groom_guide = 0\`) PLUS separate guide copies (\`groom_guide = 1\`)
   under the unified UE5 Groom coordinate & physical width contract: ${xfSummary}.
2. IMPORTANT — SURFACE REFERENCE vs. ACTUAL ROOT BINDING:
   - If a MESH object is active before running, the script ONLY sets metadata references
     \`curve_data.surface\` and \`curve_data.surface_uv_map\` (the mesh's active UV layer name).
   - It does NOT snap or reproject 3D curve root positions onto that mesh in Blender or overwrite \`groom_root_uv\` (\`FLOAT2\`).
     When a MetaHuman Target .GLB was loaded in Mesh2Hair, roots and \`groom_root_uv\` are already fitted to its native scalp.
   - In Unreal Engine 5, skeletal deformation binding is created via \`GroomBindingAsset\` targeting your character \`SkeletalMesh\`.
3. Open Blender's Scripting workspace -> Open -> select this .py file -> press Run Script (Alt+P).
4. The script filters the selected export groups (${allowedGroupNames}), keeps the Blender Hair Curves object upright (+Z Up, meters),
   writes UE5 Groom attributes (\`groom_group_id\` INT, \`groom_guide\` INT, \`groom_width\` POINT FLOAT in cm,
   \`groom_color\` POINT FLOAT_COLOR, \`groom_root_uv\` CURVE FLOAT2), deselects scene meshes,
   and exports curves-only Alembic "${abcFilename}" bit-aligned with Direct .ABC.`;

  const notFoundMsg = isRu
    ? `Не найден файл {JSON_FILENAME}. Положите его в одну папку с .blend файлом или в Загрузки (Downloads).`
    : `File {JSON_FILENAME} not found. Place it next to the .blend file or in Downloads.`;
  const emptyMsg = isRu
    ? 'Mesh2Hair: нет прядей для выбранного фильтра групп экспорта.'
    : 'Mesh2Hair: no strands matched ALLOWED_GROOM_GROUPS.';
  const importedMsg = isRu
    ? 'Mesh2Hair: импортировано {render_count} render + {guide_count} отдельных guides (всего {len(strands)} кривых, группы {sorted(allowed_groups)}, {xf_info}) в вертикальный объект Blender Hair Curves.'
    : 'Mesh2Hair: imported {render_count} render + {guide_count} separate guides ({len(strands)} total curves, groups {sorted(allowed_groups)}, {xf_info}) as upright Blender Hair Curves.';
  const exportedMsg = isRu
    ? 'Mesh2Hair: готовый UE5 / MetaHuman Groom Alembic (совпадающий с Direct .ABC) сохранён в: {abc_path}'
    : 'Mesh2Hair: UE5 / MetaHuman Groom Alembic (matching Direct .ABC) saved to: {abc_path}';

  return `"""
Mesh2Hair -> Blender 3.6 / 4.x+ Native Hair Curves -> Unreal Engine 5 / MetaHuman Groom (.abc)
==============================================================================================
${headerDoc}
"""

import bpy
import json
import os

JSON_FILENAME = ${JSON.stringify(jsonFilename)}
ABC_FILENAME = ${JSON.stringify(abcFilename)}
ALLOWED_GROOM_GROUPS = [${allowedGroupIds.join(', ')}]
EXPORT_ALEMBIC_AUTOMATICALLY = True
CREATE_UNIFIED_GROOM_FOR_UE5 = True
ASSIGN_ACTIVE_MESH_SURFACE_REF = True


def resolve_input_json_path():
    candidates = []
    for txt in bpy.data.texts:
        if txt.filepath:
            candidates.append(os.path.join(os.path.dirname(bpy.path.abspath(txt.filepath)), JSON_FILENAME))
    if bpy.data.filepath:
        candidates.append(os.path.join(os.path.dirname(bpy.path.abspath(bpy.data.filepath)), JSON_FILENAME))
    candidates.append(os.path.join(os.path.expanduser("~"), "Downloads", JSON_FILENAME))
    for path in candidates:
        if os.path.isfile(path):
            return path
    raise FileNotFoundError(
        f${JSON.stringify(notFoundMsg)}
    )


def decode_point_to_upright_blender_m_and_ue5_cm(px, py, pz, coord_space, unit_to_m):
    """
    Returns:
      - upright_bl_m: (bl_x, bl_y, bl_z) upright in Blender Z-Up meters (+X char-left, -Y forward, +Z up)
      - ue5_cm: (ue_x, ue_y, ue_z) canonical UE5 Groom Z-Up centimeters (+X forward, +Y right, +Z up)
    """
    if coord_space == "ue5MetaHumanCentimeters":
        ue_x, ue_y, ue_z = px, py, pz
        return (-ue_y * 0.01, -ue_x * 0.01, ue_z * 0.01), (ue_x, ue_y, ue_z)
    if coord_space == "blenderZUpMeters":
        bl_x, bl_y, bl_z = px, py, pz
        return (bl_x, bl_y, bl_z), (-bl_y * 100.0, -bl_x * 100.0, bl_z * 100.0)
    # threeYUpNormalized / glTF Y-up (+X char-left, +Y up, +Z forward)
    scale_m = unit_to_m if unit_to_m > 0.0 else 1.0
    bl_x = px * scale_m
    bl_y = -pz * scale_m
    bl_z = py * scale_m
    return (bl_x, bl_y, bl_z), (pz * scale_m * 100.0, -px * scale_m * 100.0, py * scale_m * 100.0)


def resolve_root_width_cm(entry, coord_space, unit_to_m):
    if "groom_width_cm" in entry and entry["groom_width_cm"] is not None:
        return float(entry["groom_width_cm"])
    raw_w = float(entry.get("groom_width", 0.0001))
    if coord_space == "ue5MetaHumanCentimeters":
        return raw_w
    if coord_space == "blenderZUpMeters":
        return raw_w * 100.0
    return raw_w * (unit_to_m if unit_to_m > 0.0 else 1.0) * 100.0


def build_hair_curves_object(obj_name, entries, pts_per_strand, coord_space, unit_to_m, doc_taper_power=0.68, target_head_obj=None):
    curve_data = bpy.data.hair_curves.new(name=obj_name)
    strand_count = len(entries)
    curve_data.add_curves([pts_per_strand] * strand_count)

    upright_bl_co = []
    abc_precomp_co = []
    flat_radius_m = []
    flat_width_cm = []
    flat_point_colors = []
    group_ids = []
    guide_flags = []
    root_uvs = []

    for s in entries:
        pts = s["points"]
        taper_power = float(s.get("tipTaperPower", doc_taper_power))
        root_w_cm = resolve_root_width_cm(s, coord_space, unit_to_m)
        pt_cols = s.get("colorsLinear")
        root_col = s.get("rootColorLinear", [0.18, 0.11, 0.07])
        has_pt_cols = isinstance(pt_cols, list) and len(pt_cols) >= pts_per_strand * 3

        for p in range(pts_per_strand):
            i3 = p * 3
            (bl_x, bl_y, bl_z), (ue_x, ue_y, ue_z) = decode_point_to_upright_blender_m_and_ue5_cm(
                float(pts[i3]),
                float(pts[i3 + 1]),
                float(pts[i3 + 2]),
                coord_space,
                unit_to_m,
            )
            upright_bl_co.extend([bl_x, bl_y, bl_z])
            # Blender's C++ AbcCurveWriter applies copy_yup_from_zup(x, y, z) -> (x, z, -y).
            # Passing (ue_x, -ue_z, ue_y) makes Blender write (ue_x, ue_y, ue_z) into Alembic P!
            abc_precomp_co.extend([ue_x, -ue_z, ue_y])

            t = p / max(1, pts_per_strand - 1)
            taper = max(0.10, (1.0 - t) ** taper_power)
            pw_cm = root_w_cm * taper
            flat_width_cm.append(pw_cm)
            flat_radius_m.append(pw_cm * 0.005)

            if has_pt_cols:
                cr = max(0.0, min(1.0, float(pt_cols[i3])))
                cg = max(0.0, min(1.0, float(pt_cols[i3 + 1])))
                cb = max(0.0, min(1.0, float(pt_cols[i3 + 2])))
            else:
                cr = max(0.0, min(1.0, float(root_col[0])))
                cg = max(0.0, min(1.0, float(root_col[1])))
                cb = max(0.0, min(1.0, float(root_col[2])))
            flat_point_colors.extend([cr, cg, cb, 1.0])

        group_ids.append(int(s.get("groom_group_id", 0)))
        guide_flags.append(int(s.get("groom_guide", 0)))
        uv = s.get("groom_root_uv", [0.5, 0.5])
        root_uvs.extend([float(uv[0]), float(uv[1])])

    curve_data.points.foreach_set("position", upright_bl_co)
    curve_data.points.foreach_set("radius", flat_radius_m)

    # Unreal Engine 5 / MetaHuman Groom Schema Attributes
    attr_group = curve_data.attributes.new(name="groom_group_id", type="INT", domain="CURVE")
    attr_group.data.foreach_set("value", group_ids)

    attr_guide = curve_data.attributes.new(name="groom_guide", type="INT", domain="CURVE")
    attr_guide.data.foreach_set("value", guide_flags)

    # 2D UV attribute on CURVE domain (FLOAT2 -> [u, v], NOT 3D FLOAT_VECTOR)
    attr_uv = curve_data.attributes.new(name="groom_root_uv", type="FLOAT2", domain="CURVE")
    attr_uv.data.foreach_set("vector", root_uvs)

    attr_width = curve_data.attributes.new(name="groom_width", type="FLOAT", domain="POINT")
    attr_width.data.foreach_set("value", flat_width_cm)

    attr_col = curve_data.attributes.new(name="groom_color", type="FLOAT_COLOR", domain="POINT")
    attr_col.data.foreach_set("color", flat_point_colors)

    obj = bpy.data.objects.new(obj_name, curve_data)
    bpy.context.collection.objects.link(obj)

    if target_head_obj is not None and target_head_obj.type == "MESH":
        # Metadata reference ONLY: sets curve_data.surface and active UV map name.
        # Does NOT snap/reproject 3D root positions or overwrite groom_root_uv.
        curve_data.surface = target_head_obj
        if target_head_obj.data.uv_layers:
            active_uv = target_head_obj.data.uv_layers.active or target_head_obj.data.uv_layers[0]
            curve_data.surface_uv_map = active_uv.name

    return obj, upright_bl_co, abc_precomp_co


def main():
    json_path = resolve_input_json_path()
    with open(json_path, "r", encoding="utf-8") as f:
        doc = json.load(f)

    allowed_groups = set(ALLOWED_GROOM_GROUPS)
    raw_strands = doc.get("strands", [])
    strands = [
        s for s in raw_strands
        if int(s.get("groom_group_id", 0)) in allowed_groups
    ]
    pts_per_strand = int(doc.get("pointsPerStrand", 14))
    if not strands:
        print(${JSON.stringify(emptyMsg)})
        return

    coord_space = doc.get("coordinateSpace", "blenderZUpMeters")
    unit_to_m = float(doc.get("unitScaleToMeters", 1.0))
    doc_taper_power = float(doc.get("tipTaperPower", 0.68))
    guide_count = sum(1 for s in strands if int(s.get("groom_guide", 0)) == 1)
    render_count = len(strands) - guide_count

    xf_doc = doc.get("exportTransform") or {}
    xf_info = f"scale={xf_doc.get('scale', 1.0)}x, offsetCm={xf_doc.get('offsetCm', [0, 0, 0])}"

    if bpy.context.active_object is not None and bpy.context.mode != "OBJECT":
        try:
            bpy.ops.object.mode_set(mode="OBJECT")
        except RuntimeError:
            pass

    target_head = (
        bpy.context.active_object
        if (
            ASSIGN_ACTIVE_MESH_SURFACE_REF
            and bpy.context.active_object is not None
            and bpy.context.active_object.type == "MESH"
        )
        else None
    )

    created_records = []
    if CREATE_UNIFIED_GROOM_FOR_UE5:
        rec = build_hair_curves_object(
            "MetaHuman_Groom_Unified",
            strands,
            pts_per_strand,
            coord_space=coord_space,
            unit_to_m=unit_to_m,
            doc_taper_power=doc_taper_power,
            target_head_obj=target_head,
        )
        created_records.append(rec)
    else:
        by_group = {}
        for s in strands:
            gid = int(s.get("groom_group_id", 0))
            by_group.setdefault(gid, []).append(s)
        names = {0: "head_hair", 1: "mustache", 2: "beard", 3: "stubble", 4: "eyebrows"}
        for gid, group_strands in sorted(by_group.items()):
            rec = build_hair_curves_object(
                f"Groom_{names.get(gid, gid)}",
                group_strands,
                pts_per_strand,
                coord_space=coord_space,
                unit_to_m=unit_to_m,
                doc_taper_power=doc_taper_power,
                target_head_obj=target_head,
            )
            created_records.append(rec)

    for existing_obj in bpy.context.view_layer.objects:
        existing_obj.select_set(False)
    for obj, _, _ in created_records:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = created_records[0][0]

    print(f${JSON.stringify(importedMsg)})

    if EXPORT_ALEMBIC_AUTOMATICALLY:
        abc_path = os.path.join(os.path.dirname(json_path), ABC_FILENAME)
        try:
            for obj, _, abc_co in created_records:
                obj.data.points.foreach_set("position", abc_co)
                obj.data.update_tag()
            bpy.context.view_layer.update()
            bpy.ops.wm.alembic_export(
                filepath=abc_path,
                selected=True,
                curves_as_mesh=False,
                export_hair=True,
                export_custom_properties=True,
                global_scale=1.0,
            )
        finally:
            # Always restore upright Z-Up meter coordinates on the Blender Hair Curves scene object
            for obj, upright_co, _ in created_records:
                obj.data.points.foreach_set("position", upright_co)
                obj.data.update_tag()
            bpy.context.view_layer.update()
        print(f${JSON.stringify(exportedMsg)})


if __name__ == "__main__":
    main()
`;
}
