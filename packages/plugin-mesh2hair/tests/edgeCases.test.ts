// Run with `bun test` from the workspace root.
import { equal, ok, throws } from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import {
  ChaosHairSimulator,
  applyBrushSculptDab,
  buildHairBufferGeometry,
  convertMeshToHair,
  countStrandsByGroomGroup,
  createDefaultChaosPhysicsConfig,
  createDefaultGroomSculptConfig,
  createDefaultPipelineConfig,
  createGroomExportFilter,
  createStylizedHairMaterial,
  ensureStrandActiveMask,
  serializeStrandCloudToAlembicBytes,
  serializeStrandCloudToJSON,
  updateHairShaderUniforms,
  type SculptViewportContext,
  type SegmentedHairVolume,
  type TracedStrandCloud,
} from '../src/mesh2hair';
import { evaluateCranialPolarityAt } from '../src/mesh2hair/stages/3_regionSegmenter';
import {
  computeCurvePointTangent,
  stepNormalBishopFrame,
  stepSideBishopFrame,
} from '../src/mesh2hair/strandFrameMath';

function assertAllFinite(arr: ArrayLike<number>, label: string): void {
  for (let i = 0; i < arr.length; i++) {
    ok(Number.isFinite(arr[i]), `${label}[${i}] is not finite: ${arr[i]}`);
  }
}

function assertOrthonormalRightHandedFrame(
  tx: number,
  ty: number,
  tz: number,
  sx: number,
  sy: number,
  sz: number,
  nx: number,
  ny: number,
  nz: number,
  context: string
): void {
  const tLen = Math.hypot(tx, ty, tz);
  const sLen = Math.hypot(sx, sy, sz);
  const nLen = Math.hypot(nx, ny, nz);
  ok(Math.abs(tLen - 1) < 1e-5, `${context}: tangent not unit (${tLen})`);
  ok(Math.abs(sLen - 1) < 1e-5, `${context}: side not unit (${sLen})`);
  ok(Math.abs(nLen - 1) < 1e-5, `${context}: normal not unit (${nLen})`);

  const ts = tx * sx + ty * sy + tz * sz;
  const tn = tx * nx + ty * ny + tz * nz;
  const sn = sx * nx + sy * ny + sz * nz;
  ok(Math.abs(ts) < 1e-5, `${context}: T·S not 0 (${ts})`);
  ok(Math.abs(tn) < 1e-5, `${context}: T·N not 0 (${tn})`);
  ok(Math.abs(sn) < 1e-5, `${context}: S·N not 0 (${sn})`);

  // Canonical right-handed invariant: side = T × N  and  N = S × T
  const cx = ty * nz - tz * ny;
  const cy = tz * nx - tx * nz;
  const cz = tx * ny - ty * nx;
  const handedness = cx * sx + cy * sy + cz * sz;
  ok(handedness > 0.9999, `${context}: frame not right-handed (${handedness})`);
}

function makeMinimalVolume(noseX = 0): SegmentedHairVolume {
  return {
    semantics: {
      faceUnit: 0.4,
      noseTip: [noseX, 1.1, 0.35],
      craniumCenter: [noseX, 1.25, 0],
      craniumRadii: [0.28, 0.34, 0.3],
      earCenter: [0.28, 1.1, -0.02],
      earRadii: [0.04, 0.08, 0.05],
      browY: 1.22,
      chinY: 0.85,
      mouthCleftY: 0.98,
      foreheadHairlineY: 1.42,
      resolvedHairstyle: 'shortMedium',
      isCustomRootPoints: true,
      hairRootPoints: [[noseX, 1.59, 0]],
    },
  } as unknown as SegmentedHairVolume;
}

