// Run with `bun test` from the workspace root.
import { equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  Mesh2HairPipeline,
  buildUnifiedGroomExportPayload,
  createDefaultPipelineConfig,
  createGroomExportFilter,
  inspectAlembicGroomArchive,
  serializeStrandCloudToAlembicBytes,
} from '../src/mesh2hair';

/**
 * Builds a deterministic chroma-keyed portrait bust reproducing the `Tripo-raw-head-hair-beard` case:
 * - Bright chroma-green skin head, nose (+Z forward), left/right ears, and neck
 * - Authored warm chestnut scalp hair cap + locks (`groupId = 0`)
 * - Authored dark mustache (`groupId = 1`) and beard (`groupId = 2`)
 */
function buildChromaKeyedHeadHairBeardBust(): {
  group: THREE.Group;
  dispose: () => void;
} {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];

  const addPart = (
    geo: THREE.BufferGeometry,
    colorHex: number,
    pos: [number, number, number],
    scale: [number, number, number] = [1, 1, 1]
  ) => {
    const g = geo.clone();
    g.scale(scale[0], scale[1], scale[2]);
    g.translate(pos[0], pos[1], pos[2]);
    g.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      roughness: 0.7,
    });
    const mesh = new THREE.Mesh(g, mat);
    group.add(mesh);
    disposables.push(g, mat);
  };

  // Chroma-key green skin cranium, neck, nose (+Z), and ears (+/-X)
  const CHROMA_GREEN = 0x16e038;
  addPart(
    new THREE.SphereGeometry(0.11, 32, 24),
    CHROMA_GREEN,
    [0, 1.62, 0],
    [0.92, 1.12, 1.0]
  );
  addPart(
    new THREE.CylinderGeometry(0.052, 0.062, 0.16, 20, 4),
    CHROMA_GREEN,
    [0, 1.45, -0.015]
  );
  addPart(
    new THREE.ConeGeometry(0.02, 0.042, 12),
    CHROMA_GREEN,
    [0, 1.6, 0.118],
    [0.85, 1.0, 1.15]
  );
  addPart(
    new THREE.SphereGeometry(0.022, 12, 10),
    CHROMA_GREEN,
    [-0.104, 1.605, -0.01],
    [0.45, 1.1, 0.7]
  );
  addPart(
    new THREE.SphereGeometry(0.022, 12, 10),
    CHROMA_GREEN,
    [0.104, 1.605, -0.01],
    [0.45, 1.1, 0.7]
  );

  // Authored warm chestnut scalp hair shell covering crown, temples (above ears), and back nape, leaving forehead exposed
  const scalpGeo = new THREE.SphereGeometry(
    0.118,
    36,
    28,
    0,
    Math.PI * 2,
    0,
    Math.PI * 0.68
  );
  const sPos = scalpGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < sPos.count; i++) {
    const vx = sPos.getX(i) * 0.94;
    let vy = sPos.getY(i) * 1.13;
    const vz = sPos.getZ(i) * 1.02;
    // Raise anterior forehead hairline so forehead skin stays green & uncovered, while nape extends lower in back
    if (vz > 0.03 && vy < 0.055) {
      vy = 0.055 + (vy - 0.055) * 0.2;
    }
    // Arch cleanly above the left/right ears
    if (Math.abs(vx) > 0.088 && Math.abs(vz + 0.01) < 0.042 && vy < 0.02) {
      vy = 0.022;
    }
    sPos.setXYZ(i, vx, vy + 1.625, vz - 0.006);
  }
  scalpGeo.computeVertexNormals();
  const scalpMat = new THREE.MeshStandardMaterial({
    color: 0x7c3f1c, // warm chestnut brown (R > G > B)
    roughness: 0.55,
  });
  group.add(new THREE.Mesh(scalpGeo, scalpMat));
  disposables.push(scalpGeo, scalpMat);

  // Authored dark espresso mustache & beard volumes (must be excluded by `scalpOnly`)
  addPart(
    new THREE.BoxGeometry(0.064, 0.018, 0.026, 8, 3, 3),
    0x241710,
    [0, 1.568, 0.102]
  );
  addPart(
    new THREE.SphereGeometry(0.068, 20, 14),
    0x22150f,
    [0, 1.515, 0.058],
    [1.05, 0.72, 0.95]
  );

  group.updateMatrixWorld(true);

  return {
    group,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Simulates the exact coordinate decoding + Alembic pre-compensation + Blender C++ `copy_yup_from_zup`
 * executed by `buildBlenderMetaHumanPythonScript` (`import_<model>_to_metahuman.py`).
 */
function simulateBlenderScriptPointExport(
  px: number,
  py: number,
  pz: number,
  coordSpace: string,
  unitScaleToMeters: number
): {
  uprightBlenderM: [number, number, number];
  exportedAlembicCm: [number, number, number];
} {
  let uprightBl: [number, number, number];
  let ue5Cm: [number, number, number];

  if (coordSpace === 'ue5MetaHumanCentimeters') {
    uprightBl = [-py * 0.01, -px * 0.01, pz * 0.01];
    ue5Cm = [px, py, pz];
  } else if (coordSpace === 'blenderZUpMeters') {
    uprightBl = [px, py, pz];
    ue5Cm = [-py * 100.0, -px * 100.0, pz * 100.0];
  } else {
    const s = unitScaleToMeters > 0 ? unitScaleToMeters : 1.0;
    uprightBl = [px * s, -pz * s, py * s];
    ue5Cm = [pz * s * 100.0, -px * s * 100.0, py * s * 100.0];
  }

  // Script pre-compensates in float32 Blender `position` buffer: (ue_x, -ue_z, ue_y)
  const precompX = Math.fround(ue5Cm[0]);
  const precompY = Math.fround(-ue5Cm[2]);
  const precompZ = Math.fround(ue5Cm[1]);

  // Blender C++ `AbcCurveWriter` (`copy_yup_from_zup`) writes `(x, z, -y)` to Ogawa `.abc`
  const abcX = precompX;
  const abcY = precompZ;
  const abcZ = Math.fround(-precompY === 0 ? 0 : -precompY);

  return {
    uprightBlenderM: uprightBl,
    exportedAlembicCm: [abcX, abcY, abcZ],
  };
}

test(
  'Unified UE5 Groom export contract: zero lost visible curves and exact coordinate/attribute parity between Direct .ABC and Blender Bundle',
  { timeout: 20000 },
  () => {
  const bust = buildChromaKeyedHeadHairBeardBust();
  const cfg = createDefaultPipelineConfig();
  cfg.trace.strandCount = 1800;
  cfg.trace.segments = 20; // 21 points per curve
  const pipeline = new Mesh2HairPipeline();
  pipeline.setSource(bust.group, 'tripo_head_hair_beard');
  const out = pipeline.run(cfg);

  try {
    const cloud = out.strands;
    const P = cloud.pointsPerStrand;
    equal(P, 21);

    // Count active scalp (`groupId === 0`) vs facial (`groupId > 0`) strands in generated cloud
    let activeScalpStrands = 0;
    let activeFacialStrands = 0;
    for (let s = 0; s < cloud.strandCount; s++) {
      if (cloud.strandActive && cloud.strandActive[s] === 0) continue;
      if ((cloud.strandGroupIds[s] ?? 0) === 0) activeScalpStrands++;
      else activeFacialStrands++;
    }
    ok(
      activeScalpStrands > 800,
      `expected substantial active scalp strands, got ${activeScalpStrands}`
    );
    ok(
      activeFacialStrands > 0,
      'expected facial hair strands on bust so scalpOnly filter exclusion is exercised'
    );

    const scalpOnlyFilter = createGroomExportFilter('scalpOnly');

    // 1. Direct Unreal Groom (.ABC) binary Ogawa archive
    const abcBytes = serializeStrandCloudToAlembicBytes(cloud, {
      coordinateSpace: 'ue5MetaHumanCentimeters',
      volume: out.volume,
      allowedGroups: scalpOnlyFilter,
      baseStrandWidth: cfg.geometry.strandWidth,
      facialStrandWidth: cfg.geometry.facialStrandWidth,
      tipTaperPower: cfg.geometry.tipTaperPower,
    });
    const parsedAbc = inspectAlembicGroomArchive(abcBytes);
    ok(
      parsedAbc.objects.Guides !== undefined,
      'Direct .ABC must contain Guides object'
    );
    ok(
      parsedAbc.objects.RenderStrands !== undefined,
      'Direct .ABC must contain RenderStrands object'
    );

    const abcGuides = parsedAbc.objects.Guides;
    const abcRender = parsedAbc.objects.RenderStrands;

    // CRITICAL INVARIANT: 100% of active scalp strands remain visible (`groom_guide = 0`),
    // and `groom_guide = 1` guides are emitted as SEPARATE copies (zero lost visible curves!)
    equal(
      abcRender.nVertices.length,
      activeScalpStrands,
      'Direct .ABC RenderStrands must preserve 100% of active scalp curves without losing guides'
    );
    ok(
      abcGuides.nVertices.length >= 20,
      `Direct .ABC must emit separate simulation guide copies, got ${abcGuides.nVertices.length}`
    );

    for (let i = 0; i < abcRender.groomGuide.length; i++) {
      equal(abcRender.groomGuide[i], 0, 'RenderStrands must have groom_guide = 0');
      equal(abcRender.groomGroupId[i], 0, 'scalpOnly must emit only group 0');
    }
    for (let i = 0; i < abcGuides.groomGuide.length; i++) {
      equal(abcGuides.groomGuide[i], 1, 'Guides must have groom_guide = 1');
      equal(abcGuides.groomGroupId[i], 0, 'scalpOnly guides must emit only group 0');
    }

    // FLOAT2 `groom_root_uv` verification
    equal(abcRender.groomRootUvExtent, 2, 'RenderStrands groom_root_uv must be FLOAT2');
    equal(abcGuides.groomRootUvExtent, 2, 'Guides groom_root_uv must be FLOAT2');
    equal(abcRender.groomRootUv.length, activeScalpStrands * 2);
    equal(abcGuides.groomRootUv.length, abcGuides.nVertices.length * 2);

    // Physical `groom_width` (`cm`, never 12.5x ribbon width) and authored chestnut `groom_color`
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let v = 0; v < abcRender.groomWidth.length; v++) {
      const wCm = abcRender.groomWidth[v];
      ok(
        wCm >= 0.00039 && wCm <= 0.035,
        `exported groom_width[${v}] out of physical range: ${wCm} cm`
      );
      sumR += abcRender.groomColor[v * 3];
      sumG += abcRender.groomColor[v * 3 + 1];
      sumB += abcRender.groomColor[v * 3 + 2];
    }
    ok(
      sumR > sumG && sumG > sumB && sumR > 0,
      `expected warm chestnut authored groom_color (R > G > B), got (${sumR}, ${sumG}, ${sumB})`
    );

    // Verify generated Blender Python script carries FLOAT2 UV, upright restore, and pre-compensated ABC export
    const pyScript = pipeline.exportBlenderMetaHumanScript(
      'tripo-scalp-only-groom-curves.json',
      'tripo-scalp-only-metahuman-groom.abc',
      'en',
      scalpOnlyFilter
    );
    ok(
      pyScript.includes('"FLOAT2"'),
      'Blender Python script must write FLOAT2 groom_root_uv'
    );
    ok(
      !pyScript.includes('"FLOAT_VECTOR"'),
      'Blender Python script must not write FLOAT_VECTOR UV'
    );
    ok(
      pyScript.includes('abc_precomp_co'),
      'Blender Python script must pre-compensate Alembic axes'
    );
    ok(
      pyScript.includes('upright_bl_co'),
      'Blender Python script must keep Blender object upright'
    );

    // 2. Verify point-for-point parity across BOTH JSON coordinate modes (`ue5MetaHumanCentimeters` & `blenderZUpMeters`)
    for (const jsonSpace of [
      'ue5MetaHumanCentimeters',
      'blenderZUpMeters',
    ] as const) {
      const doc = pipeline.exportCurvesJSON(
        100000,
        jsonSpace,
        cfg.geometry.strandWidth,
        scalpOnlyFilter,
        null,
        cfg.geometry.facialStrandWidth,
        cfg.geometry.tipTaperPower
      );
      equal(doc.renderStrandCount, activeScalpStrands);
      equal(doc.guideStrandCount, abcGuides.nVertices.length);
      equal(
        doc.strands.length,
        abcGuides.nVertices.length + abcRender.nVertices.length
      );

      let maxCoordDiffCm = 0;
      let minBlenderZ = Infinity;
      let maxBlenderZ = -Infinity;

      // Guides come first in `doc.strands`, followed by RenderStrands
      const nGuides = abcGuides.nVertices.length;
      for (let c = 0; c < doc.strands.length; c++) {
        const entry = doc.strands[c];
        const isGuideEntry = c < nGuides;
        equal(entry.groom_guide, isGuideEntry ? 1 : 0);
        equal(entry.groom_group_id, 0);
        equal(entry.groom_root_uv.length, 2);

        const targetPositions = isGuideEntry
          ? abcGuides.positions
          : abcRender.positions;
        const localCurveIdx = isGuideEntry ? c : c - nGuides;

        for (let p = 0; p < P; p++) {
          const j3 = p * 3;
          const sim = simulateBlenderScriptPointExport(
            entry.points[j3],
            entry.points[j3 + 1],
            entry.points[j3 + 2],
            doc.coordinateSpace,
            doc.unitScaleToMeters
          );

          if (sim.uprightBlenderM[2] < minBlenderZ) {
            minBlenderZ = sim.uprightBlenderM[2];
          }
          if (sim.uprightBlenderM[2] > maxBlenderZ) {
            maxBlenderZ = sim.uprightBlenderM[2];
          }

          const a3 = (localCurveIdx * P + p) * 3;
          const dx = Math.abs(sim.exportedAlembicCm[0] - targetPositions[a3]);
          const dy = Math.abs(
            sim.exportedAlembicCm[1] - targetPositions[a3 + 1]
          );
          const dz = Math.abs(
            sim.exportedAlembicCm[2] - targetPositions[a3 + 2]
          );
          maxCoordDiffCm = Math.max(maxCoordDiffCm, dx, dy, dz);
        }
      }

      // Upright Blender Hair Curves object sits upright in meters (~1.45 m .. ~1.85 m along +Z)
      ok(
        minBlenderZ > 1.25 && maxBlenderZ < 2.05 && maxBlenderZ > minBlenderZ + 0.08,
        `Blender Hair Curves object must remain upright in meters (+Z), got Z=[${minBlenderZ}, ${maxBlenderZ}]`
      );

      const tolCm = jsonSpace === 'ue5MetaHumanCentimeters' ? 1e-6 : 1e-4;
      ok(
        maxCoordDiffCm <= tolCm,
        `Direct .ABC vs Blender Bundle (${jsonSpace}) coordinate mismatch: maxDiff=${maxCoordDiffCm} cm > ${tolCm} cm`
      );
    }
  } finally {
    out.hairGeometry.dispose();
    out.mannequinGeometry.dispose();
    bust.dispose();
  }
  }
);

