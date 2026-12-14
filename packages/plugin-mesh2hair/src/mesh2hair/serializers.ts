import { getGroomGroupWidthScale } from './stages/5_geometryBuilder';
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
  /** Unreal Engine / MetaHuman groom_guide: 1 = simulation guide curve, 0 = render strand */
  groom_guide: number;
  /** Physical root fiber width in target coordinate units */
  groom_width: number;
  clumpId: number;
  /** Approximated spherical head root UV [u, v] (2D FLOAT2) for UE5 Groom root UV schema */
  groom_root_uv: [number, number];
  /** Inferred inner growth origin [rx, ry, rz] */
  rootOrigin: [number, number, number];
  rootColorLinear: [number, number, number];
  /** Root sculpted proxy normal [nx, ny, nz] for stylized lighting transfer */
  rootProxyNormal: [number, number, number];
  /** Flat [x0, y0, z0, x1, y1, z1, ...] control points from inferred inner root to tip */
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
  };
  semantics?: {
    resolvedArchetype: string;
    resolvedHairstyle: string;
    resolvedFacialHair: string;
    macroLockCount: number;
  };
  groomGroups: { id: number; name: string; count: number; guideCount: number }[];
  strandCount: number;
  exportedStrandCount: number;
  pointsPerStrand: number;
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
 *
 * When `exportTransform` is at defaults (`scale = 1, offset = 0, 0, 0 cm`), all outputs are 100% bit-identical
 * to baseline calibration.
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

  // Real-world standing MetaHuman head base elevation (1.50 m = 150 cm neck pivot)
  const isUeCm = coordinateSpace === 'ue5MetaHumanCentimeters';
  const baseMult = isUeCm ? baseCmPerNormalizedUnit : metersPerNormalizedUnit;
  const mult = baseMult * scale;
  const unitFromCm = isUeCm ? 1 : 0.01;
  const baseZOffset = DEFAULT_GROOM_NECK_ELEVATION_CM * unitFromCm;

  // Blender/UE intermediate Z-up (+X viewer-right/character-left = -ueY, -Y forward/nose = -ueX, +Z up = +ueZ)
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
    unitScaleToMeters: isUeCm ? 0.01 : 1.0,
    baseCmPerNormalizedUnit,
    pivotThree: [pivotX, pivotY, pivotZ],
    exportTransform,
    computeSphericalRootUV,
  };
}

/**
 * Serializes a headless TracedStrandCloud into `mesh2hair.curves.v3` JSON
 * with UE5/MetaHuman `groom_group_id`, `groom_guide`, `groom_width`, and 2D `groom_root_uv`,
 * filtered independently by `allowedGroups` and calibrated by the shared `exportTransform`
 * across both render strands (`groom_guide = 0`) and simulation guides (`groom_guide = 1`).
 */