function buildSculptContext(options: {
  cameraPos: THREE.Vector3;
  lookAt: THREE.Vector3;
  up?: THREE.Vector3;
  modelScale?: number;
  isPerspective: boolean;
  fovDeg?: number;
  orthoHeight?: number;
  width?: number;
  height?: number;
}): SculptViewportContext {
  const width = options.width ?? 800;
  const height = options.height ?? 600;
  const aspect = width / height;
  const scale = options.modelScale ?? 1;
  const up = options.up ?? new THREE.Vector3(0, 1, 0);

  const modelMatrix = new THREE.Matrix4().makeScale(scale, scale, scale);
  const invModelMatrix = modelMatrix.clone().invert();

  let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  const fovDeg = options.fovDeg ?? 45;
  const orthoHeight = options.orthoHeight ?? 2.4 * scale;

  if (options.isPerspective) {
    camera = new THREE.PerspectiveCamera(fovDeg, aspect, 0.01, 1000 * scale);
  } else {
    const halfH = orthoHeight * 0.5;
    const halfW = halfH * aspect;
    camera = new THREE.OrthographicCamera(
      -halfW,
      halfW,
      halfH,
      -halfH,
      0.01,
      1000 * scale
    );
  }

  camera.up.copy(up);
  camera.position.copy(options.cameraPos);
  camera.lookAt(options.lookAt);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();

  const mvpMatrix = new THREE.Matrix4()
    .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    .multiply(modelMatrix);

  const basisX = new THREE.Vector3();
  const basisY = new THREE.Vector3();
  const basisZ = new THREE.Vector3();
  camera.matrixWorld.extractBasis(basisX, basisY, basisZ);

  return {
    mvpMatrix,
    invModelMatrix,
    cameraWorldPos: camera.position.clone(),
    cameraWorldForward: basisZ.clone().negate().normalize(),
    cameraWorldRight: basisX.clone().normalize(),
    cameraWorldUp: basisY.clone().normalize(),
    isPerspective: options.isPerspective,
    fovRad: THREE.MathUtils.degToRad(fovDeg),
    orthoHeight,
    width,
    height,
  };
}

function projectPointToCanvas(
  ctx: SculptViewportContext,
  x: number,
  y: number,
  z: number
): [number, number] {
  const e = ctx.mvpMatrix.elements;
  const w = e[3] * x + e[7] * y + e[11] * z + e[15];
  const ndcX = (e[0] * x + e[4] * y + e[8] * z + e[12]) / w;
  const ndcY = (e[1] * x + e[5] * y + e[9] * z + e[13]) / w;
  return [(ndcX + 1) * 0.5 * ctx.width, (1 - ndcY) * 0.5 * ctx.height];
}

test('strandFrameMath resolves collinear tangents across all cardinal and diagonal axes without NaN or collapse', () => {
  const rawDirs: [number, number, number][] = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
    [1, 1, 1],
    [-1, 1, -1],
    [0, 0.7071, 0.7071],
  ];
  const out = new Float64Array(6);

  for (const [dx, dy, dz] of rawDirs) {
    const len = Math.hypot(dx, dy, dz);
    const tx = dx / len;
    const ty = dy / len;
    const tz = dz / len;

    // Parallel, anti-parallel, and zero reference normals / side vectors
    for (const sign of [1, -1, 0]) {
      stepNormalBishopFrame(
        tx,
        ty,
        tz,
        tx * sign,
        ty * sign,
        tz * sign,
        tx * sign,
        ty * sign,
        tz * sign,
        out
      );
      assertAllFinite(out, 'stepNormalBishopFrame');
      assertOrthonormalRightHandedFrame(
        tx,
        ty,
        tz,
        out[0],
        out[1],
        out[2],
        out[3],
        out[4],
        out[5],
        `stepNormal(${dx},${dy},${dz}; sign=${sign})`
      );

      stepSideBishopFrame(
        tx,
        ty,
        tz,
        tx * sign,
        ty * sign,
        tz * sign,
        out
      );
      assertAllFinite(out, 'stepSideBishopFrame');
      assertOrthonormalRightHandedFrame(
        tx,
        ty,
        tz,
        out[0],
        out[1],
        out[2],
        out[3],
        out[4],
        out[5],
        `stepSide(${dx},${dy},${dz}; sign=${sign})`
      );
    }
  }
});