test(
  'Short scalp coverage under-layer (< 2 cm) preserves long lock silhouette, excludes forehead/ears/face, and renders physical caliber in preview',
  { timeout: 20000 },
  () => {
  const bust = buildChromaKeyedHeadHairBeardBust();
  const scalpOnlyFilter = createGroomExportFilter('scalpOnly');

  const cfgNoUnderlayer = createDefaultPipelineConfig();
  cfgNoUnderlayer.trace.strandCount = 1100;
  cfgNoUnderlayer.trace.segments = 16;
  cfgNoUnderlayer.trace.scalpUnderlayerRatio = 0;

  const cfgWithUnderlayer = createDefaultPipelineConfig();
  cfgWithUnderlayer.trace.strandCount = 1100;
  cfgWithUnderlayer.trace.segments = 16;
  cfgWithUnderlayer.trace.scalpUnderlayerRatio = 0.52;

  const pipeBase = new Mesh2HairPipeline();
  pipeBase.setSource(bust.group, 'tripo_base');
  const outBase = pipeBase.run(cfgNoUnderlayer);

  const pipeCovered = new Mesh2HairPipeline();
  pipeCovered.setSource(bust.group, 'tripo_covered');
  const outCovered = pipeCovered.run(cfgWithUnderlayer);

  try {

    const baseScalpIndices: number[] = [];
    for (let s = 0; s < outBase.strands.strandCount; s++) {
      if ((outBase.strands.strandGroupIds[s] ?? 0) === 0) {
        baseScalpIndices.push(s);
      }
    }

    const coveredScalpIndices: number[] = [];
    for (let s = 0; s < outCovered.strands.strandCount; s++) {
      if ((outCovered.strands.strandGroupIds[s] ?? 0) === 0) {
        coveredScalpIndices.push(s);
      }
    }

    ok(
      coveredScalpIndices.length > baseScalpIndices.length + 280,
      `expected additive short scalp coverage layer, got ${coveredScalpIndices.length} vs ${baseScalpIndices.length}`
    );

    // 1. Long locks retain 100% of their exact silhouette & PRNG trajectory when short coverage layer is enabled
    const P = outBase.strands.pointsPerStrand;
    for (let i = 0; i < baseScalpIndices.length; i++) {
      const s0 = baseScalpIndices[i];
      const s1 = coveredScalpIndices[i];
      for (let k = 0; k < P * 3; k++) {
        equal(
          outCovered.strands.positions[s1 * P * 3 + k],
          outBase.strands.positions[s0 * P * 3 + k],
          `primary long lock ${i} silhouette changed when enabling short coverage layer`
        );
      }
    }

    // 2. Physical metrics verify distinct long locks (>= 2 cm) + short coverage layer (< 2 cm, ~4–10 mm median, ~0.04–0.14 mm root Ø)
    const baseMetrics = pipeBase.getPhysicalExportMetrics(
      cfgNoUnderlayer.geometry,
      scalpOnlyFilter
    );
    const metrics = pipeCovered.getPhysicalExportMetrics(
      cfgWithUnderlayer.geometry,
      scalpOnlyFilter
    );
    ok(baseMetrics !== null && metrics !== null, 'expected physical export metrics');
    ok(
      metrics!.longStrandCount > 700,
      `expected primary long locks >= 2 cm, got ${metrics!.longStrandCount}`
    );
    equal(
      metrics!.longStrandCount,
      baseMetrics!.longStrandCount,
      'short scalp coverage layer (< 2 cm) must leave >= 2 cm long lock count 100% unchanged'
    );
    ok(
      metrics!.shortCoverageCount >= baseMetrics!.shortCoverageCount + 280,
      `expected dense additive short coverage layer < 2 cm, got ${metrics!.shortCoverageCount} vs ${baseMetrics!.shortCoverageCount}`
    );
    ok(
      metrics!.shortMedianLengthMm >= 3.5 && metrics!.shortMedianLengthMm <= 11.5,
      `expected short coverage median length ~6.5 mm (3.5..11.5 mm), got ${metrics!.shortMedianLengthMm} mm`
    );
    ok(
      metrics!.minRootDiameterMm >= 0.038 && metrics!.maxRootDiameterMm <= 0.25,
      `expected physical root diameters in mm (not 12.5x ribbons), got ${metrics!.minRootDiameterMm}–${metrics!.maxRootDiameterMm} mm`
    );
    ok(
      metrics!.minRootDiameterMm < metrics!.maxRootDiameterMm,
      'short coverage fibers should have finer physical root diameter than primary long locks'
    );

    // 3. Forehead, ears, and lower facial zones must receive ZERO short scalp coverage roots
    const sem = outCovered.volume.semantics;
    const addedCoverageIndices = coveredScalpIndices.slice(
      baseScalpIndices.length
    );
    for (const s of addedCoverageIndices) {
      const rBase = s * P * 3;
      const rx = outCovered.strands.positions[rBase];
      const ry = outCovered.strands.positions[rBase + 1];
      const rz = outCovered.strands.positions[rBase + 2];

      // Must never land on anterior chin / mouth / lower cheek facial zones, or below occipital nape floor
      if (rz > sem.craniumCenter[2] + sem.craniumRadii[2] * 0.1) {
        ok(
          ry > sem.mouthCleftY + sem.faceUnit * 0.35,
          `short coverage root (${rx.toFixed(3)}, ${ry.toFixed(3)}, ${rz.toFixed(3)}) leaked onto anterior face`
        );
      } else {
        ok(
          ry >= sem.chinY - sem.faceUnit * 0.15,
          `short coverage root (${rx.toFixed(3)}, ${ry.toFixed(3)}, ${rz.toFixed(3)}) leaked below occipital nape`
        );
      }

      // Must never land on exposed anterior forehead skin well below hairline
      const isCentralForehead =
        Math.abs(rx - sem.noseTip[0]) < sem.craniumRadii[0] * 0.62 &&
        rz > sem.craniumCenter[2] + sem.craniumRadii[2] * 0.55;
      if (isCentralForehead) {
        ok(
          ry >= sem.foreheadHairlineY - sem.faceUnit * 0.08,
          `short coverage root (${rx.toFixed(3)}, ${ry.toFixed(3)}, ${rz.toFixed(3)}) leaked onto forehead below hairline (${sem.foreheadHairlineY.toFixed(3)})`
        );
      }

      // Must never land inside left/right ear exclusion core
      const earDx =
        (Math.abs(rx - sem.craniumCenter[0]) - sem.earCenter[0]) /
        Math.max(0.02, sem.earRadii[0]);
      const earDy =
        (ry - sem.earCenter[1]) / Math.max(0.02, sem.earRadii[1]);
      const earDz =
        (rz - sem.earCenter[2]) / Math.max(0.02, sem.earRadii[2]);
      const earEllipsoidSq = earDx * earDx + earDy * earDy + earDz * earDz;
      ok(
        earEllipsoidSq >= 0.68,
        `short coverage root (${rx.toFixed(3)}, ${ry.toFixed(3)}, ${rz.toFixed(3)}) leaked onto ear`
      );
    }

    // 4. Both Result geometry and Physical Export Preview geometry include both layers,
    //    and Physical Export Preview uses true physical fiber caliber (no 12.5x inflation)
    const previewGeos = pipeCovered.buildPhysicalExportPreviewGeometries(
      cfgWithUnderlayer.geometry,
      scalpOnlyFilter
    );
    ok(previewGeos !== null, 'expected physical export preview geometries');
    const physPos = previewGeos!.hairGeometry.getAttribute(
      'position'
    ) as THREE.BufferAttribute;
    equal(
      physPos.count,
      coveredScalpIndices.length * P * 3,
      'Physical Export Preview must render 3-vertex prism rings for 100% of visible long + short curves'
    );

    // Measure cross-section edge length between prism vertices 0 and 1 at root of curve 0
    const e01 = Math.hypot(
      physPos.getX(1) - physPos.getX(0),
      physPos.getY(1) - physPos.getY(0),
      physPos.getZ(1) - physPos.getZ(0)
    );
    // In normalized ~1.8m portrait space, 0.10 mm is ~0.00057 normalized units (12.5x ribbon would be > 0.007)
    ok(
      e01 > 0 && e01 < 0.003,
      `Physical Export Preview cross-section must be true physical fiber caliber, got ${e01}`
    );
    previewGeos!.hairGeometry.dispose();
    previewGeos!.guidesGeometry.dispose();
  } finally {
    outBase.hairGeometry.dispose();
    outBase.mannequinGeometry.dispose();
    outCovered.hairGeometry.dispose();
    outCovered.mannequinGeometry.dispose();
    bust.dispose();
  }
  }
);

