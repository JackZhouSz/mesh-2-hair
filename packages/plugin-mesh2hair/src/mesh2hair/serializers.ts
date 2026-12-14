import { getGroomGroupWidthScale } from './stages/5_geometryBuilder';
import type {
  AnalyzedSurface,
  GroomCoordinateSpace,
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

export interface SerializedStrandEntry {
  /** Unreal Engine / MetaHuman groom_group_id: 0=head_hair, 1=mustache, 2=beard, 3=stubble, 4=eyebrows */
  groom_group_id: number;
  /** Unreal Engine / MetaHuman groom_guide: 1 = simulation guide curve, 0 = render strand */
  groom_guide: number;
  /** Physical root fiber width in target coordinate units */
  groom_width: number;
  clumpId: number;
  /** Approximated spherical head root UV [u, v] for UE5 Groom root binding */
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

/**
 * Calibrates normalized bust coordinates into real-world human head dimensions
 * (~7.4 cm forehead-hairline-to-nose-tip `faceUnit`, ~23.5 cm full head height)
 * and converts axis conventions for Blender 4.x (`Z-up, -Y forward, Meters`)
 * or Unreal Engine 5 / MetaHuman (`Z-up, Centimeters`).
 */
export function createCoordinateTransformer(
  coordinateSpace: GroomCoordinateSpace,
  volume?: SegmentedHairVolume | null
): {
  transformPoint: (x: number, y: number, z: number) => [number, number, number];
  transformVector: (vx: number, vy: number, vz: number) => [number, number, number];
  lengthScale: number;
  unitScaleToMeters: number;
  computeSphericalRootUV: (x: number, y: number, z: number) => [number, number];
} {
  const faceUnit = volume ? Math.max(0.16, volume.semantics.faceUnit) : 0.42;
  const metersPerNormalizedUnit = 0.074 / faceUnit;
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
    const v = 0.5 + Math.asin( Math.max(-1, Math.min(1, dy / r)) ) / Math.PI;
    return [round5(u), round5(v)];
  };

  if (coordinateSpace === 'threeYUpNormalized') {
    return {
      transformPoint: (x, y, z) => [round5(x), round5(y), round5(z)],
      transformVector: (vx, vy, vz) => [round5(vx), round5(vy), round5(vz)],
      lengthScale: 1.0,
      unitScaleToMeters: metersPerNormalizedUnit,
      computeSphericalRootUV,
    };
  }

  // Real-world standing MetaHuman head base elevation (~1.50 m neck pivot)
  const standingNeckElevationMeters = 1.5;
  const mult =
    coordinateSpace === 'ue5MetaHumanCentimeters'
      ? metersPerNormalizedUnit * 100
      : metersPerNormalizedUnit;
  const zOffset =
    coordinateSpace === 'ue5MetaHumanCentimeters'
      ? standingNeckElevationMeters * 100
      : standingNeckElevationMeters;

  return {
    // Three.js (+X right, +Y up, +Z forward) -> Blender/UE Z-up (+X right, -Y forward in Blender Front View, +Z up)
    transformPoint: (x, y, z) => [
      round5((x - pivotX) * mult),
      round5(-(z - pivotZ) * mult),
      round5((y - pivotY) * mult + zOffset),
    ],
    transformVector: (vx, vy, vz) => [
      round5(vx),
      round5(-vz),
      round5(vy),
    ],
    lengthScale: mult,
    unitScaleToMeters:
      coordinateSpace === 'ue5MetaHumanCentimeters' ? 0.01 : 1.0,
    computeSphericalRootUV,
  };
}

/**
 * Serializes a headless TracedStrandCloud into `mesh2hair.curves.v3` JSON
 * with all 5 UE5/MetaHuman `groom_group_id` groups, `groom_guide`, `groom_width`, and `groom_root_uv`.
 */
export function serializeStrandCloudToJSON(
  cloud: TracedStrandCloud,
  surface?: AnalyzedSurface | null,
  maxStrands = 20000,
  volume?: SegmentedHairVolume | null,
  coordinateSpace: GroomCoordinateSpace = 'blenderZUpMeters',
  baseStrandWidth = 0.0022
): SerializedHairCurveDocument {
  const total = cloud.strandCount;
  const ptsCount = cloud.pointsPerStrand;
  const stride = total > maxStrands ? Math.ceil(total / maxStrands) : 1;
  const xf = createCoordinateTransformer(coordinateSpace, volume);

  const strands: SerializedStrandEntry[] = [];
  const groupCounts = [0, 0, 0, 0, 0];
  const guideCounts = [0, 0, 0, 0, 0];

  const activeMask = cloud.strandActive;
  for (let s = 0; s < total; s += stride) {
    if (activeMask && activeMask[s] === 0) continue;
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

    // Physical fiber diameter for Blender Hair Curves / UE5 Groom (e.g. ~0.12 mm - 0.85 mm in meters)
    const groupBaseWidth = groupId === 0 ? baseStrandWidth : 0.0042;
    const strandWidthMult = cloud.strandWidthScales?.[s] ?? 1.0;
    const physicalWidth = round5(
      Math.max(
        0.00009,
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
    strandCount: total,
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
 * cleanly separated into named objects (`o groom_head_hair_strands`, `o groom_head_hair_guides`,
 * `o groom_mustache`, `o groom_beard`, `o groom_stubble`, `o groom_eyebrows`).
 *
 * Imports natively into Blender (`File -> Import -> Wavefront (.obj)` -> `Object -> Convert -> Curve`),
 * Houdini, Maya, and Cinema 4D with zero plugins!
 */
export function serializeStrandCloudToBlenderOBJ(
  cloud: TracedStrandCloud,
  volume?: SegmentedHairVolume | null,
  coordinateSpace: GroomCoordinateSpace = 'blenderZUpMeters',
  sourceName = 'model'
): string {
  const { strandCount, pointsPerStrand } = cloud;
  const xf = createCoordinateTransformer(coordinateSpace, volume);

  // Partition strand indices by (groupId, isGuide) so Blender receives organized objects
  const buckets = new Map<string, number[]>();
  const activeMask = cloud.strandActive;
  for (let s = 0; s < strandCount; s++) {
    if (activeMask && activeMask[s] === 0) continue;
    const gid = cloud.strandGroupIds[s] ?? 0;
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

  const lines: string[] = [
    '# Mesh2Hair — Standard Blender / DCC Polyline Hair Curves (.OBJ)',
    `# Source: ${sourceName} | Strands: ${strandCount} | Points/Strand: ${pointsPerStrand}`,
    `# Coordinate Space: ${coordinateSpace} (Blender: File -> Import -> Wavefront .obj, Forward: -Y, Up: Z, then Object -> Convert -> Curve)`,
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
 * Generates a complete, self-documented Blender 3.6 / 4.x Python script (`import_groom_to_metahuman.py`)
 * that loads `<baseName>-groom-curves.json` into native **Blender Hair Curves (`bpy.data.hair_curves`)**,
 * assigns Unreal Engine 5 / MetaHuman Groom attributes (`groom_group_id`, `groom_guide`, `groom_width`,
 * `groom_color`, `groom_root_uv`), optionally snaps/attaches to a selected MetaHuman head mesh,
 * and exports a UE5-ready `.abc` Alembic Groom asset!
 */
export function buildBlenderMetaHumanPythonScript(
  jsonFilename: string,
  abcFilename: string,
  locale: 'en' | 'ru' = 'en'
): string {
  const isRu = locale === 'ru';
  const headerDoc = isRu
    ? `Инструкция по запуску в Blender 3.6 / 4.x:
1. Скачайте рядом в одну папку этот скрипт и файл кривых "${jsonFilename}".
2. (Опционально) Импортируйте в сцену голову MetaHuman (например, head_lod0_mesh) и выделите её,
   чтобы скрипт автоматически привязал surface_mesh и UV-карту корней.
3. Откройте вкладку Scripting в Blender -> Open -> выберите этот .py файл -> нажмите Run Script (Alt+P).
4. Скрипт создаст нативные объекты Blender Hair Curves по семантическим группам
   (head_hair, mustache, beard, stubble, eyebrows), запишет атрибуты схемы UE5 Groom
   (groom_group_id, groom_guide, groom_width, groom_color, groom_root_uv)
   и сразу экспортирует готовый Alembic "${abcFilename}" для импорта в Unreal Engine 5!

Настройки импорта Alembic Groom в Unreal Engine 5 (MetaHuman):
- Перетащите "${abcFilename}" в Content Browser UE5 -> откроется Groom Import Options:
  * Rotation: X = 90, Y = 0, Z = 0 (или X = -90, Z = 180 в зависимости от пресета сцены)
  * Scale: X = 100, Y = 100, Z = 100 (если экспорт из Blender в метрах)
- Создайте GroomBindingAsset: Target Skeletal Mesh = ваша голова MetaHuman -> прикрепите GroomComponent.`
    : `How to run in Blender 3.6 / 4.x:
1. Place this script and the curve file "${jsonFilename}" in the same folder.
2. (Optional) Import your MetaHuman head mesh into the scene (e.g. head_lod0_mesh) and select it
   so the script automatically binds surface_mesh and root UV maps.
3. Open Blender's Scripting workspace -> Open -> select this .py file -> press Run Script (Alt+P).
4. The script creates native Blender Hair Curves objects across semantic groups
   (head_hair, mustache, beard, stubble, eyebrows), writes UE5 Groom schema attributes
   (groom_group_id, groom_guide, groom_width, groom_color, groom_root_uv),
   and automatically exports "${abcFilename}" ready for Unreal Engine 5!

Unreal Engine 5 (MetaHuman) Alembic Groom import settings:
- Drag "${abcFilename}" into UE5 Content Browser -> Groom Import Options:
  * Rotation: X = 90, Y = 0, Z = 0 (or X = -90, Z = 180 depending on scene preset)
  * Scale: X = 100, Y = 100, Z = 100 (when exported from Blender in meters)
- Create a GroomBindingAsset: Target Skeletal Mesh = your MetaHuman head -> attach GroomComponent.`;

  const notFoundMsg = isRu
    ? `Не найден файл {JSON_FILENAME}. Положите его в одну папку с .blend файлом или в Загрузки (Downloads).`
    : `File {JSON_FILENAME} not found. Place it next to the .blend file or in Downloads.`;
  const emptyMsg = isRu
    ? 'Mesh2Hair: пустой список прядей.'
    : 'Mesh2Hair: empty strand list.';
  const importedMsg = isRu
    ? 'Mesh2Hair: импортировано {len(strands)} кривых в Blender Hair Curves.'
    : 'Mesh2Hair: imported {len(strands)} curves into Blender Hair Curves.';
  const exportedMsg = isRu
    ? 'Mesh2Hair: готовый UE5 / MetaHuman Groom Alembic сохранён в: {abc_path}'
    : 'Mesh2Hair: UE5 / MetaHuman Groom Alembic saved to: {abc_path}';

  return `"""
Mesh2Hair -> Blender 4.x Native Hair Curves -> Unreal Engine 5 / MetaHuman Groom (.abc)
========================================================================================
${headerDoc}
"""

import bpy
import json
import os
from mathutils import Vector

JSON_FILENAME = ${JSON.stringify(jsonFilename)}
ABC_FILENAME = ${JSON.stringify(abcFilename)}
EXPORT_ALEMBIC_AUTOMATICALLY = True
CREATE_UNIFIED_GROOM_FOR_UE5 = True


def resolve_input_json_path():
    # Check next to current .blend file, next to opened script text block, or Downloads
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


def build_hair_curves_object(obj_name, entries, pts_per_strand, target_head_obj=None):
    curve_data = bpy.data.hair_curves.new(name=obj_name)
    strand_count = len(entries)
    curve_data.add_curves([pts_per_strand] * strand_count)

    flat_co = []
    flat_radius = []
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
            taper = max(0.08, (1.0 - t) ** 0.68)
            flat_radius.append(w * 0.5 * taper)

        group_ids.append(int(s.get("groom_group_id", 0)))
        guide_flags.append(int(s.get("groom_guide", 0)))
        uv = s.get("groom_root_uv", [0.5, 0.5])
        root_uvs.extend([float(uv[0]), float(uv[1]), 0.0])
        col = s.get("rootColorLinear", [0.18, 0.11, 0.07])
        root_colors.extend([float(col[0]), float(col[1]), float(col[2]), 1.0])

    curve_data.points.foreach_set("position", flat_co)
    curve_data.points.foreach_set("radius", flat_radius)

    # Unreal Engine 5 / MetaHuman Groom Schema Attributes on CURVE domain
    attr_group = curve_data.attributes.new(name="groom_group_id", type="INT", domain="CURVE")
    attr_group.data.foreach_set("value", group_ids)

    attr_guide = curve_data.attributes.new(name="groom_guide", type="INT", domain="CURVE")
    attr_guide.data.foreach_set("value", guide_flags)

    attr_uv = curve_data.attributes.new(name="groom_root_uv", type="FLOAT_VECTOR", domain="CURVE")
    attr_uv.data.foreach_set("vector", root_uvs)

    attr_col = curve_data.attributes.new(name="groom_color", type="FLOAT_COLOR", domain="CURVE")
    attr_col.data.foreach_set("color", root_colors)

    obj = bpy.data.objects.new(obj_name, curve_data)
    bpy.context.collection.objects.link(obj)

    if target_head_obj is not None and target_head_obj.type == "MESH":
        curve_data.surface = target_head_obj
        if target_head_obj.data.uv_layers:
            curve_data.surface_uv_map = target_head_obj.data.uv_layers.active.name

    return obj


def main():
    json_path = resolve_input_json_path()
    with open(json_path, "r", encoding="utf-8") as f:
        doc = json.load(f)

    strands = doc.get("strands", [])
    pts_per_strand = int(doc.get("pointsPerStrand", 14))
    if not strands:
        print(${JSON.stringify(emptyMsg)})
        return

    target_head = bpy.context.active_object if (
        bpy.context.active_object and bpy.context.active_object.type == "MESH"
    ) else None

    created_objs = []
    if CREATE_UNIFIED_GROOM_FOR_UE5:
        # Single unified Hair Curves asset containing all groom_group_id (0..4) & groom_guide (0/1)
        obj = build_hair_curves_object("MetaHuman_Groom_Unified", strands, pts_per_strand, target_head)
        created_objs.append(obj)
    else:
        by_group = {}
        for s in strands:
            gid = int(s.get("groom_group_id", 0))
            by_group.setdefault(gid, []).append(s)
        names = {0: "head_hair", 1: "mustache", 2: "beard", 3: "stubble", 4: "eyebrows"}
        for gid, group_strands in sorted(by_group.items()):
            obj = build_hair_curves_object(f"Groom_{names.get(gid, gid)}", group_strands, pts_per_strand, target_head)
            created_objs.append(obj)

    bpy.ops.object.select_all(action="DESELECT")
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
            global_scale=100.0 if doc.get("coordinateSpace") == "blenderZUpMeters" else 1.0,
        )
        print(f${JSON.stringify(exportedMsg)})


if __name__ == "__main__":
    main()
`;
}