export function serializeStrandCloudToJSON(
  cloud: TracedStrandCloud,
  surface?: AnalyzedSurface | null,
  maxStrands = 100000,
  volume?: SegmentedHairVolume | null,
  coordinateSpace: GroomCoordinateSpace = 'blenderZUpMeters',
  baseStrandWidth = 0.0022,
  allowedGroups?: GroomExportFilter | readonly number[] | null,
  exportTransform?: Partial<GroomExportTransform> | null
): SerializedHairCurveDocument {
  const total = cloud.strandCount;
  const ptsCount = cloud.pointsPerStrand;
  const allowedSet = resolveExportAllowedGroupIds(allowedGroups);
  const exportedGroupIds = resolveExportGroupIdList(allowedGroups);
  const cleanTransform = sanitizeGroomExportTransform(exportTransform);

  const activeMask = cloud.strandActive;
  const matchingIndices: number[] = [];
  for (let s = 0; s < total; s++) {
    if (activeMask && activeMask[s] === 0) continue;
    const gid = Math.min(4, Math.max(0, cloud.strandGroupIds?.[s] ?? 0));
    if (allowedSet && !allowedSet.has(gid)) continue;
    matchingIndices.push(s);
  }

  if (matchingIndices.length === 0) {
    throw new Error(
      'No active hair strands match the selected export group filter.'
    );
  }

  const stride =
    matchingIndices.length > maxStrands
      ? Math.ceil(matchingIndices.length / maxStrands)
      : 1;
  const xf = createCoordinateTransformer(
    coordinateSpace,
    volume,
    cleanTransform
  );
  const minPhysicalWidth =
    coordinateSpace === 'ue5MetaHumanCentimeters' ? 0.009 : 0.00009;

  const strands: SerializedStrandEntry[] = [];
  const groupCounts = [0, 0, 0, 0, 0];
  const guideCounts = [0, 0, 0, 0, 0];

  for (let m = 0; m < matchingIndices.length; m += stride) {
    const s = matchingIndices[m];
    const base = s * ptsCount * 3;
    const points = new Array<number>(ptsCount * 3);
    for (let p = 0; p < ptsCount; p++) {
      const idx = base + p * 3;
      const [tx, ty, tz] = xf.transformPoint(
        cloud.positions[idx],
        cloud.positions[idx + 1],
        cloud.positions[idx + 2]
      );
      points[p * 3] = tx;
      points[p * 3 + 1] = ty;
      points[p * 3 + 2] = tz;
    }

    const groupId = Math.min(4, Math.max(0, cloud.strandGroupIds?.[s] ?? 0));
    const isGuide = cloud.strandGuideFlags?.[s] ? 1 : 0;
    groupCounts[groupId]++;
    if (isGuide) guideCounts[groupId]++;

    const rootUV = xf.computeSphericalRootUV(
      cloud.positions[base],
      cloud.positions[base + 1],
      cloud.positions[base + 2]
    );
    const [pnx, pny, pnz] = xf.transformVector(
      cloud.proxyNormals[base],
      cloud.proxyNormals[base + 1],
      cloud.proxyNormals[base + 2]
    );

    // Physical fiber diameter for Blender Hair Curves / UE5 Groom (scaled uniformly by exportTransform.scale)
    const groupBaseWidth = groupId === 0 ? baseStrandWidth : 0.0042;
    const strandWidthMult = cloud.strandWidthScales?.[s] ?? 1.0;
    const physicalWidth = round6(
      Math.max(
        minPhysicalWidth,
        groupBaseWidth *
          0.08 *
          strandWidthMult *
          getGroomGroupWidthScale(groupId) *
          xf.lengthScale
      )
    );

    strands.push({
      groom_group_id: groupId,
      groom_guide: isGuide,
      groom_width: physicalWidth,
      clumpId: round5(cloud.pointMeta[base + 1]),
      groom_root_uv: rootUV,
      rootOrigin: [points[0], points[1], points[2]],
      rootColorLinear: [
        round5(cloud.colors[base]),
        round5(cloud.colors[base + 1]),
        round5(cloud.colors[base + 2]),
      ],
      rootProxyNormal: [pnx, pny, pnz],
      points,
    });
  }

  return {
    format: 'mesh2hair.curves.v3',
    generator: 'mesh2hair',
    createdAt: new Date().toISOString(),
    sourceName: surface?.name ?? 'unknown',
    coordinateSpace,
    unitScaleToMeters: xf.unitScaleToMeters,
    generationMethod: cloud.resolvedGenerationMethod,
    exportedGroupIds,
    exportTransform: {
      scale: round5(cleanTransform.scale),
      offsetCm: [
        round5(cleanTransform.offsetXCm),
        round5(cleanTransform.offsetYCm),
        round5(cleanTransform.offsetZCm),
      ],
      pivotZCm: DEFAULT_GROOM_NECK_ELEVATION_CM,
      axes: 'UE5_Z_UP_CM (+X Forward, +Y Right, +Z Up)',
    },
    semantics: volume
      ? {
          resolvedArchetype: volume.semantics.resolvedArchetype,
          resolvedHairstyle: volume.semantics.resolvedHairstyle,
          resolvedFacialHair: volume.semantics.resolvedFacialHair,
          macroLockCount: volume.macroLocks.locks.length,
        }
      : undefined,
    groomGroups: [0, 1, 2, 3, 4].map((id) => ({
      id,
      name: GROOM_GROUP_NAMES[id],
      count: groupCounts[id],
      guideCount: guideCounts[id],
    })),
    strandCount: matchingIndices.length,
    exportedStrandCount: strands.length,
    pointsPerStrand: ptsCount,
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
 * respecting both the independent `allowedGroups` export filter and the shared `exportTransform`.
 */
export function serializeStrandCloudToBlenderOBJ(
  cloud: TracedStrandCloud,
  volume?: SegmentedHairVolume | null,
  coordinateSpace: GroomCoordinateSpace = 'blenderZUpMeters',
  sourceName = 'model',
  allowedGroups?: GroomExportFilter | readonly number[] | null,
  exportTransform?: Partial<GroomExportTransform> | null
): string {
  const { strandCount, pointsPerStrand } = cloud;
  const cleanTransform = sanitizeGroomExportTransform(exportTransform);
  const xf = createCoordinateTransformer(
    coordinateSpace,
    volume,
    cleanTransform
  );
  const allowedSet = resolveExportAllowedGroupIds(allowedGroups);

  // Partition strand indices by (groupId, isGuide) so Blender receives organized objects
  const buckets = new Map<string, number[]>();
  const activeMask = cloud.strandActive;
  let exportedCount = 0;
  for (let s = 0; s < strandCount; s++) {
    if (activeMask && activeMask[s] === 0) continue;
    const gid = Math.min(4, Math.max(0, cloud.strandGroupIds[s] ?? 0));
    if (allowedSet && !allowedSet.has(gid)) continue;
    exportedCount++;
    const gName = GROOM_GROUP_NAMES[gid] ?? 'head_hair';
    const role = cloud.strandGuideFlags[s] ? 'guides' : 'strands';
    const objName = `groom_${gName}_${role}`;
    let list = buckets.get(objName);
    if (!list) {
      list = [];
      buckets.set(objName, list);
    }
    list.push(s);
  }

  if (exportedCount === 0) {
    throw new Error(
      'No active hair strands match the selected export group filter.'
    );
  }

  const lines: string[] = [
    '# Mesh2Hair — Standard Blender / DCC Polyline Hair Curves (.OBJ)',
    `# Source: ${sourceName} | Exported Strands: ${exportedCount} | Points/Strand: ${pointsPerStrand}`,
    `# Coordinate Space: ${coordinateSpace} (Blender: File -> Import -> Wavefront .obj, Forward: -Y, Up: Z, then Object -> Convert -> Curve)`,
    `# UE5 Export Transform (Z-Up cm): scale=${round5(cleanTransform.scale)}, offsetCm=[${round5(cleanTransform.offsetXCm)}, ${round5(cleanTransform.offsetYCm)}, ${round5(cleanTransform.offsetZCm)}] (+X Fwd, +Y Right, +Z Up)`,
    '',
  ];

  let globalVertOffset = 1;
  for (const [objName, strandIndices] of buckets) {
    if (strandIndices.length === 0) continue;
    lines.push(`o ${objName}`);
    lines.push(`g ${objName}`);

    const polyLines: string[] = [];
    for (let i = 0; i < strandIndices.length; i++) {
      const s = strandIndices[i];
      const base = s * pointsPerStrand * 3;
      const vIndices = new Array<number>(pointsPerStrand);

      for (let p = 0; p < pointsPerStrand; p++) {
        const idx = base + p * 3;
        const [tx, ty, tz] = xf.transformPoint(
          cloud.positions[idx],
          cloud.positions[idx + 1],
          cloud.positions[idx + 2]
        );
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
 * that loads `<baseName>-groom-curves.json` into native **Blender Hair Curves (`bpy.data.hair_curves`)**,
 * writes UE5 Groom schema attributes (`groom_group_id` INT, `groom_guide` INT, `groom_width` FLOAT in UE5 cm,
 * `groom_color` FLOAT_COLOR, and `groom_root_uv` **FLOAT2**), enforces the selected `allowedGroups`
 * export filter, preserves the baked shared UE5 Export Transform (`scale` + `offsetCm`) identically
 * across render strands and simulation guides, and exports a clean curves-only `.abc` Alembic Groom asset.
 *
 * NOTE ON SURFACE REFERENCE:
 * If a MESH object is active in Blender when running the script, it assigns `curve_data.surface`
 * and `curve_data.surface_uv_map` (active UV layer name) as metadata references ONLY — it does NOT
 * snap/reproject 3D curve root positions onto that mesh or recompute `groom_root_uv` / `surface_uv_coordinate`.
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
   В координаты всех прядей и направляющих (\`groom_guide = 0/1\`) в JSON уже запечён общий экспортный трансформ UE5:
   ${xfSummary}.
2. ВАЖНО О ПРИВЯЗКЕ К МЕШУ:
   - Если перед запуском в сцене активен MESH-объект, скрипт выставляет ТОЛЬКО ссылки метаданных
     \`curve_data.surface\` и имя активного UV-слоя \`curve_data.surface_uv_map\`.
   - Скрипт НЕ пересчитывает и НЕ притягивает (no snap) 3D-позиции корней к поверхности меша и
     НЕ перепроецирует \`groom_root_uv\` / \`surface_uv_coordinate\` по UV-развёртке выбранного меша
     (\`groom_root_uv\` записывается как 2D-атрибут \`FLOAT2\` со сферическими UV головы из JSON).
   - Для реальной привязки кривых к деформации меша в Blender выровняйте грум и выполните
     Curves -> Snap / Attach Hair Curves to Surface; в Unreal Engine 5 привязка к скелетному мешу
     выполняется через создание ассета \`GroomBindingAsset\`.
3. Откройте вкладку Scripting в Blender -> Open -> выберите этот .py файл -> Run Script (Alt+P).
4. Скрипт отфильтрует выбранные группы экспорта (${allowedGroupNames}), создаст \`bpy.data.hair_curves\`,
   запишет атрибуты схемы UE5 Groom (\`groom_group_id\` INT, \`groom_guide\` INT, \`groom_width\` FLOAT в см,
   \`groom_color\` FLOAT_COLOR, \`groom_root_uv\` FLOAT2), снимет выделение со всех мешей/манекенов сцены
   и экспортирует только кривые волос в Alembic "${abcFilename}".

Импорт и привязка Alembic Groom в Unreal Engine 5 (MetaHuman):
- Перетащите "${abcFilename}" в Content Browser UE5 -> Groom Import Options:
  * Rotation: X = 90, Y = 0, Z = 0 (или X = -90, Z = 180 в зависимости от пресета сцены)
  * Scale: X = 1, Y = 1, Z = 1 (скрипт экспортирует в сантиметры UE5 с идентичным Direct .ABC масштабом и смещением)
- Создайте \`GroomBindingAsset\` (Target Skeletal Mesh = голова персонажа) и назначьте его в \`GroomComponent\`.`
    : `How to run in Blender 3.6 / 4.x+:
1. Place this script and the curve file "${jsonFilename}" in the same folder (or in Downloads).
   All render strands (\`groom_guide = 0\`) and simulation guides (\`groom_guide = 1\`) in the JSON
   already include the shared UE5 Export Transform:
   ${xfSummary}.
2. IMPORTANT — SURFACE REFERENCE vs. ACTUAL ROOT BINDING:
   - If a MESH object is active before running, the script ONLY sets metadata references
     \`curve_data.surface\` and \`curve_data.surface_uv_map\` (the mesh's active UV layer name).
   - It does NOT snap or reproject 3D curve root positions onto that mesh, and it does NOT recompute
     \`groom_root_uv\` or Blender's \`surface_uv_coordinate\` from the target mesh's UV layout
     (\`groom_root_uv\` is written as a 2D \`FLOAT2\` attribute containing the exported spherical head UVs).
   - For surface deformation attachment inside Blender, align the curves to your head mesh and run
     Curves -> Snap / Attach Hair Curves to Surface. In Unreal Engine 5, actual skeletal mesh binding
     is computed by creating a \`GroomBindingAsset\` targeting your character \`SkeletalMesh\`.
3. Open Blender's Scripting workspace -> Open -> select this .py file -> press Run Script (Alt+P).
4. The script filters the selected export groups (${allowedGroupNames}), creates \`bpy.data.hair_curves\`,
   writes UE5 Groom attributes (\`groom_group_id\` INT, \`groom_guide\` INT, \`groom_width\` FLOAT in cm,
   \`groom_color\` FLOAT_COLOR, \`groom_root_uv\` FLOAT2), deselects all scene meshes/mannequins,
   and exports curves-only Alembic "${abcFilename}".

Unreal Engine 5 (MetaHuman) Alembic Groom import & binding:
- Drag "${abcFilename}" into UE5 Content Browser -> Groom Import Options:
  * Rotation: X = 90, Y = 0, Z = 0 (or X = -90, Z = 180 depending on scene preset)
  * Scale: X = 1, Y = 1, Z = 1 (script exports into UE5 centimeters matching Direct .ABC scale & offset)
- Create a \`GroomBindingAsset\` (Target Skeletal Mesh = your character head) -> assign to \`GroomComponent\`.`;

  const notFoundMsg = isRu
    ? `Не найден файл {JSON_FILENAME}. Положите его в одну папку с .blend файлом или в Загрузки (Downloads).`
    : `File {JSON_FILENAME} not found. Place it next to the .blend file or in Downloads.`;
  const emptyMsg = isRu
    ? 'Mesh2Hair: нет прядей для выбранного фильтра групп экспорта.'
    : 'Mesh2Hair: no strands matched ALLOWED_GROOM_GROUPS.';
  const importedMsg = isRu
    ? 'Mesh2Hair: импортировано {len(strands)} кривых (группы {sorted(allowed_groups)}, UE5 трансформ {xf_info}) в Blender Hair Curves.'
    : 'Mesh2Hair: imported {len(strands)} curves (groups {sorted(allowed_groups)}, UE5 transform {xf_info}) into Blender Hair Curves.';
  const exportedMsg = isRu
    ? 'Mesh2Hair: готовый UE5 / MetaHuman Groom Alembic (только кривые) сохранён в: {abc_path}'
    : 'Mesh2Hair: UE5 / MetaHuman Groom Alembic (curves only) saved to: {abc_path}';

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
    # Check next to opened script text block, next to current .blend file, or Downloads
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


def resolve_alembic_scale_to_ue5_cm(doc):
    coord_space = doc.get("coordinateSpace")
    if coord_space == "ue5MetaHumanCentimeters":
        return 1.0
    if coord_space == "blenderZUpMeters":
        return 100.0
    unit_to_m = float(doc.get("unitScaleToMeters", 1.0))
    return unit_to_m * 100.0 if unit_to_m > 0 else 100.0


def build_hair_curves_object(obj_name, entries, pts_per_strand, width_to_cm=1.0, target_head_obj=None):
    curve_data = bpy.data.hair_curves.new(name=obj_name)
    strand_count = len(entries)
    curve_data.add_curves([pts_per_strand] * strand_count)

    flat_co = []
    flat_radius = []
    flat_width = []
    group_ids = []
    guide_flags = []
    root_uvs = []
    root_colors = []

    for s in entries:
        pts = s["points"]
        flat_co.extend(pts)
        w = float(s.get("groom_width", 0.00035))
        for p in range(pts_per_strand):
            t = p / max(1, pts_per_strand - 1)
            taper = max(0.10, (1.0 - t) ** 0.68)
            pw = w * taper
            # Custom attribute groom_width is NOT scaled by Blender's alembic_export global_scale,
            # so store it directly in UE5 centimeters while radius stays in Blender scene units.
            flat_width.append(pw * width_to_cm)
            flat_radius.append(pw * 0.5)

        group_ids.append(int(s.get("groom_group_id", 0)))
        guide_flags.append(int(s.get("groom_guide", 0)))
        uv = s.get("groom_root_uv", [0.5, 0.5])
        root_uvs.extend([float(uv[0]), float(uv[1])])
        col = s.get("rootColorLinear", [0.18, 0.11, 0.07])
        root_colors.extend([float(col[0]), float(col[1]), float(col[2]), 1.0])

    curve_data.points.foreach_set("position", flat_co)
    curve_data.points.foreach_set("radius", flat_radius)

    # Unreal Engine 5 / MetaHuman Groom Schema Attributes
    attr_group = curve_data.attributes.new(name="groom_group_id", type="INT", domain="CURVE")
    attr_group.data.foreach_set("value", group_ids)

    attr_guide = curve_data.attributes.new(name="groom_guide", type="INT", domain="CURVE")
    attr_guide.data.foreach_set("value", guide_flags)

    # 2D UV attribute on CURVE domain (FLOAT2 -> [u, v], NOT 3D FLOAT_VECTOR)
    attr_uv = curve_data.attributes.new(name="groom_root_uv", type="FLOAT2", domain="CURVE")
    attr_uv.data.foreach_set("vector", root_uvs)

    attr_width = curve_data.attributes.new(name="groom_width", type="FLOAT", domain="POINT")
    attr_width.data.foreach_set("value", flat_width)

    attr_col = curve_data.attributes.new(name="groom_color", type="FLOAT_COLOR", domain="CURVE")
    attr_col.data.foreach_set("color", root_colors)

    obj = bpy.data.objects.new(obj_name, curve_data)
    bpy.context.collection.objects.link(obj)

    if target_head_obj is not None and target_head_obj.type == "MESH":
        # Metadata reference ONLY: sets curve_data.surface and active UV map name.
        # Does NOT snap/reproject 3D root positions or recompute groom_root_uv / surface_uv_coordinate.
        curve_data.surface = target_head_obj
        if target_head_obj.data.uv_layers:
            active_uv = target_head_obj.data.uv_layers.active or target_head_obj.data.uv_layers[0]
            curve_data.surface_uv_map = active_uv.name

    return obj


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

    alembic_scale = resolve_alembic_scale_to_ue5_cm(doc)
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

    created_objs = []
    if CREATE_UNIFIED_GROOM_FOR_UE5:
        # Single unified Hair Curves asset containing only the filtered groom_group_id groups & groom_guide (0/1)
        obj = build_hair_curves_object(
            "MetaHuman_Groom_Unified",
            strands,
            pts_per_strand,
            width_to_cm=alembic_scale,
            target_head_obj=target_head,
        )
        created_objs.append(obj)
    else:
        by_group = {}
        for s in strands:
            gid = int(s.get("groom_group_id", 0))
            by_group.setdefault(gid, []).append(s)
        names = {0: "head_hair", 1: "mustache", 2: "beard", 3: "stubble", 4: "eyebrows"}
        for gid, group_strands in sorted(by_group.items()):
            obj = build_hair_curves_object(
                f"Groom_{names.get(gid, gid)}",
                group_strands,
                pts_per_strand,
                width_to_cm=alembic_scale,
                target_head_obj=target_head,
            )
            created_objs.append(obj)

    # Explicitly deselect every existing scene object (e.g. head/mannequin meshes) so only Hair Curves export
    for existing_obj in bpy.context.view_layer.objects:
        existing_obj.select_set(False)
    for o in created_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = created_objs[0]

    print(f${JSON.stringify(importedMsg)})

    if EXPORT_ALEMBIC_AUTOMATICALLY:
        abc_path = os.path.join(os.path.dirname(json_path), ABC_FILENAME)
        bpy.ops.wm.alembic_export(
            filepath=abc_path,
            selected=True,
            curves_as_mesh=False,
            export_hair=True,
            export_custom_properties=True,
            global_scale=alembic_scale,
        )
        print(f${JSON.stringify(exportedMsg)})


if __name__ == "__main__":
    main()
`;
}