test('computeCurvePointTangent recovers cleanly from duplicate control points and fully collapsed strands', () => {
  // Points 1 and 2 coincide; point 3 advances along +Z
  const dupCurve = new Float32Array([
    0, 0, 0,
    0, 0, 1,
    0, 0, 1,
    0, 0, 2,
  ]);
  const tOut = new Float64Array(3);
  for (let p = 0; p < 4; p++) {
    computeCurvePointTangent(dupCurve, 0, 4, p, tOut, 0, 1, 0);
    assertAllFinite(tOut, `dupCurve point ${p}`);
    ok(Math.abs(tOut[2] - 1) < 1e-6, `expected +Z tangent at point ${p}, got ${tOut[2]}`);
  }

  // Completely collapsed single-point strand falls back to normalized fallback direction
  const collapsed = new Float32Array([3, -2, 5, 3, -2, 5, 3, -2, 5]);
  for (let p = 0; p < 3; p++) {
    computeCurvePointTangent(collapsed, 0, 3, p, tOut, 0, 0, 2);
    assertAllFinite(tOut, `collapsed point ${p}`);
    ok(Math.abs(Math.hypot(tOut[0], tOut[1], tOut[2]) - 1) < 1e-6);
    ok(Math.abs(tOut[2] - 1) < 1e-6);
  }
});

test('high-segment strand tracing (>128 points per strand) dynamically grows scratch buffers without tip truncation', () => {
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.5, 24, 18),
    new THREE.MeshStandardMaterial({ color: 0x4b3222 })
  );
  head.position.set(0, 1.35, 0);
  const group = new THREE.Group();
  group.add(head);

  const output = convertMeshToHair(group, {
    segmentation: { useChromaKey: false },
    trace: {
      strandCount: 36,
      segments: 140, // pointsPerStrand = 141 > 128
      strandLength: 0.35,
    },
    geometry: {
      geometryType: 'ribbons',
    },
  });

  equal(output.strands.pointsPerStrand, 141);
  ok(output.strands.strandCount > 0);
  assertAllFinite(output.strands.positions, 'high-segment positions');
  assertAllFinite(output.strands.tangents, 'high-segment tangents');
  assertAllFinite(output.strands.sideVectors, 'high-segment sideVectors');
  assertAllFinite(output.strands.fiberNormals, 'high-segment fiberNormals');

  // Verify every consecutive segment past index 128 is smooth and never zero-truncated
  const P = output.strands.pointsPerStrand;
  for (let s = 0; s < output.strands.strandCount; s++) {
    let totalLen = 0;
    let maxStepPast126 = 0;
    for (let p = 1; p < P; p++) {
      const i0 = (s * P + p - 1) * 3;
      const i1 = (s * P + p) * 3;
      const step = Math.hypot(
        output.strands.positions[i1] - output.strands.positions[i0],
        output.strands.positions[i1 + 1] - output.strands.positions[i0 + 1],
        output.strands.positions[i1 + 2] - output.strands.positions[i0 + 2]
      );
      totalLen += step;
      if (p >= 127 && step > maxStepPast126) maxStepPast126 = step;
    }
    const pTip = (s * P + (P - 1)) * 3;
    const tipDistFromOrigin = Math.hypot(
      output.strands.positions[pTip],
      output.strands.positions[pTip + 1],
      output.strands.positions[pTip + 2]
    );
    ok(totalLen > 0.15, `strand ${s} arc length too short (${totalLen})`);
    ok(tipDistFromOrigin > 0.05, `strand ${s} tip collapsed to origin`);
    ok(
      maxStepPast126 < totalLen * 0.06,
      `strand ${s} had discontinuity past point 128 (step=${maxStepPast126}, total=${totalLen})`
    );
  }

  output.hairGeometry.dispose();
  output.mannequinGeometry.dispose();
  head.geometry.dispose();
  (head.material as THREE.Material).dispose();
});