test(
  'Lightweight MetaHuman Target .GLB fitting keeps untouched native coordinates, snaps scalp roots + FLOAT2 UVs within mask/distance, preserves lock curls, and matches preview to both exports',
  { timeout: 20000 },
  () => {
  const bust = buildChromaKeyedHeadHairBeardBust();
  const cfg = createDefaultPipelineConfig();
  cfg.trace.strandCount = 1200;
  cfg.trace.segments = 16;
  const pipeline = new Mesh2HairPipeline();

  // Build an off-origin, un-centered lightweight MetaHuman-like target head mesh in native meters:
  // Deliberately offset at X = +0.065 m, Y = 1.54..1.77 m, Z = -0.045 m so any accidental re-centering would fail!
  const targetOffset = new THREE.Vector3(0.065, 1.635, -0.045);
  const targetGroup = new THREE.Group();
  const craniumGeo = new THREE.SphereGeometry(0.108, 36, 26);
  craniumGeo.scale(0.91, 1.12, 1.0);

  // Stamp distinctive non-spherical UV map [0.22..0.78, 0.31..0.89] onto target head so we can prove target UV transfer
  const uvAttr = craniumGeo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uvAttr.count; i++) {
    const u = 0.22 + uvAttr.getX(i) * 0.56;
    const v = 0.31 + uvAttr.getY(i) * 0.58;
    uvAttr.setXY(i, u, v);
  }

  // Add nose protrusion (+Z) and neck extension (-Y) on the target mesh for unambiguous anatomical frame detection
  const posAttr = craniumGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    let x = posAttr.getX(i);
    let y = posAttr.getY(i);
    let z = posAttr.getZ(i);
    // Nose bump at anterior mid-face
    if (z > 0.075 && Math.abs(x) < 0.024 && y > -0.045 && y < 0.015) {
      z += 0.024 * (1 - Math.abs(x) / 0.024);
    }
    // Slight neck taper at bottom
    if (y < -0.085) {
      y -= 0.035;
      x *= 0.65;
      z *= 0.65;
    }
    posAttr.setXYZ(i, x, y, z);
  }
  craniumGeo.computeVertexNormals();

  const targetMat = new THREE.MeshStandardMaterial({ color: 0xb0b5be });
  const targetMesh = new THREE.Mesh(craniumGeo, targetMat);
  targetMesh.position.copy(targetOffset);
  targetGroup.add(targetMesh);
  targetGroup.updateMatrixWorld(true);

  // Snapshot native world vertex positions (float64) BEFORE calling `setTargetHead`
  const beforeWorldVerts = new Float64Array(posAttr.count * 3);
  const tmpV = new THREE.Vector3();
  for (let i = 0; i < posAttr.count; i++) {
    tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(targetMesh.matrixWorld);
    beforeWorldVerts[i * 3] = tmpV.x;
    beforeWorldVerts[i * 3 + 1] = tmpV.y;
    beforeWorldVerts[i * 3 + 2] = tmpV.z;
  }

  pipeline.setSource(bust.group, 'tripo_source');
  const out = pipeline.run(cfg);

  try {
    const scalpOnlyFilter = createGroomExportFilter('scalpOnly');

    const rawTargetSurface = pipeline.setTargetHead(
      targetGroup,
      'mh_target_head.glb'
    );
    ok(rawTargetSurface !== null, 'expected non-null TargetHeadSurface');
    const targetSurface = rawTargetSurface!;
    equal(targetSurface.unitLabel, 'm');
    equal(targetSurface.hasMeshUVs, true);
    ok(
      targetSurface.scalpTriangleCount > 0 &&
        targetSurface.scalpTriangleCount < targetSurface.triangleCount,
      'target scalp mask must select cranial scalp triangles while excluding forehead, face, ears, and neck'
    );

    // 1. Target .GLB must remain in its exact native coordinates (zero re-centering or normalization)
    targetGroup.updateMatrixWorld(true);
    equal(targetMesh.position.x, targetOffset.x);
    equal(targetMesh.position.y, targetOffset.y);
    equal(targetMesh.position.z, targetOffset.z);
    for (let i = 0; i < posAttr.count; i++) {
      tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(targetMesh.matrixWorld);
      equal(tmpV.x, beforeWorldVerts[i * 3]);
      equal(tmpV.y, beforeWorldVerts[i * 3 + 1]);
      equal(tmpV.z, beforeWorldVerts[i * 3 + 2]);
    }

    // 2. Build unified export/preview payload with Target .GLB active
    const payload = buildUnifiedGroomExportPayload(out.strands, {
      volume: out.volume,
      targetHead: targetSurface,
      allowedGroups: scalpOnlyFilter,
      baseStrandWidth: cfg.geometry.strandWidth,
      facialStrandWidth: cfg.geometry.facialStrandWidth,
      tipTaperPower: cfg.geometry.tipTaperPower,
    });

    ok(payload.fittedTarget !== null, 'expected fittedTarget result');
    ok(
      payload.metrics.fittedTargetRoots >
        payload.metrics.totalTargetScalpRoots * 0.65,
      `expected majority of scalp roots within max distance to snap onto target scalp, got ${payload.metrics.fittedTargetRoots}/${payload.metrics.totalTargetScalpRoots}`
    );

    // Verify fitted roots sit at native off-origin target coordinates (`X ~ +0.065 m, Z ~ -0.045 m`),
    // inherit interpolated target `FLOAT2` UVs (`[0.22..0.78, 0.31..0.89]`), never land on target face/forehead/neck,
    // and preserve lock arc length along remaining points `p = 1..P-1`.
    const P = payload.renderStrands.pointsPerStrand;
    let sumRootX = 0;
    let sumRootZ = 0;
    let targetUvMatchCount = 0;

    for (let c = 0; c < payload.renderStrands.curveCount; c++) {
      const s = payload.renderStrands.sourceStrandIndices[c];
      const base3 = c * P * 3;
      const rx = payload.renderStrands.previewPositions[base3];
      const ry = payload.renderStrands.previewPositions[base3 + 1];
      const rz = payload.renderStrands.previewPositions[base3 + 2];
      sumRootX += rx;
      sumRootZ += rz;

      if (payload.fittedTarget!.fittedMask[s] === 1) {
        // Snapped scalp roots must strictly respect the target scalp mask (never snapping onto forehead, face, ears, or neck)
        const [tcx, tcy, tcz] = targetSurface.cranCenter;
        const [trx, tryR, trz] = targetSurface.cranRadii;
        const qx = (rx - tcx) / trx;
        const qy = (ry - tcy) / tryR;
        const qz = ((rz - tcz) * targetSurface.forwardSignZ) / trz;

        if (qz > 0.25) {
          ok(
            qy >= 0.25,
            `snapped root leaked onto target forehead/face: q=(${qx.toFixed(2)}, ${qy.toFixed(2)}, ${qz.toFixed(2)})`
          );
        }
        const earDist = Math.hypot(
          (Math.abs(qx) - 0.96) / 0.25,
          (qy + 0.18) / 0.35,
          (qz + 0.05) / 0.28
        );
        ok(
          earDist >= 0.92,
          `snapped root leaked onto target ear: q=(${qx.toFixed(2)}, ${qy.toFixed(2)}, ${qz.toFixed(2)})`
        );
        ok(
          qy >= -0.56,
          `snapped root leaked onto target lower neck: qy=${qy.toFixed(2)}`
        );

        const u = payload.renderStrands.uv[c * 2];
        const v = payload.renderStrands.uv[c * 2 + 1];
        ok(
          u >= 0.219 && u <= 0.781 && v >= 0.309 && v <= 0.891,
          `fitted root UV (${u}, ${v}) must come from target mesh UV attribute [0.22..0.78, 0.31..0.89]`
        );
        targetUvMatchCount++;
      }

      // Check lock curl & arc length preservation (`p = 1..P-1` does not collapse)
      let srcArcLen = 0;
      let fitArcLenM = 0;
      for (let p = 1; p < P; p++) {
        const si0 = (s * P + p - 1) * 3;
        const si1 = (s * P + p) * 3;
        srcArcLen += Math.hypot(
          out.strands.positions[si1] - out.strands.positions[si0],
          out.strands.positions[si1 + 1] - out.strands.positions[si0 + 1],
          out.strands.positions[si1 + 2] - out.strands.positions[si0 + 2]
        );

        const fi0 = (c * P + p - 1) * 3;
        const fi1 = (c * P + p) * 3;
        fitArcLenM += Math.hypot(
          payload.renderStrands.previewPositions[fi1] -
            payload.renderStrands.previewPositions[fi0],
          payload.renderStrands.previewPositions[fi1 + 1] -
            payload.renderStrands.previewPositions[fi0 + 1],
          payload.renderStrands.previewPositions[fi1 + 2] -
            payload.renderStrands.previewPositions[fi0 + 2]
        );
      }
      const expectedArcLenM =
        srcArcLen * payload.fittedTarget!.lengthScaleToCm * 0.01;
      ok(
        Math.abs(fitArcLenM - expectedArcLenM) <=
          Math.max(0.002, expectedArcLenM * 0.18),
        `curve ${c} lock length distorted during target fit: got ${fitArcLenM} m vs expected ${expectedArcLenM} m`
      );
    }

    const meanRootX = sumRootX / payload.renderStrands.curveCount;
    const meanRootZ = sumRootZ / payload.renderStrands.curveCount;
    ok(
      Math.abs(meanRootX - targetOffset.x) < 0.03 &&
        Math.abs(meanRootZ - targetOffset.z) < 0.045,
      `fitted hair must sit at untouched off-origin Target .GLB coordinates (${targetOffset.x}, ${targetOffset.z}), got (${meanRootX}, ${meanRootZ})`
    );
    equal(targetUvMatchCount, payload.metrics.fittedTargetRoots);

    // 3. Exact Target Preview <-> Direct .ABC <-> Blender Bundle .ABC coordinate & UV parity
    const abcBytes = serializeStrandCloudToAlembicBytes(out.strands, {
      coordinateSpace: 'ue5MetaHumanCentimeters',
      volume: out.volume,
      targetHead: targetSurface,
      allowedGroups: scalpOnlyFilter,
      baseStrandWidth: cfg.geometry.strandWidth,
      facialStrandWidth: cfg.geometry.facialStrandWidth,
      tipTaperPower: cfg.geometry.tipTaperPower,
    });
    const parsedAbc = inspectAlembicGroomArchive(abcBytes);
    const jsonDoc = pipeline.exportCurvesJSON(
      100000,
      'ue5MetaHumanCentimeters',
      cfg.geometry.strandWidth,
      scalpOnlyFilter,
      null,
      cfg.geometry.facialStrandWidth,
      cfg.geometry.tipTaperPower
    );

    const abcRender = parsedAbc.objects.RenderStrands;
    const nGuides = parsedAbc.objects.Guides.nVertices.length;

    let maxPreviewToAbcDiffCm = 0;
    let maxBundleToAbcDiffCm = 0;

    for (let c = 0; c < payload.renderStrands.curveCount; c++) {
      const jsonEntry = jsonDoc.strands[nGuides + c];
      equal(
        Math.abs(jsonEntry.groom_root_uv[0] - abcRender.groomRootUv[c * 2]) <
          1e-6,
        true
      );
      equal(
        Math.abs(
          jsonEntry.groom_root_uv[1] - abcRender.groomRootUv[c * 2 + 1]
        ) < 1e-6,
        true
      );

      for (let p = 0; p < P; p++) {
        const i3 = (c * P + p) * 3;
        // Native glTF Y-up meters (gx, gy, gz) -> UE5 Z-up cm (+gz*100, -gx*100, +gy*100)
        const gx = payload.renderStrands.previewPositions[i3];
        const gy = payload.renderStrands.previewPositions[i3 + 1];
        const gz = payload.renderStrands.previewPositions[i3 + 2];

        const expectedUeX = gz * 100;
        const expectedUeY = -gx * 100;
        const expectedUeZ = gy * 100;

        maxPreviewToAbcDiffCm = Math.max(
          maxPreviewToAbcDiffCm,
          Math.abs(abcRender.positions[i3] - expectedUeX),
          Math.abs(abcRender.positions[i3 + 1] - expectedUeY),
          Math.abs(abcRender.positions[i3 + 2] - expectedUeZ)
        );

        const sim = simulateBlenderScriptPointExport(
          jsonEntry.points[p * 3],
          jsonEntry.points[p * 3 + 1],
          jsonEntry.points[p * 3 + 2],
          jsonDoc.coordinateSpace,
          jsonDoc.unitScaleToMeters
        );
        maxBundleToAbcDiffCm = Math.max(
          maxBundleToAbcDiffCm,
          Math.abs(sim.exportedAlembicCm[0] - abcRender.positions[i3]),
          Math.abs(sim.exportedAlembicCm[1] - abcRender.positions[i3 + 1]),
          Math.abs(sim.exportedAlembicCm[2] - abcRender.positions[i3 + 2])
        );
      }
    }

    ok(
      maxPreviewToAbcDiffCm < 1e-4,
      `Target Preview vs Direct .ABC coordinate mismatch: ${maxPreviewToAbcDiffCm} cm`
    );
    ok(
      maxBundleToAbcDiffCm < 1e-6,
      `Target Blender Bundle vs Direct .ABC coordinate mismatch: ${maxBundleToAbcDiffCm} cm`
    );
  } finally {
    out.hairGeometry.dispose();
    out.mannequinGeometry.dispose();
    craniumGeo.dispose();
    targetMat.dispose();
    bust.dispose();
  }
});
