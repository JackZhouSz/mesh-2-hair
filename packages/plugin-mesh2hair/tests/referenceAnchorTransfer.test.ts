// Run with `bun test` from the workspace root.
import { equal, ok, throws } from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import * as THREE from 'three';
import * as THREE_WEBGPU from 'three/webgpu';
import type { StudioPluginContext } from '@vibegameengine/studio-engine';
import { createMesh2HairStudioPlugin } from '../src/Mesh2HairStudioPlugin';
import {
  Mesh2HairPipeline,
  TargetTopologyMismatchError,
  createDefaultGroomExportTransform,
  createDefaultPipelineConfig,
  createDefaultReferenceOverlayAdjustment,
  createGroomExportFilter,
  inspectAlembicGroomArchive,
  inspectZipArchive,
} from '../src/mesh2hair';
import {
  createProjectDocumentV1,
  parseProjectFromJsonString,
  serializeProjectToJsonString,
} from '../src/projectPersistence';

/**
 * Builds a deterministic chroma-keyed source portrait bust whose scalp hairstyle spans
 * ~27.2 cm vertically (from voluminous crown crest down to low occipital nape locks behind
 * the ears, plus full bilateral temple locks above/anterior to the ears) alongside facial hair.
 */
function buildFullHeightNapeAndTempleSourceBust(): {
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
    group.add(new THREE.Mesh(g, mat));
    disposables.push(g, mat);
  };

  const CHROMA_GREEN = 0x16e038;
  // Cranium centered at Y = 1.62 m (crown skin apex ~ 1.743 m)
  addPart(
    new THREE.SphereGeometry(0.11, 36, 28),
    CHROMA_GREEN,
    [0, 1.62, 0],
    [0.92, 1.12, 1.0]
  );
  // Neck column down to Y = 1.37 m
  addPart(
    new THREE.CylinderGeometry(0.052, 0.062, 0.16, 24, 4),
    CHROMA_GREEN,
    [0, 1.45, -0.015]
  );
  // Anterior nose (+Z)
  addPart(
    new THREE.ConeGeometry(0.02, 0.042, 12),
    CHROMA_GREEN,
    [0, 1.6, 0.118],
    [0.85, 1.0, 1.15]
  );
  // Bilateral protruding ears at X = +/-0.104 m, Y = 1.605 m, Z = -0.010 m
  addPart(
    new THREE.SphereGeometry(0.022, 14, 12),
    CHROMA_GREEN,
    [-0.104, 1.605, -0.01],
    [0.46, 1.12, 0.72]
  );
  addPart(
    new THREE.SphereGeometry(0.022, 14, 12),
    CHROMA_GREEN,
    [0.104, 1.605, -0.01],
    [0.46, 1.12, 0.72]
  );

  // Full-volume scalp hairstyle spanning ~27.2 cm vertically (Y ~ 1.495 m at low occipital nape up to Y ~ 1.768 m at crown crest),
  // with full left/right temple coverage anterior to the ears while leaving forehead, ear pinnae, and anterior face uncovered.
  const scalpGeo = new THREE.SphereGeometry(
    0.122,
    44,
    34,
    0,
    Math.PI * 2,
    0,
    Math.PI * 0.82
  );
  const sPos = scalpGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < sPos.count; i++) {
    let vx = sPos.getX(i) * 0.96;
    let vy = sPos.getY(i) * 1.17;
    let vz = sPos.getZ(i) * 1.04;

    // Crown volume lift
    if (vy > 0.06) {
      vy += 0.012 * ((vy - 0.06) / 0.085);
    }

    // Anterior forehead hairline arch: keep central forehead skin green & exposed
    if (vz > 0.038 && Math.abs(vx) < 0.072 && vy < 0.056) {
      vy = 0.056 + (vy - 0.056) * 0.15;
    } else if (vz > 0.015 && vy < -0.005) {
      // Sideburns / anterior temple floor above mid-cheek
      vy = -0.005 + (vy + 0.005) * 0.18;
    }

    // Arch cleanly around ear pinnae while keeping anterior temples (`vz > 0.015`) and posterior occiput (`vz < -0.042`) full
    if (Math.abs(vx) > 0.084 && vz > -0.042 && vz < 0.024 && vy < 0.018) {
      vy = 0.02;
    }

    // Extend posterior occipital nape downward along upper neck (`vz < -0.045, vy < 0`) so vertical hair span is ~27.2 cm
    if (vz < -0.045 && vy < 0) {
      const napeT = Math.min(1, -vy / 0.115);
      vy -= 0.022 * napeT;
      vx *= 1 - 0.22 * napeT;
      vz += 0.014 * napeT;
    }

    sPos.setXYZ(i, vx, vy + 1.622, vz - 0.006);
  }
  scalpGeo.computeVertexNormals();
  const scalpMat = new THREE.MeshStandardMaterial({
    color: 0x7c3f1c,
    roughness: 0.55,
  });
  group.add(new THREE.Mesh(scalpGeo, scalpMat));
  disposables.push(scalpGeo, scalpMat);

  // Mustache & beard (`scalpOnly` must exclude both)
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

interface ProceduralLod0HeadOptions {
  /** Uniform or anisotropic cranial scale multipliers `[sx, sy, sz]`. */
  cranialScale?: [number, number, number];
  /** World-space translation of the head mesh in glTF Y-up meters. */
  worldOffset?: [number, number, number];
  /** UV mapping mode: `'refLayout'` (`[0.05..0.45]`) vs `'destLayout'` (`[0.55..0.95]`, flipped & shifted). */
  uvMode: 'refLayout' | 'destLayout';
  /** Adds dense posterior-helix ear triangles to test pinna centroid stabilization against posterior tessellation bias. */
  subdividePosteriorEarHelix?: boolean;
  /** Flips one triangle diagonal in the index buffer while preserving exact vertex & triangle counts. */
  flipOneDiagonalForMismatchTest?: boolean;
  /** Appends an extra degenerate/small triangle to change triangleCount. */
  appendExtraTriangleForCountMismatchTest?: boolean;
}

/**
 * Builds a clean synthetic `LOD0` humanoid head mesh (zero external/proprietary assets)
 * with anatomical ear pinnae, crown, brow, nose (+Z), and neck column.
 * Two calls with identical topology flags produce bit-identical `LOD0` index buffers
 * while allowing morphed proportions, off-origin translations, and completely distinct UV maps.
 */