test('malformed, empty, NaN-corrupted, and 100% chroma-green meshes never emit NaNs or crash', () => {
  // 1. Empty group (0 meshes)
  const emptyOut = convertMeshToHair(new THREE.Group(), {
    trace: { strandCount: 32 },
  });
  equal(emptyOut.strands.strandCount, 0);
  equal(emptyOut.hairGeometry.getAttribute('position').count, 0);
  emptyOut.hairGeometry.dispose();
  emptyOut.mannequinGeometry.dispose();

  // 2. Corrupt mesh with NaN/Infinity positions, zero normals, NaN UVs, out-of-bounds indices, and 2x2 1-channel DataTexture
  const baseSphere = new THREE.SphereGeometry(0.45, 16, 12);
  const posAttr = baseSphere.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = baseSphere.getAttribute('normal') as THREE.BufferAttribute;
  const uvAttr = baseSphere.getAttribute('uv') as THREE.BufferAttribute;

  // Inject corrupt values on vertex 0 and vertex 1
  posAttr.setXYZ(0, Number.NaN, 1.0, 0.0);
  normAttr.setXYZ(1, 0, 0, 0);
  normAttr.setXYZ(2, Number.NaN, Number.POSITIVE_INFINITY, 0);
  uvAttr.setXY(1, Number.NaN, Number.NEGATIVE_INFINITY);
  uvAttr.setXY(2, Number.POSITIVE_INFINITY, Number.NaN);
  // Poison cached boundingBox with NaN to ensure Stage 1 computes clean finite bounds independently
  baseSphere.boundingBox = new THREE.Box3(
    new THREE.Vector3(Number.NaN, -1, -1),
    new THREE.Vector3(Number.NaN, 1, 1)
  );

  // Append an out-of-range triangle index triple
  const oldIdx = Array.from(baseSphere.getIndex()!.array);
  oldIdx.push(99999, 100000, 100001);
  baseSphere.setIndex(oldIdx);

  const tinyTex = new THREE.DataTexture(new Uint8Array([90, 110, 80, 100]), 2, 2);
  tinyTex.needsUpdate = true;
  const corruptMesh = new THREE.Mesh(
    baseSphere,
    new THREE.MeshStandardMaterial({ map: tinyTex, color: 0x553828 })
  );
  const corruptOut = convertMeshToHair(corruptMesh, {
    segmentation: { useChromaKey: false },
    trace: { strandCount: 40, segments: 12 },
  });

  assertAllFinite(corruptOut.surface.rawPositions, 'corrupt rawPositions');
  assertAllFinite(corruptOut.surface.rawNormals, 'corrupt rawNormals');
  assertAllFinite(corruptOut.surface.weldedPositions, 'corrupt weldedPositions');
  for (let i = 0; i < corruptOut.surface.samples.length; i++) {
    const smp = corruptOut.surface.samples[i];
    ok(
      Number.isFinite(smp.cr) &&
        Number.isFinite(smp.cg) &&
        Number.isFinite(smp.cb) &&
        Number.isFinite(smp.greenScore) &&
        Number.isFinite(smp.ftx) &&
        Number.isFinite(smp.fty) &&
        Number.isFinite(smp.ftz),
      `non-finite sample[${i}]`
    );
  }
  assertAllFinite(corruptOut.strands.positions, 'corrupt strand positions');
  assertAllFinite(corruptOut.strands.fiberNormals, 'corrupt strand fiberNormals');
  assertAllFinite(
    corruptOut.hairGeometry.getAttribute('position').array,
    'corrupt hairGeometry.position'
  );
  assertAllFinite(
    corruptOut.hairGeometry.getAttribute('normal').array,
    'corrupt hairGeometry.normal'
  );

  corruptOut.hairGeometry.dispose();
  corruptOut.mannequinGeometry.dispose();
  baseSphere.dispose();
  tinyTex.dispose();
  (corruptMesh.material as THREE.Material).dispose();

  // 3. 100% pure chroma-key green ("bald") mesh -> 0 strands + clean physics step
  const greenSphere = new THREE.Mesh(
    new THREE.SphereGeometry(0.45, 16, 12),
    new THREE.MeshStandardMaterial({ color: new THREE.Color(0, 1, 0) })
  );
  const baldOut = convertMeshToHair(greenSphere, {
    segmentation: {
      useChromaKey: true,
      chromaThreshold: 0.15,
      enableEyebrows: 'off',
      enableStubble: 'off',
    },
    trace: { strandCount: 50 },
  });
  equal(baldOut.strands.strandCount, 0);

  const sim = new ChaosHairSimulator();
  sim.bind(baldOut.strands, baldOut.volume);
  sim.step(
    1 / 60,
    createDefaultChaosPhysicsConfig(),
    baldOut.hairGeometry,
    createDefaultPipelineConfig().geometry
  );
  sim.dispose();
  baldOut.hairGeometry.dispose();
  baldOut.mannequinGeometry.dispose();
  greenSphere.geometry.dispose();
  (greenSphere.material as THREE.Material).dispose();
});

test('evaluateCranialPolarityAt returns a unit surface tangent even at the crown apex root singularity', () => {
  const vol = makeMinimalVolume(0);
  const outDir = new Float32Array(3);
  // Sample directly on the custom root hub [0, 1.59, 0] with exact vertical normal (0, 1, 0)
  evaluateCranialPolarityAt(
    0,
    1.59,
    0,
    0,
    1,
    0,
    vol.semantics,
    outDir,
    0
  );
  assertAllFinite(outDir, 'apex cranial polarity');
  const len = Math.hypot(outDir[0], outDir[1], outDir[2]);
  ok(Math.abs(len - 1) < 1e-5, `expected unit polarity vector, got ${len}`);
  // Must be orthogonal to normal (0, 1, 0) -> outDir[1] === 0
  ok(
    Math.abs(outDir[1]) < 1e-5,
    `polarity fallback leaked along normal: y=${outDir[1]}`
  );
});

test('StrandSculptEngine comb displacement is invariant to modelScale in perspective and orthographic views', () => {
  const makeTestStrand = (): TracedStrandCloud => ({
    strandCount: 1,
    pointsPerStrand: 4,
    resolvedGenerationMethod: 'macroLocks',
    positions: new Float32Array([
      0, 1.4, 0.3,
      0, 1.3, 0.32,
      0, 1.2, 0.33,
      0, 1.1, 0.34,
    ]),
    tangents: new Float32Array([0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]),
    sideVectors: new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]),
    fiberNormals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    proxyNormals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    colors: new Float32Array(12).fill(0.5),
    pointMeta: new Float32Array(12),
    strandGroupIds: new Uint8Array([0]),
    strandGuideFlags: new Uint8Array([1]),
  });

  const cfg = {
    ...createDefaultGroomSculptConfig(),
    enabled: true,
    tool: 'comb' as const,
    radiusPx: 90,
    strength: 0.7,
    avoidCollision: false,
  };

  for (const isPerspective of [true, false]) {
    const cloudScale1 = makeTestStrand();
    const cloudScale100 = makeTestStrand();

    const ctx1 = buildSculptContext({
      cameraPos: new THREE.Vector3(0, 1.25, 2.2),
      lookAt: new THREE.Vector3(0, 1.25, 0),
      modelScale: 1,
      isPerspective,
      orthoHeight: 1.6,
    });
    const ctx100 = buildSculptContext({
      cameraPos: new THREE.Vector3(0, 1.25 * 100, 2.2 * 100),
      lookAt: new THREE.Vector3(0, 1.25 * 100, 0),
      modelScale: 100,
      isPerspective,
      orthoHeight: 1.6 * 100,
    });

    const [sx1, sy1] = projectPointToCanvas(ctx1, 0, 1.2, 0.33);
    const [sx100, sy100] = projectPointToCanvas(ctx100, 0, 1.2, 0.33);

    const r1 = applyBrushSculptDab(
      cloudScale1,
      null,
      cfg,
      ctx1,
      sx1,
      sy1,
      24,
      -10,
      false
    );
    const r100 = applyBrushSculptDab(
      cloudScale100,
      null,
      cfg,
      ctx100,
      sx100,
      sy100,
      24,
      -10,
      false
    );

    equal(r1.modifiedCount, 1);
    equal(r100.modifiedCount, 1);
    for (let i = 0; i < cloudScale1.positions.length; i++) {
      const diff = Math.abs(
        cloudScale1.positions[i] - cloudScale100.positions[i]
      );
      ok(
        diff < 1e-4,
        `modelScale mismatch (${isPerspective ? 'persp' : 'ortho'}) at [${i}]: ${cloudScale1.positions[i]} vs ${cloudScale100.positions[i]}`
      );
    }
  }
});