function buildProceduralLod0HeadMesh(opts: ProceduralLod0HeadOptions): {
  group: THREE.Group;
  mesh: THREE.Mesh;
  trueEarMidpointWorld: [number, number, number];
  trueCrownWorldY: number;
  dispose: () => void;
} {
  const [sx, sy, sz] = opts.cranialScale ?? [1, 1, 1];
  const [ox, oy, oz] = opts.worldOffset ?? [0, 1.63, 0];

  const baseGeo = new THREE.SphereGeometry(1, 56, 42);
  const basePos = baseGeo.getAttribute('position') as THREE.BufferAttribute;
  const baseUv = baseGeo.getAttribute('uv') as THREE.BufferAttribute;
  const baseIdx = baseGeo.getIndex()!;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const earCenterLocalY = -0.18 * 0.106 * sy;
  const earCenterLocalZ = -0.09 * 0.101 * sz;

  for (let i = 0; i < basePos.count; i++) {
    const ux = basePos.getX(i);
    const uy = basePos.getY(i);
    const uz = basePos.getZ(i);

    let x = ux * 0.082 * sx;
    let y = uy * 0.106 * sy;
    let z = uz * 0.101 * sz;

    // Brow ridge
    if (uz > 0.35 && uy > -0.15 && uy < 0.54) {
      z +=
        0.0045 *
        sz *
        Math.exp(-Math.pow((uy - 0.04) / 0.18, 2)) *
        (1 - 0.5 * ux * ux);
    }
    // Anterior nose bridge & tip (+Z)
    if (uz > 0.65 && Math.abs(ux) < 0.24 && uy > -0.5 && uy < 0.04) {
      z +=
        0.025 *
        sz *
        (1 - Math.abs(ux) / 0.24) *
        Math.exp(-Math.pow((uy + 0.22) / 0.22, 2));
    }
    // Bilateral protruding ear pinnae centered around `uy = -0.18, uz = -0.09`
    if (
      Math.abs(ux) > 0.84 &&
      uy > -0.4 &&
      uy < 0.04 &&
      uz > -0.25 &&
      uz < 0.07
    ) {
      const ew =
        Math.exp(-Math.pow((uy + 0.18) / 0.15, 2)) *
        Math.exp(-Math.pow((uz + 0.09) / 0.11, 2));
      x += Math.sign(ux) * 0.016 * sx * ew;
    }
    // Jaw & neck taper
    if (uy < -0.56) {
      const t = Math.min(1, (-0.56 - uy) / 0.44);
      x *= 1 - 0.34 * t;
      z = z * (1 - 0.38 * t) - 0.012 * sz * t;
      y -= 0.042 * sy * t;
    }

    positions.push(x, y, z);

    const rawU = baseUv.getX(i);
    const rawV = baseUv.getY(i);
    if (opts.uvMode === 'refLayout') {
      uvs.push(0.05 + rawU * 0.4, 0.05 + rawV * 0.4);
    } else {
      // Distinct destination UV layout: shifted into [0.55..0.95] AND axis-swapped/inverted
      uvs.push(0.95 - rawV * 0.4, 0.55 + rawU * 0.4);
    }
  }

  for (let i = 0; i < baseIdx.count; i++) {
    indices.push(baseIdx.getX(i));
  }

  // Optionally subdivide triangles on the POSTERIOR half of both ear pinnae (`uz < -0.10`) into 4 sub-triangles each
  // (2 rounds -> 16x triangle density on posterior helix!) while keeping the exact pinna bounding silhouette unchanged.
  if (opts.subdividePosteriorEarHelix ?? true) {
    for (let pass = 0; pass < 2; pass++) {
      const nextIndices: number[] = [];
      for (let t = 0; t < indices.length; t += 3) {
        const i0 = indices[t];
        const i1 = indices[t + 1];
        const i2 = indices[t + 2];
        const cx = (positions[i0 * 3] + positions[i1 * 3] + positions[i2 * 3]) / 3;
        const cy =
          (positions[i0 * 3 + 1] + positions[i1 * 3 + 1] + positions[i2 * 3 + 1]) /
          3;
        const cz =
          (positions[i0 * 3 + 2] + positions[i1 * 3 + 2] + positions[i2 * 3 + 2]) /
          3;

        const isPosteriorPinna =
          Math.abs(cx) > 0.083 * sx &&
          cy > (-0.36 * 0.106) * sy &&
          cy < (0.02 * 0.106) * sy &&
          cz < earCenterLocalZ - 0.002 * sz &&
          cz > (-0.25 * 0.101) * sz;

        if (!isPosteriorPinna) {
          nextIndices.push(i0, i1, i2);
          continue;
        }

        const addMid = (a: number, b: number): number => {
          const idx = positions.length / 3;
          positions.push(
            0.5 * (positions[a * 3] + positions[b * 3]),
            0.5 * (positions[a * 3 + 1] + positions[b * 3 + 1]),
            0.5 * (positions[a * 3 + 2] + positions[b * 3 + 2])
          );
          uvs.push(
            0.5 * (uvs[a * 2] + uvs[b * 2]),
            0.5 * (uvs[a * 2 + 1] + uvs[b * 2 + 1])
          );
          return idx;
        };

        const m01 = addMid(i0, i1);
        const m12 = addMid(i1, i2);
        const m20 = addMid(i2, i0);
        nextIndices.push(
          i0,
          m01,
          m20,
          m01,
          i1,
          m12,
          m20,
          m12,
          i2,
          m01,
          m12,
          m20
        );
      }
      indices.length = 0;
      for (let k = 0; k < nextIndices.length; k++) indices.push(nextIndices[k]);
    }
  }

  if (opts.flipOneDiagonalForMismatchTest) {
    // Rewire two adjacent triangles sharing an edge so triangleCount stays 100% identical but indexBufferHash changes
    const tmp = indices[301];
    indices[301] = indices[305];
    indices[305] = tmp;
  }

  if (opts.appendExtraTriangleForCountMismatchTest) {
    indices.push(0, 1, 2);
  }

  baseGeo.dispose();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(new Float32Array(positions), 3)
  );
  geo.setAttribute(
    'uv',
    new THREE.Float32BufferAttribute(new Float32Array(uvs), 2)
  );
  geo.setIndex(indices);
  geo.computeVertexNormals();

  let maxLocalY = -Infinity;
  for (let i = 1; i < positions.length; i += 3) {
    if (positions[i] > maxLocalY) maxLocalY = positions[i];
  }

  const mat = new THREE.MeshStandardMaterial({ color: 0xb5bcc6 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'Head_LOD0';
  mesh.position.set(ox, oy, oz);

  const group = new THREE.Group();
  group.add(mesh);
  group.updateMatrixWorld(true);

  return {
    group,
    mesh,
    trueEarMidpointWorld: [ox, oy + earCenterLocalY, oz + earCenterLocalZ],
    trueCrownWorldY: oy + maxLocalY,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

test(
  'Reference LOD0 ear-centre + crown alignment, barycentric root anchors, destination UV interpolation, and silhouette-preserving MetaHuman transfer match across Physical Preview, Direct .ABC, and Blender .ZIP',
  { timeout: 25000 },
  async () => {
    const bust = buildFullHeightNapeAndTempleSourceBust();
    const refHead = buildProceduralLod0HeadMesh({
      cranialScale: [1.0, 1.0, 1.0],
      worldOffset: [0, 1.61, 0],
      uvMode: 'refLayout',
      subdividePosteriorEarHelix: true,
    });
    // Compatible destination MetaHuman head: identical LOD0 index buffer, wider/taller morphed skull,
    // off-origin native world translation, and completely different UV layout (`destLayout` in [0.55..0.95])!
    const destHead = buildProceduralLod0HeadMesh({
      cranialScale: [1.06, 1.04, 1.03],
      worldOffset: [0.068, 1.658, -0.042],
      uvMode: 'destLayout',
      subdividePosteriorEarHelix: true,
    });

    const cfg = createDefaultPipelineConfig();
    cfg.trace.strandCount = 1800;
    cfg.trace.segments = 16;
    cfg.trace.scalpUnderlayerRatio = 1.0; // 100% refill as in user reproduction

    const pipeline = new Mesh2HairPipeline();
    pipeline.setSource(bust.group, 'Tripo-raw-head-hair-beard.glb');
    const out = pipeline.run(cfg);

    try {
      const scalpOnly = createGroomExportFilter('scalpOnly');

      // Measure source scalp hair vertical span, nape bottom, and crown top in normalized source meters
      const P = out.strands.pointsPerStrand;
      let srcMinY = Infinity;
      let srcMaxY = -Infinity;
      let srcNapeMinY = Infinity;
      const sem = out.volume.semantics;
      const srcCrownY = sem.craniumCenter[1] + sem.craniumRadii[1];
      const srcEarY = sem.earCenter[1];

      for (let s = 0; s < out.strands.strandCount; s++) {
        if ((out.strands.strandGroupIds[s] ?? 0) !== 0) continue;
        if (out.strands.strandActive && out.strands.strandActive[s] === 0) continue;
        const rBase = s * P * 3;
        const rz = out.strands.positions[rBase + 2];
        const isPosteriorOcciput = rz < sem.craniumCenter[2] - sem.craniumRadii[2] * 0.35;
        for (let p = 0; p < P; p++) {
          const py = out.strands.positions[rBase + p * 3 + 1];
          if (py < srcMinY) srcMinY = py;
          if (py > srcMaxY) srcMaxY = py;
          if (isPosteriorOcciput && py < srcNapeMinY) srcNapeMinY = py;
        }
      }
      const srcUnitToM = 1 / Math.max(1e-6, out.surface.normalizationScale);
      const srcHairHeightNorm = srcMaxY - srcMinY;
      const srcHairHeightM = srcHairHeightNorm * srcUnitToM;
      ok(
        srcHairHeightM >= 0.23 && srcHairHeightM <= 0.31,
        `expected ~27.2 cm source hair height, got ${(srcHairHeightM * 100).toFixed(2)} cm`
      );

      // 1. Align custom Reference MetaHuman LOD0 head to SOURCE mannequin via ear centres & crown and bake anchors
      const refSurface = pipeline.setReferenceHead(
        refHead.group,
        'custom-metahuman-ref-head.glb'
      );
      ok(refSurface !== null, 'expected valid Reference Head surface');

      const alignment = pipeline.getReferenceAlignment();
      ok(alignment !== null, 'expected ReferenceToSourceAlignment');
      // Verify stabilized ear pinna centroid eliminated posterior helix tessellation forward Z drift (< 2.5 mm error!)
      const refDetectedEarMidZ = alignment!.referenceLandmarks.earMidpoint[2];
      const earPinnaZBiasMm =
        Math.abs(refDetectedEarMidZ - refHead.trueEarMidpointWorld[2]) * 1000;
      ok(
        earPinnaZBiasMm < 2.5,
        `stabilized pinna centroid must prevent 9 mm posterior-tessellation Z bias, got ${earPinnaZBiasMm.toFixed(2)} mm`
      );

      const anchors = pipeline.getReferenceAnchors();
      ok(anchors !== null, 'expected baked LOD0 ReferenceRootAnchorSet');
      equal(anchors!.strandCount, out.strands.strandCount);
      equal(
        anchors!.referenceTriangleCount,
        refSurface!.triangleCount
      );

      // Verify 100% of active scalp strands received valid LOD0 triangle indices & normalized barycentric weights
      let anchoredScalpCount = 0;
      for (let s = 0; s < out.strands.strandCount; s++) {
        if ((out.strands.strandGroupIds[s] ?? 0) !== 0) continue;
        if (out.strands.strandActive && out.strands.strandActive[s] === 0) continue;
        const triIdx = anchors!.triIndices[s];
        ok(
          triIdx >= 0 && triIdx < refSurface!.triangleCount,
          `anchor triangleIndex ${triIdx} out of range`
        );
        const wB = anchors!.baryUV[s * 2];
        const wC = anchors!.baryUV[s * 2 + 1];
        const wA = 1 - wB - wC;
        ok(
          wA >= -1e-5 && wB >= -1e-5 && wC >= -1e-5,
          `invalid barycentric weights (${wA}, ${wB}, ${wC}) on strand ${s}`
        );
        anchoredScalpCount++;
      }
      ok(anchoredScalpCount > 2500, `expected high-density + 100% refill scalp strands, got ${anchoredScalpCount}`);

      // 2. Attach compatible Destination MetaHuman Target Head (identical LOD0 index buffer, different UVs!)
      const destSurface = pipeline.setTargetHead(
        destHead.group,
        'TargetMetaHuman.glb',
        'ue5InterchangeXZY'
      );
      ok(destSurface !== null, 'expected valid Destination TargetHeadSurface');

      const compat = pipeline.verifyCurrentTargetTopology();
      ok(compat);
      equal(compat.compatible, true);
      equal(compat.reason, 'ok');

      // Build Physical Preview, Direct .ABC, and single-file Blender .ZIP
      const preview = pipeline.buildPhysicalExportPreviewGeometries(
        cfg.geometry,
        scalpOnly
      )!;
      ok(preview !== null, 'expected Physical Export Preview geometries');
      equal(preview.payload.metrics.transferMode, 'lod0Barycentric');
      equal(
        preview.payload.metrics.referenceHeadName,
        'custom-metahuman-ref-head.glb'
      );

      const abcBlob = pipeline.exportGroomAlembic(
        'ue5MetaHumanCentimeters',
        cfg.geometry.strandWidth,
        cfg.geometry.tipTaperPower,
        scalpOnly,
        undefined,
        cfg.geometry.facialStrandWidth,
        undefined,
        cfg.geometry.physicalFiberDiameterMm
      );
      const abcBytes = new Uint8Array(await abcBlob.arrayBuffer());
      const parsedAbc = inspectAlembicGroomArchive(abcBytes);
      const abcRender = parsedAbc.objects.RenderStrands;
      const abcGuides = parsedAbc.objects.Guides;

      const zipOut = pipeline.exportBlenderMetaHumanZipBytes({
        locale: 'en',
        coordinateSpace: 'ue5MetaHumanCentimeters',
        baseStrandWidth: cfg.geometry.strandWidth,
        facialStrandWidth: cfg.geometry.facialStrandWidth,
        physicalFiberDiameterMm: cfg.geometry.physicalFiberDiameterMm,
        tipTaperPower: cfg.geometry.tipTaperPower,
        allowedGroups: scalpOnly,
      });
      const zipEntries = inspectZipArchive(zipOut.zipBytes);
      const zipJsonDoc = JSON.parse(zipEntries[0].text()) as {
        exportTransform: {
          transferMode?: string;
          referenceHeadName?: string;
          referenceTopologyHash?: string;
        };
        strands: {
          groom_guide: number;
          groom_root_uv: [number, number];
          points: number[];
        }[];
      };

      equal(zipJsonDoc.exportTransform.transferMode, 'lod0Barycentric');
      equal(
        zipJsonDoc.exportTransform.referenceHeadName,
        'custom-metahuman-ref-head.glb'
      );

      // 3. Zero root-to-skin misses on destination LOD0 mesh & strict destination UV interpolation!
      const residuals = preview.payload.metrics.targetResiduals!;
      equal(residuals.insideOver2MmCount, 0);
      equal(residuals.outsideOver2MmCount, 0);
      ok(
        residuals.maxAbsMm < 0.05,
        `barycentric LOD0 anchor evaluation must place roots on exact destination skin (< 0.05 mm), got max=${residuals.maxAbsMm} mm`
      );

      const destTris = destSurface!.canonicalLod0.triangles;
      const refTris = refSurface!.triangles;
      const nGuides = abcGuides.nVertices.length;
      const nRender = abcRender.nVertices.length;
      equal(nRender, anchoredScalpCount);

      let maxDestUvDiff = 0;
      let minRefUvDiff = Infinity;
      let maxPreviewVsAbcCm = 0;
      let maxZipVsAbcCm = 0;

      let abcMinZCm = Infinity;
      let abcMaxZCm = -Infinity;
      let abcNapeMinZCm = Infinity;
      let leftTempleCount = 0;
      let rightTempleCount = 0;

      const [dtcx, dtcy, dtcz] = destSurface!.cranCenter;
      const [dtrx, dtry, dtrz] = destSurface!.cranRadii;

      for (let c = 0; c < nRender; c++) {
        const s = preview.payload.renderStrands.sourceStrandIndices[c];
        const triIdx = anchors!.triIndices[s];
        const wB = anchors!.baryUV[s * 2];
        const wC = anchors!.baryUV[s * 2 + 1];
        const wA = 1 - wB - wC;

        const dt = destTris[triIdx];
        const expectedDestU = wA * dt.ua + wB * dt.ub + wC * dt.uc;
        const expectedDestV = wA * dt.va + wB * dt.vb + wC * dt.vc;

        const rt = refTris[triIdx];
        const wrongRefU = wA * rt.ua + wB * rt.ub + wC * rt.uc;
        const wrongRefV = wA * rt.va + wB * rt.vb + wC * rt.vc;

        const emittedU = abcRender.groomRootUv[c * 2];
        const emittedV = abcRender.groomRootUv[c * 2 + 1];
        const zipUv = zipJsonDoc.strands[nGuides + c].groom_root_uv;

        maxDestUvDiff = Math.max(
          maxDestUvDiff,
          Math.abs(emittedU - expectedDestU),
          Math.abs(emittedV - expectedDestV),
          Math.abs(zipUv[0] - expectedDestU),
          Math.abs(zipUv[1] - expectedDestV)
        );
        minRefUvDiff = Math.min(
          minRefUvDiff,
          Math.hypot(emittedU - wrongRefU, emittedV - wrongRefV)
        );

        // Check temple coverage & vertical/nape height in UE 5.8 Interchange `(x, z, y)` cm
        const r3 = c * P * 3;
        const rootGx = abcRender.positions[r3] * 0.01;
        const rootGz = abcRender.positions[r3 + 1] * 0.01;
        const rootGy = abcRender.positions[r3 + 2] * 0.01;
        const qx = (rootGx - dtcx) / dtrx;
        const qy = (rootGy - dtcy) / dtry;
        const qz = ((rootGz - dtcz) * destSurface!.forwardSignZ) / dtrz;

        if (qx > 0.72 && qz > -0.05 && qz < 0.58 && qy > -0.12 && qy < 0.55) {
          leftTempleCount++;
        }
        if (qx < -0.72 && qz > -0.05 && qz < 0.58 && qy > -0.12 && qy < 0.55) {
          rightTempleCount++;
        }
        const isPosteriorNapeCurve = qz < -0.35;

        const zipPts = zipJsonDoc.strands[nGuides + c].points;
        for (let p = 0; p < P; p++) {
          const i3 = (c * P + p) * 3;
          const ueX = abcRender.positions[i3];
          const ueY = abcRender.positions[i3 + 1];
          const ueZ = abcRender.positions[i3 + 2];

          if (ueZ < abcMinZCm) abcMinZCm = ueZ;
          if (ueZ > abcMaxZCm) abcMaxZCm = ueZ;
          if (isPosteriorNapeCurve && ueZ < abcNapeMinZCm) abcNapeMinZCm = ueZ;

          const prevX = preview.payload.renderStrands.previewPositions[i3] * 100;
          const prevY =
            preview.payload.renderStrands.previewPositions[i3 + 1] * 100;
          const prevZ =
            preview.payload.renderStrands.previewPositions[i3 + 2] * 100;
          maxPreviewVsAbcCm = Math.max(
            maxPreviewVsAbcCm,
            Math.abs(ueX - prevX),
            Math.abs(ueY - prevZ),
            Math.abs(ueZ - prevY)
          );
          maxZipVsAbcCm = Math.max(
            maxZipVsAbcCm,
            Math.abs(ueX - zipPts[p * 3]),
            Math.abs(ueY - zipPts[p * 3 + 1]),
            Math.abs(ueZ - zipPts[p * 3 + 2])
          );
        }
      }

      ok(
        maxDestUvDiff < 1e-6,
        `groom_root_uv must equal exact barycentric interpolation of DESTINATION head UVs, maxDiff=${maxDestUvDiff}`
      );
      ok(
        minRefUvDiff > 0.15,
        `groom_root_uv must never copy reference head UVs when destination UV layout differs, minRefDiff=${minRefUvDiff}`
      );

      // 4. Verify hair vertical height (preserves scaled silhouette without 20.75 cm polar compression!), nape lower edge (no +4.48 cm lift!), and full temples
      const expectedHairHeightCm =
        (srcHairHeightNorm / alignment!.refToSrcScale) *
        (destHead.trueCrownWorldY - destHead.trueEarMidpointWorld[1]) /
        (alignment!.referenceLandmarks.crownApex[1] -
          alignment!.referenceLandmarks.earMidpoint[1]) *
        100;
      const actualHairHeightCm = abcMaxZCm - abcMinZCm;

      ok(
        Math.abs(actualHairHeightCm - expectedHairHeightCm) <
          expectedHairHeightCm * 0.08 &&
          actualHairHeightCm > 24.0,
        `transferred hair height must preserve scaled ~25-28 cm silhouette (no 20.75 cm polar compression!), got ${actualHairHeightCm.toFixed(2)} cm vs expected ${expectedHairHeightCm.toFixed(2)} cm`
      );

      // Nape lower edge relative to destination ear midpoint Y must match scaled source nape drop within < 9.5 mm (never +44.8 mm too high!)
      const srcAlignedEarY =
        alignment!.sourceLandmarks.earMidpoint[1];
      const srcNapeDropBelowEarNorm = srcAlignedEarY - srcNapeMinY;
      const normToDestCm =
        ((destHead.trueCrownWorldY - destHead.trueEarMidpointWorld[1]) /
          (alignment!.referenceLandmarks.crownApex[1] -
            alignment!.referenceLandmarks.earMidpoint[1]) /
          alignment!.refToSrcScale) *
        100;
      const expectedDestNapeZCm =
        destHead.trueEarMidpointWorld[1] * 100 -
        srcNapeDropBelowEarNorm * normToDestCm;
      const napeErrorCm = Math.abs(abcNapeMinZCm - expectedDestNapeZCm);
      ok(
        napeErrorCm < 0.95,
        `nape lower edge must track original anatomical level relative to ears (< 9.5 mm), got error=${(napeErrorCm * 10).toFixed(2)} mm (actual=${abcNapeMinZCm.toFixed(2)} cm vs expected=${expectedDestNapeZCm.toFixed(2)} cm)`
      );

      ok(
        leftTempleCount >= 55 && rightTempleCount >= 55,
        `both left and right temples must retain dense transferred coverage (no bald temples), got left=${leftTempleCount}, right=${rightTempleCount}`
      );

      ok(
        maxPreviewVsAbcCm < 1e-4 && maxZipVsAbcCm < 1e-5,
        `Physical Preview, Direct .ABC, and Blender .ZIP must share the exact same transferred result (prevDiff=${maxPreviewVsAbcCm}, zipDiff=${maxZipVsAbcCm})`
      );

      // 5. Verify user 3D overlay fine-tuning (`offsetXMm/YMm/ZMm` / `scale` / `pitchDeg`) shifts root anchors predictably
      const adjusted = {
        ...createDefaultReferenceOverlayAdjustment(),
        offsetYMm: 4, // +4 mm upward overlay shift on source
      };
      pipeline.setReferenceOverlayAdjustment(adjusted);
      const abcShiftedBytes = new Uint8Array(
        await pipeline
          .exportGroomAlembic(
            'ue5MetaHumanCentimeters',
            cfg.geometry.strandWidth,
            cfg.geometry.tipTaperPower,
            scalpOnly
          )
          .arrayBuffer()
      );
      const shiftedAbc = inspectAlembicGroomArchive(abcShiftedBytes);
      // Moving the reference head +4 mm UP relative to the source hair shifts projected hair anchors slightly LOWER on the skull
      ok(
        shiftedAbc.objects.RenderStrands.positions[2] !==
          abcRender.positions[2],
        'adjusting Reference Head 3D overlay must rebake LOD0 root anchors and update transferred export'
      );

      preview.hairGeometry.dispose();
      preview.guidesGeometry.dispose();
    } finally {
      out.hairGeometry.dispose();
      out.mannequinGeometry.dispose();
      refHead.dispose();
      destHead.dispose();
      bust.dispose();
    }
  }
);

test(
  'Explicitly rejects mismatched destination LOD0 topology (both triangleCount mismatch and same-count index connectivity mismatch) across pipeline and StudioPlugin',
  { timeout: 15000 },
  () => {
    const bust = buildFullHeightNapeAndTempleSourceBust();
    const refHead = buildProceduralLod0HeadMesh({
      uvMode: 'refLayout',
      subdividePosteriorEarHelix: false,
    });
    const wrongCountHead = buildProceduralLod0HeadMesh({
      uvMode: 'destLayout',
      subdividePosteriorEarHelix: false,
      appendExtraTriangleForCountMismatchTest: true,
    });
    const wrongConnectivityHead = buildProceduralLod0HeadMesh({
      uvMode: 'destLayout',
      subdividePosteriorEarHelix: false,
      flipOneDiagonalForMismatchTest: true,
    });

    const cfg = createDefaultPipelineConfig();
    cfg.trace.strandCount = 360;
    cfg.trace.segments = 10;

    const scene = new THREE_WEBGPU.Scene();
    const subjectRoot = new THREE_WEBGPU.Group();
    const leftClipGroup = new THREE_WEBGPU.ClippingGroup();
    const rightClipGroup = new THREE_WEBGPU.ClippingGroup();
    subjectRoot.add(leftClipGroup, rightClipGroup);
    scene.add(subjectRoot);
    const perspCam = new THREE_WEBGPU.PerspectiveCamera(38, 16 / 9, 0.05, 60);
    const orthoCam = new THREE_WEBGPU.OrthographicCamera(-2, 2, 2, -2, -60, 60);

    const mockCtx: StudioPluginContext = {
      engine: {
        applyEnvironmentSettings: () => {},
      } as unknown as StudioPluginContext['engine'],
      scene,
      subjectRoot,
      leftClipGroup,
      rightClipGroup,
      getActiveCamera: () => perspCam,
      getPerspCamera: () => perspCam,
      getOrthoCamera: () => orthoCam,
      getProjection: () => 'perspective',
      getManipMode: () => 'orbit',
      isSoftwareRasterizer: () => true,
      getSunDirection: (target = new THREE_WEBGPU.Vector3()) =>
        target.set(0.4, 0.8, 0.5).normalize(),
      setOrbitEnabled: () => {},
      setCanvasCursor: () => {},
      setSplitPlane: () => {},
      attachCustomGizmo: () => {},
      detachCustomGizmo: () => {},
      isTransformGizmoHovered: () => false,
      isTransformGizmoDragging: () => false,
      getTransformGizmoObject: () => undefined,
      frameSubject: () => {},
      requestRender: () => {},
    };

    const pluginDef = createMesh2HairStudioPlugin({
      initialConfig: cfg,
      callbacks: { onStatsChange: () => {} },
      initialViewport: {
        displayMode: 'converted',
        baseMeshVisibility: 'faceOnly',
        showSemanticZones: false,
        showMacroLocks: false,
        showFlowGuides: false,
        showGrowthZone: false,
        showGrid: true,
        splitPosition: 0,
        sunAzimuth: 38,
        sunElevation: 48,
      },
    });
    const instance = pluginDef.activate(mockCtx);
    const api = instance.api!;
    const internalHooks = instance as unknown as {
      setReferenceHeadObject: (
        root: THREE_WEBGPU.Object3D | null,
        name?: string
      ) => unknown;
      setTargetHeadObject: (
        root: THREE_WEBGPU.Object3D | null,
        name?: string
      ) => unknown;
    };

    try {
      instance.onModelLoaded!(
        bust.group as unknown as THREE_WEBGPU.Object3D,
        'Tripo-raw-head-hair-beard.glb'
      );
      internalHooks.setReferenceHeadObject(
        refHead.group as unknown as THREE_WEBGPU.Object3D,
        'ref-lod0.glb'
      );

      // Verify 3D Reference Overlay toggles cleanly without crashing
      api.setReferenceOverlayVisible(true);
      equal(api.isReferenceOverlayVisible(), true);
      api.previewReferenceOverlayAdjustment({
        ...createDefaultReferenceOverlayAdjustment(),
        pitchDeg: 2.5,
      });
      api.setReferenceOverlayVisible(false);

      const scalpOnly = createGroomExportFilter('scalpOnly');
      api.setWizardStep('export');

      // Case A: Different triangle count
      internalHooks.setTargetHeadObject(
        wrongCountHead.group as unknown as THREE_WEBGPU.Object3D,
        'wrong-count-head.glb'
      );
      const compatCount = api.getTopologyCompatibility()!;
      equal(compatCount.compatible, false);
      equal(compatCount.reason, 'triangleCountMismatch');

      // Viewport preview & metrics must safely return null instead of crashing render ticks
      api.setExportPreview({
        enabled: true,
        showGuides: false,
        showTargetHead: true,
        compareSource: false,
        targetImportFrame: 'ue5InterchangeXZY',
        filter: scalpOnly,
        transform: createDefaultGroomExportTransform(),
      });
      equal(api.getPhysicalExportMetrics(scalpOnly), null);
      equal(api.getExportBoundsCm(scalpOnly), null);

      throws(
        () => api.exportGroomAlembic('ue5MetaHumanCentimeters', scalpOnly),
        (err: unknown) => err instanceof TargetTopologyMismatchError
      );
      throws(
        () =>
          api.exportBlenderMetaHumanZip({
            coordinateSpace: 'ue5MetaHumanCentimeters',
            exportFilter: scalpOnly,
          }),
        (err: unknown) => err instanceof TargetTopologyMismatchError
      );

      // Case B: Identical triangle count, different index buffer connectivity!
      internalHooks.setTargetHeadObject(
        wrongConnectivityHead.group as unknown as THREE_WEBGPU.Object3D,
        'rewired-index-head.glb'
      );
      const compatIndex = api.getTopologyCompatibility()!;
      equal(compatIndex.compatible, false);
      equal(
        compatIndex.actualTriangles,
        compatIndex.expectedTriangles
      );
      equal(compatIndex.reason, 'topologyConnectivityMismatch');

      throws(
        () => api.exportGroomAlembic('ue5MetaHumanCentimeters', scalpOnly),
        (err: unknown) => err instanceof TargetTopologyMismatchError
      );
    } finally {
      instance.dispose?.();
      refHead.dispose();
      wrongCountHead.dispose();
      wrongConnectivityHead.dispose();
      bust.dispose();
    }
  }
);

test(
  'Project JSON persistence round-trips ReferenceOverlayAdjustment and baked LOD0 root anchors so a fresh session transfers bit-identically onto compatible MetaHuman targets',
  { timeout: 15000 },
  async () => {
    const bust = buildFullHeightNapeAndTempleSourceBust();
    const refHead = buildProceduralLod0HeadMesh({
      cranialScale: [1, 1, 1],
      uvMode: 'refLayout',
      subdividePosteriorEarHelix: false,
    });
    const destHead = buildProceduralLod0HeadMesh({
      cranialScale: [1.05, 1.03, 1.02],
      worldOffset: [-0.04, 1.66, 0.03],
      uvMode: 'destLayout',
      subdividePosteriorEarHelix: false,
    });

    const cfg = createDefaultPipelineConfig();
    cfg.trace.strandCount = 480;
    cfg.trace.segments = 12;
    const scalpOnly = createGroomExportFilter('scalpOnly');

    const pipeA = new Mesh2HairPipeline();
    pipeA.setSource(bust.group, 'Tripo-raw-head-hair-beard.glb');
    const outA = pipeA.run(cfg);

    const pipeB = new Mesh2HairPipeline();
    pipeB.setSource(bust.group, 'Tripo-raw-head-hair-beard.glb');
    const outB = pipeB.run(cfg);

    try {
      pipeA.setReferenceHead(refHead.group, 'persisted-ref-head.glb');
      const customOverlay = {
        ...createDefaultReferenceOverlayAdjustment(),
        scale: 1.015,
        offsetXMm: 1.5,
        offsetYMm: -2.0,
        offsetZMm: 2.5,
        pitchDeg: -1.5,
      };
      pipeA.setReferenceOverlayAdjustment(customOverlay);
      pipeA.setTargetHead(destHead.group, 'dest-head.glb', 'ue5InterchangeXZY');

      const abcOriginal = new Uint8Array(
        await pipeA
          .exportGroomAlembic(
            'ue5MetaHumanCentimeters',
            cfg.geometry.strandWidth,
            cfg.geometry.tipTaperPower,
            scalpOnly
          )
          .arrayBuffer()
      );

      // Serialize full Mesh2HairProjectFileV1 JSON including baked LOD0 anchors & overlay adjustment
      const projectDoc = createProjectDocumentV1({
        sourceModelName: 'Tripo-raw-head-hair-beard.glb',
        activeExample: null,
        activePreset: 'sculpted',
        exportSpace: 'ue5MetaHumanCentimeters',
        config: cfg,
        exportDestination: 'unreal',
        exportFilter: scalpOnly,
        exportTransform: createDefaultGroomExportTransform(),
        targetImportFrame: 'ue5InterchangeXZY',
        referenceOverlayAdjustment: pipeA.getReferenceOverlayAdjustment(),
        referenceAnchors: pipeA.getSerializedReferenceAnchors(),
      });
      const jsonText = serializeProjectToJsonString(projectDoc);
      const restoredDoc = parseProjectFromJsonString(jsonText);

      equal(restoredDoc.format, 'mesh2hair.project.v1');
      equal(restoredDoc.referenceOverlayAdjustment.scale, 1.015);
      equal(restoredDoc.referenceOverlayAdjustment.offsetXMm, 1.5);
      equal(restoredDoc.referenceOverlayAdjustment.offsetYMm, -2.0);
      equal(restoredDoc.referenceOverlayAdjustment.offsetZMm, 2.5);
      equal(restoredDoc.referenceOverlayAdjustment.pitchDeg, -1.5);
      ok(
        restoredDoc.referenceAnchors !== null,
        'expected persisted serialized referenceAnchors in project JSON'
      );

      // Restore anchors directly into fresh `pipeB` WITHOUT loading `refHead.group`, then attach `destHead`!
      const applied = pipeB.setSerializedReferenceAnchors(
        restoredDoc.referenceAnchors
      );
      ok(applied !== null, 'expected restored ReferenceRootAnchorSet');
      pipeB.setTargetHead(destHead.group, 'dest-head.glb', 'ue5InterchangeXZY');
      equal(pipeB.verifyCurrentTargetTopology()?.compatible, true);

      const abcRestored = new Uint8Array(
        await pipeB
          .exportGroomAlembic(
            'ue5MetaHumanCentimeters',
            cfg.geometry.strandWidth,
            cfg.geometry.tipTaperPower,
            scalpOnly
          )
          .arrayBuffer()
      );

      const parsedOrig = inspectAlembicGroomArchive(abcOriginal);
      const parsedRest = inspectAlembicGroomArchive(abcRestored);
      equal(
        parsedRest.objects.RenderStrands.positions.length,
        parsedOrig.objects.RenderStrands.positions.length
      );
      let maxPersistedPosDiffCm = 0;
      for (
        let i = 0;
        i < parsedOrig.objects.RenderStrands.positions.length;
        i++
      ) {
        maxPersistedPosDiffCm = Math.max(
          maxPersistedPosDiffCm,
          Math.abs(
            parsedRest.objects.RenderStrands.positions[i] -
              parsedOrig.objects.RenderStrands.positions[i]
          )
        );
      }
      ok(
        maxPersistedPosDiffCm < 1e-4,
        `Restored project .ABC positions must match within <1e-4 cm (sub-micron), got ${maxPersistedPosDiffCm} cm`
      );
      for (
        let i = 0;
        i < parsedOrig.objects.RenderStrands.groomRootUv.length;
        i++
      ) {
        ok(
          Math.abs(
            parsedRest.objects.RenderStrands.groomRootUv[i] -
              parsedOrig.objects.RenderStrands.groomRootUv[i]
          ) < 1e-6,
          `Restored project .ABC RenderStrands.groomRootUv[${i}] differed`
        );
      }
    } finally {
      outA.hairGeometry.dispose();
      outA.mannequinGeometry.dispose();
      outB.hairGeometry.dispose();
      outB.mannequinGeometry.dispose();
      refHead.dispose();
      destHead.dispose();
      bust.dispose();
    }
  }
);

test(
  'Blender helper executes cleanly under CLI `blender --python` from an unrelated working directory: resolves adjacent JSON via __file__, uses temp_override when context.window is None, and matches Direct .ABC',
  { timeout: 15000 },
  async () => {
    const bust = buildFullHeightNapeAndTempleSourceBust();
    const refHead = buildProceduralLod0HeadMesh({
      uvMode: 'refLayout',
      subdividePosteriorEarHelix: false,
    });
    const destHead = buildProceduralLod0HeadMesh({
      cranialScale: [1.04, 1.02, 1.03],
      worldOffset: [0.03, 1.65, -0.02],
      uvMode: 'destLayout',
      subdividePosteriorEarHelix: false,
    });

    const cfg = createDefaultPipelineConfig();
    cfg.trace.strandCount = 360;
    cfg.trace.segments = 10;
    const scalpOnly = createGroomExportFilter('scalpOnly');

    const pipeline = new Mesh2HairPipeline();
    pipeline.setSource(bust.group, 'cli_python_repro');
    const out = pipeline.run(cfg);

    const baseTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm2h-cli-py-'));
    const zipExtractDir = path.join(baseTmp, 'extracted_bundle');
    const unrelatedCwdDir = path.join(baseTmp, 'unrelated_cwd');
    fs.mkdirSync(zipExtractDir, { recursive: true });
    fs.mkdirSync(unrelatedCwdDir, { recursive: true });

    try {
      pipeline.setReferenceHead(refHead.group, 'ref-lod0.glb');
      pipeline.setTargetHead(
        destHead.group,
        'dest-lod0.glb',
        'ue5InterchangeXZY'
      );

      const directBytes = new Uint8Array(
        await pipeline
          .exportGroomAlembic(
            'ue5MetaHumanCentimeters',
            cfg.geometry.strandWidth,
            cfg.geometry.tipTaperPower,
            scalpOnly
          )
          .arrayBuffer()
      );
      const directAbc = inspectAlembicGroomArchive(directBytes);

      const zipOut = pipeline.exportBlenderMetaHumanZipBytes({
        locale: 'en',
        coordinateSpace: 'ue5MetaHumanCentimeters',
        baseStrandWidth: cfg.geometry.strandWidth,
        facialStrandWidth: cfg.geometry.facialStrandWidth,
        physicalFiberDiameterMm: cfg.geometry.physicalFiberDiameterMm,
        tipTaperPower: cfg.geometry.tipTaperPower,
        allowedGroups: scalpOnly,
      });
      const entries = inspectZipArchive(zipOut.zipBytes);
      for (const entry of entries) {
        fs.writeFileSync(
          path.join(zipExtractDir, entry.filename),
          entry.text(),
          'utf-8'
        );
      }

      const pyPath = path.join(zipExtractDir, zipOut.filenames.pyFilename);
      const reportPath = path.join(baseTmp, 'cli_report.json');
      const harnessPath = path.join(unrelatedCwdDir, 'cli_blender_runner.py');

      // Simulates `blender --background --python /path/to/extracted_bundle/import_<model>_to_metahuman.py`:
      // - Current working directory is `unrelatedCwdDir` (NOT `zipExtractDir`!)
      // - `bpy.data.texts` is empty `[]`, `bpy.data.filepath` is `""`, `bpy.context.space_data` is `None`
      // - `bpy.context.window` is `None` and `bpy.context.active_object` is `None` (window lives on `window_managers[0].windows[0]`)
      // - `bpy.ops.wm.alembic_export` raises RuntimeError unless called inside `bpy.context.temp_override(...)`!
      fs.writeFileSync(
        harnessPath,
        `import sys, types, json, runpy, contextlib

bpy = types.ModuleType("bpy")
override_active = {"depth": 0, "last_kwargs": None}
created_objects = []
abc_capture = {}

class AttrData:
    def __init__(self):
        self.prop_name = None
        self.values = []
    def foreach_set(self, prop, seq):
        self.prop_name = prop
        self.values = [float(x) if isinstance(x, float) else x for x in seq]

class Attr:
    def __init__(self, name, typ, domain):
        self.name = name
        self.type = typ
        self.domain = domain
        self.data = AttrData()

class AttrGroup(dict):
    def new(self, name, type, domain):
        a = Attr(name, type, domain)
        self[name] = a
        return a

class PointsCollection:
    def __init__(self):
        self.position = []
        self.radius = []
    def foreach_set(self, prop, seq):
        setattr(self, prop, [float(x) for x in seq])

class HairCurvesData:
    def __init__(self, name):
        self.name = name
        self.points = PointsCollection()
        self.attributes = AttrGroup()
        self.surface = None
        self.surface_uv_map = ""
    def add_curves(self, lengths):
        self.curve_lengths = list(lengths)
    def update_tag(self):
        pass

class BlenderObj:
    def __init__(self, name, data):
        self.name = name
        self.data = data
        self.type = "CURVES"
        self.selected = False
    def select_set(self, val, view_layer=None):
        self.selected = bool(val)

class ObjectsFactory:
    def new(self, name, data):
        o = BlenderObj(name, data)
        created_objects.append(o)
        return o

class ViewLayerObjects(list):
    def __init__(self):
        super().__init__()
        self.active = None

vl_objs = ViewLayerObjects()
mock_vl = types.SimpleNamespace(objects=vl_objs, update=lambda: None)
mock_coll = types.SimpleNamespace(objects=types.SimpleNamespace(link=lambda obj: vl_objs.append(obj)))
mock_scene = types.SimpleNamespace(frame_current=1, view_layers=[mock_vl], collection=mock_coll)
mock_screen = types.SimpleNamespace(areas=[])
mock_win = types.SimpleNamespace(screen=mock_screen, scene=mock_scene, view_layer=mock_vl)
mock_wm = types.SimpleNamespace(windows=[mock_win])

@contextlib.contextmanager
def temp_override(**kwargs):
    override_active["depth"] += 1
    override_active["last_kwargs"] = list(kwargs.keys())
    try:
        yield
    finally:
        override_active["depth"] -= 1

class RnaProp:
    def __init__(self, ident):
        self.identifier = ident

class AlembicExportOp:
    def __call__(self, **kwargs):
        if override_active["depth"] <= 0:
            raise RuntimeError("Operator bpy.ops.wm.alembic_export.poll() failed, context is incorrect (missing temp_override)")
        obj = created_objects[0]
        pos = obj.data.points.position
        emitted_P = []
        for i in range(0, len(pos), 3):
            emitted_P.extend([pos[i], pos[i + 2], -pos[i + 1]])
        abc_capture["kwargs"] = kwargs
        abc_capture["override_keys"] = override_active["last_kwargs"]
        abc_capture["emitted_P"] = emitted_P
        abc_capture["groom_root_uv"] = list(obj.data.attributes["groom_root_uv"].data.values)
        return {"FINISHED"}
    def get_rna_type(self):
        return types.SimpleNamespace(properties=[
            RnaProp("filepath"),
            RnaProp("selected"),
            RnaProp("curves_as_mesh"),
            RnaProp("export_hair"),
            RnaProp("export_custom_properties"),
            RnaProp("global_scale"),
            RnaProp("start"),
            RnaProp("end"),
        ])

bpy.data = types.SimpleNamespace(
    texts=[],
    filepath="",
    window_managers=[mock_wm],
    scenes=[mock_scene],
    hair_curves=types.SimpleNamespace(new=lambda name: HairCurvesData(name)),
    objects=ObjectsFactory(),
)
bpy.path = types.SimpleNamespace(abspath=lambda p: p)
# Strict CLI --python context: window=None, screen=None, space_data=None, collection=None, view_layer=None!
bpy.context = types.SimpleNamespace(
    window_manager=None,
    window=None,
    screen=None,
    space_data=None,
    scene=None,
    view_layer=None,
    collection=None,
    active_object=None,
    mode="OBJECT",
    temp_override=temp_override,
)
bpy.ops = types.SimpleNamespace(
    object=types.SimpleNamespace(mode_set=lambda mode="OBJECT": None),
    wm=types.SimpleNamespace(alembic_export=AlembicExportOp()),
)
sys.modules["bpy"] = bpy
sys.argv = ["blender", "--background", "--python", ${JSON.stringify(pyPath)}]

runpy.run_path(${JSON.stringify(pyPath)}, run_name="__main__")

with open(${JSON.stringify(reportPath)}, "w", encoding="utf-8") as f:
    json.dump(abc_capture, f)
`
      );

      // Execute from `unrelatedCwdDir` so CWD fallback CANNOT find the JSON — `__file__` MUST resolve it!
      const res = spawnSync('python3', [harnessPath], {
        cwd: unrelatedCwdDir,
        encoding: 'utf-8',
      });
      equal(
        res.status,
        0,
        `Blender CLI --python execution failed: ${res.stderr || res.stdout}`
      );

      const report = JSON.parse(fs.readFileSync(reportPath, 'utf-8')) as {
        kwargs: Record<string, unknown>;
        override_keys: string[];
        emitted_P: number[];
        groom_root_uv: number[];
      };

      // Verified temp_override received resolved window/scene/view_layer/selected_objects/active_object
      ok(
        report.override_keys.includes('window') &&
          report.override_keys.includes('scene') &&
          report.override_keys.includes('view_layer') &&
          report.override_keys.includes('selected_objects') &&
          report.override_keys.includes('active_object'),
        `expected full temp_override keys under CLI --python, got ${JSON.stringify(report.override_keys)}`
      );
      equal(
        report.kwargs.filepath,
        path.join(zipExtractDir, zipOut.filenames.abcFilename),
        'exported .abc must be written adjacent to the resolved JSON inside zipExtractDir'
      );
      equal(report.kwargs.start, 1);
      equal(report.kwargs.end, 1);

      // Verify emitted positions & destination FLOAT2 UVs match Direct .ABC 1:1
      const directGuides = directAbc.objects.Guides;
      const directRender = directAbc.objects.RenderStrands;
      const nGuidePts = directGuides.positions.length;
      equal(
        report.emitted_P.length,
        nGuidePts + directRender.positions.length
      );

      let maxCoordDiffCm = 0;
      for (let i = 0; i < report.emitted_P.length; i++) {
        const expected =
          i < nGuidePts
            ? directGuides.positions[i]
            : directRender.positions[i - nGuidePts];
        maxCoordDiffCm = Math.max(
          maxCoordDiffCm,
          Math.abs(report.emitted_P[i] - expected)
        );
      }
      ok(
        maxCoordDiffCm < 1e-4,
        `CLI --python Blender export must match Direct .ABC positions 1:1, maxDiff=${maxCoordDiffCm} cm`
      );

      const nGuideUvs = directGuides.groomRootUv.length;
      let maxUvDiff = 0;
      for (let i = 0; i < report.groom_root_uv.length; i++) {
        const expectedUv =
          i < nGuideUvs
            ? directGuides.groomRootUv[i]
            : directRender.groomRootUv[i - nGuideUvs];
        maxUvDiff = Math.max(
          maxUvDiff,
          Math.abs(report.groom_root_uv[i] - expectedUv)
        );
      }
      ok(
        maxUvDiff < 1e-6,
        `CLI --python Blender export must preserve exact destination FLOAT2 groom_root_uv, maxDiff=${maxUvDiff}`
      );
    } finally {
      fs.rmSync(baseTmp, { recursive: true, force: true });
      out.hairGeometry.dispose();
      out.mannequinGeometry.dispose();
      refHead.dispose();
      destHead.dispose();
      bust.dispose();
    }
  }
);