test('StrandSculptEngine 3D mirrorX mirrors accurately from a 90-degree profile view and never double-displaces midline strands', () => {
  // Strand 0 on right temple (+X = +0.25), Strand 1 on left temple (-X = -0.25), Strand 2 on midline (X = 0)
  const makeSymmetricCloud = (includeMidline: boolean): TracedStrandCloud => {
    const count = includeMidline ? 3 : 2;
    const positions = includeMidline
      ? new Float32Array([
          // Strand 0 (+X)
          0.25, 1.35, 0.05,
          0.25, 1.25, 0.05,
          0.25, 1.15, 0.05,
          // Strand 1 (-X)
          -0.25, 1.35, 0.05,
          -0.25, 1.25, 0.05,
          -0.25, 1.15, 0.05,
          // Strand 2 (midline X = 0)
          0.0, 1.35, 0.35,
          0.0, 1.25, 0.35,
          0.0, 1.15, 0.35,
        ])
      : new Float32Array([
          0.25, 1.35, 0.05,
          0.25, 1.25, 0.05,
          0.25, 1.15, 0.05,
          -0.25, 1.35, 0.05,
          -0.25, 1.25, 0.05,
          -0.25, 1.15, 0.05,
        ]);
    const zeros = new Float32Array(count * 3 * 3);
    const tangents = new Float32Array(count * 9);
    const sides = new Float32Array(count * 9);
    const norms = new Float32Array(count * 9);
    for (let i = 0; i < count * 3; i++) {
      tangents[i * 3 + 1] = -1;
      sides[i * 3] = 1;
      norms[i * 3 + 2] = 1;
    }
    return {
      strandCount: count,
      pointsPerStrand: 3,
      resolvedGenerationMethod: 'macroLocks',
      positions,
      tangents,
      sideVectors: sides,
      fiberNormals: norms,
      proxyNormals: norms.slice(),
      colors: new Float32Array(count * 9).fill(0.5),
      pointMeta: zeros,
      strandGroupIds: new Uint8Array(count),
      strandGuideFlags: new Uint8Array(count).fill(1),
    };
  };

  const volume = makeMinimalVolume(0);

  // 1. 90-degree right-profile view: camera at (+2.0, 1.25, 0.05) looking toward (-X)
  // Screen +X (cameraRight) points toward -Z; screen -X (deltaX < 0) combs strands forward (+Z)!
  const profileCloud = makeSymmetricCloud(false);
  const origProfilePos = profileCloud.positions.slice();
  const profileCtx = buildSculptContext({
    cameraPos: new THREE.Vector3(2.0, 1.25, 0.05),
    lookAt: new THREE.Vector3(0, 1.25, 0.05),
    isPerspective: true,
  });
  const [px, py] = projectPointToCanvas(profileCtx, 0.25, 1.15, 0.05);

  const profileRes = applyBrushSculptDab(
    profileCloud,
    volume,
    {
      ...createDefaultGroomSculptConfig(),
      enabled: true,
      tool: 'comb',
      mirrorX: true,
      avoidCollision: false,
      affectThrough: false,
      radiusPx: 80,
      strength: 0.75,
    },
    profileCtx,
    px,
    py,
    -30, // screen left -> +Z forward in right-profile view
    0,
    false
  );

  // Both right (+X) and cranium-occluded left (-X) temple strands must be combed forward (+Z) symmetrically!
  equal(profileRes.modifiedCount, 2);
  const rightTipDz = profileCloud.positions[2 * 3 + 2] - origProfilePos[2 * 3 + 2];
  const leftTipDz = profileCloud.positions[5 * 3 + 2] - origProfilePos[5 * 3 + 2];
  const rightTipDx = profileCloud.positions[2 * 3] - origProfilePos[2 * 3];
  const leftTipDx = profileCloud.positions[5 * 3] - origProfilePos[5 * 3];

  ok(rightTipDz > 0.01, `expected right strand combed +Z, got ${rightTipDz}`);
  ok(
    Math.abs(leftTipDz - rightTipDz) < 1e-4,
    `expected symmetric +Z displacement in profile view (${rightTipDz} vs ${leftTipDz})`
  );
  ok(
    Math.abs(leftTipDx + rightTipDx) < 1e-4,
    `expected mirrored X displacement (${rightTipDx} vs ${leftTipDx})`
  );

  // 2. Midline strand (X = 0): mirrorX=true must NOT apply a second pass onto an already-dirty midline strand
  const frontCtx = buildSculptContext({
    cameraPos: new THREE.Vector3(0, 1.25, 2.0),
    lookAt: new THREE.Vector3(0, 1.25, 0),
    isPerspective: true,
  });
  const midSingle = makeSymmetricCloud(true);
  const midMirror = makeSymmetricCloud(true);
  const [mx, my] = projectPointToCanvas(frontCtx, 0, 1.15, 0.35);

  applyBrushSculptDab(
    midSingle,
    volume,
    {
      ...createDefaultGroomSculptConfig(),
      enabled: true,
      tool: 'comb',
      mirrorX: false,
      avoidCollision: false,
      radiusPx: 60,
    },
    frontCtx,
    mx,
    my,
    0,
    18,
    false
  );
  const mirrorMidRes = applyBrushSculptDab(
    midMirror,
    volume,
    {
      ...createDefaultGroomSculptConfig(),
      enabled: true,
      tool: 'comb',
      mirrorX: true,
      avoidCollision: false,
      radiusPx: 60,
    },
    frontCtx,
    mx,
    my,
    0,
    18,
    false
  );

  equal(mirrorMidRes.modifiedCount, 1);
  // Midline strand (strand 2, indices 18..26) has identical Y/Z displacement whether mirrorX is on or off
  for (let i = 18; i < 27; i++) {
    ok(
      Math.abs(midSingle.positions[i] - midMirror.positions[i]) < 1e-5,
      `midline strand double-applied at [${i}]: ${midSingle.positions[i]} vs ${midMirror.positions[i]}`
    );
  }
});

test('ChaosHairSimulator, shader uniforms, and groom exporters survive NaN dt, +Z bristles, and deleted strands', () => {
  // Include a +Z-pointing bristle (historically triggered (ty, -tx, 0) = (0, 0, 0) singularity) and a duplicate-segment strand
  const cloud: TracedStrandCloud = {
    strandCount: 2,
    pointsPerStrand: 4,
    resolvedGenerationMethod: 'macroLocks',
    positions: new Float32Array([
      // Strand 0: straight along +Z
      0, 1.05, 0.35,
      0, 1.05, 0.38,
      0, 1.05, 0.41,
      0, 1.05, 0.44,
      // Strand 1: duplicate middle points along +Y
      0.05, 1.4, 0,
      0.05, 1.45, 0,
      0.05, 1.45, 0,
      0.05, 1.5, 0,
    ]),
    tangents: new Float32Array([
      0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
      0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
    ]),
    sideVectors: new Float32Array([
      1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0,
      1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0,
    ]),
    fiberNormals: new Float32Array([
      0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
      0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
    ]),
    proxyNormals: new Float32Array([
      0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
      0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
    ]),
    colors: new Float32Array(24).fill(0.45),
    pointMeta: new Float32Array(24),
    strandGroupIds: new Uint8Array([1, 0]),
    strandGuideFlags: new Uint8Array([1, 1]),
  };

  const geoCfg = createDefaultPipelineConfig().geometry;
  const geo = buildHairBufferGeometry(cloud, geoCfg);
  const sim = new ChaosHairSimulator();
  const vol = makeMinimalVolume(0);
  sim.bind(cloud, vol);

  const physCfg = createDefaultChaosPhysicsConfig();
  sim.triggerImpulse(Number.NaN, Number.POSITIVE_INFINITY);
  sim.setManualHeadAngles(Number.NaN, Number.NEGATIVE_INFINITY);

  // Step with invalid / extreme frame deltas followed by a normal frame
  for (const dt of [Number.NaN, 0, -0.5, Number.POSITIVE_INFINITY, 5.0, 1 / 60]) {
    sim.step(dt, physCfg, geo, geoCfg);
  }

  const posArr = geo.getAttribute('position').array;
  const normArr = geo.getAttribute('normal').array;
  assertAllFinite(posArr, 'simulated position');
  assertAllFinite(normArr, 'simulated normal');
  for (let i = 0; i < normArr.length; i += 3) {
    const nl = Math.hypot(normArr[i], normArr[i + 1], normArr[i + 2]);
    ok(Math.abs(nl - 1) < 1e-4, `non-unit simulated normal at vertex ${i / 3}: ${nl}`);
  }

  // Zero-length and NaN sun direction in shader uniform update
  const mat = createStylizedHairMaterial(createDefaultPipelineConfig().shader);
  updateHairShaderUniforms(
    mat,
    createDefaultPipelineConfig().shader,
    new THREE.Vector3(0, 0, 0)
  );
  updateHairShaderUniforms(
    mat,
    createDefaultPipelineConfig().shader,
    new THREE.Vector3(Number.NaN, 0, 1)
  );
  const keyLightDir = (
    mat.userData._hairTslUniforms as { uKeyLightDir: { value: THREE.Vector3 } }
  ).uKeyLightDir.value;
  ok(Number.isFinite(keyLightDir.length()));
  ok(Math.abs(keyLightDir.length() - 1) < 1e-6);
  mat.dispose();

  // Partial & full strand deletion with group filters and exporters
  const activeMask = ensureStrandActiveMask(cloud);
  activeMask[0] = 0; // delete mustache strand (group 1), keep scalp strand (group 0)
  const countsAfterOne = countStrandsByGroomGroup(cloud);
  equal(countsAfterOne.mustache, 0);
  equal(countsAfterOne.headHair, 1);

  const scalpFilter = createGroomExportFilter('scalpOnly');
  const jsonDoc = serializeStrandCloudToJSON(
    cloud,
    null,
    1000,
    vol,
    'blenderZUpMeters',
    0.0022,
    scalpFilter
  );
  equal(jsonDoc.renderStrandCount, 1);
  equal(jsonDoc.guideStrandCount, 1);
  equal(jsonDoc.exportedStrandCount, 2);
  ok(jsonDoc.strands.every((s) => s.groom_group_id === 0));

  const abcBytes = serializeStrandCloudToAlembicBytes(cloud, {
    volume: vol,
    allowedGroups: scalpFilter,
  });
  ok(abcBytes.byteLength > 64);

  // Delete all remaining strands -> counts are 0, clean export geometry has 0 indices, exporters throw clean errors
  activeMask.fill(0);
  const emptyCounts = countStrandsByGroomGroup(cloud);
  equal(emptyCounts.headHair, 0);
  equal(emptyCounts.guides, 0);

  const emptyGeo = buildHairBufferGeometry(cloud, geoCfg, {
    skipInactive: true,
  });
  equal(emptyGeo.getAttribute('position').count, 0);
  equal(emptyGeo.getIndex()!.count, 0);
  emptyGeo.dispose();

  throws(
    () => serializeStrandCloudToJSON(cloud, null, 1000, vol),
    /No active hair strands/
  );
  throws(
    () => serializeStrandCloudToAlembicBytes(cloud, { volume: vol }),
    /No active hair strands/
  );

  sim.dispose();
  geo.dispose();
});
