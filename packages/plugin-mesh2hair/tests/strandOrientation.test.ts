// Run with `bun test` from the workspace root.
import { deepStrictEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import {
  captureStrandSculptSnapshot,
  restoreStrandSculptSnapshot,
} from '../src/mesh2hair/groom/StrandSculptEngine';
import { ChaosHairSimulator } from '../src/mesh2hair/physics/ChaosHairSimulator';
import { createDefaultChaosPhysicsConfig, createDefaultPipelineConfig } from '../src/mesh2hair/presets';
import { buildHairBufferGeometry } from '../src/mesh2hair/stages/5_geometryBuilder';
import type { SegmentedHairVolume, TracedStrandCloud } from '../src/mesh2hair/types';

// Stage 4 computes side = tangent × fiberNormal. A straight strand isolates
// winding from twists or tight bends that can fold a real strip back on itself.
function straightStrand(groupId = 0): TracedStrandCloud {
  const repeat = (x: number, y: number, z: number) =>
    new Float32Array([x, y, z, x, y, z, x, y, z]);
  return {
    strandCount: 1,
    pointsPerStrand: 3,
    resolvedGenerationMethod: 'macroLocks',
    positions: new Float32Array([0, 0, 0, 0, 1, 0, 0, 2, 0]),
    tangents: repeat(0, 1, 0),
    sideVectors: repeat(1, 0, 0),
    fiberNormals: repeat(0, 0, 1),
    proxyNormals: repeat(0, 0, 1),
    colors: repeat(1, 1, 1),
    pointMeta: new Float32Array(9),
    strandGroupIds: new Uint8Array([groupId]),
    strandGuideFlags: new Uint8Array([1]),
  };
}

for (const geometryType of ['ribbons', 'vLocks', 'strands', 'tubes'] as const) {
  for (const groupId of [0, 1]) {
    test(`${geometryType} faces outward for ${groupId ? 'facial' : 'scalp'} hair`, () => {
      const geometry = buildHairBufferGeometry(straightStrand(groupId), {
        ...createDefaultPipelineConfig().geometry,
        geometryType,
      });
      const indices = geometry.getIndex()!;
      const point = (i: number) =>
        new Vector3().fromBufferAttribute(geometry.getAttribute('position'), indices.getX(i));
      const closed = geometryType === 'strands' || geometryType === 'tubes';
      ok(indices.count > 0);
      for (let i = 0; i < indices.count; i += 3) {
        const a = point(i);
        const b = point(i + 1);
        const c = point(i + 2);
        const outward = closed
          ? new Vector3(a.x + b.x + c.x, 0, a.z + b.z + c.z)
          : new Vector3(0, 0, 1);
        ok(b.sub(a).cross(c.sub(a)).dot(outward) > 0, `inward triangle ${i / 3}`);
      }
      geometry.dispose();
    });
  }
}

test('restoring a sculpt snapshot preserves the traced fiber normals', () => {
  const cloud = straightStrand();
  const normals = cloud.fiberNormals.slice();
  const snapshot = captureStrandSculptSnapshot(cloud);
  ok(restoreStrandSculptSnapshot(cloud, snapshot));
  deepStrictEqual(cloud.fiberNormals, normals);
});

test('CPU skinning at rest preserves the original shading normals', () => {
  const cloud = straightStrand();
  const config = createDefaultPipelineConfig().geometry;
  const geometry = buildHairBufferGeometry(cloud, config);
  const normals = geometry.getAttribute('normal').array.slice();
  const simulator = new ChaosHairSimulator();
  simulator.bind(cloud, {
    semantics: {
      faceUnit: 1, noseTip: [0, 0, 1], craniumCenter: [0, 0, 0],
      craniumRadii: [1, 1, 1], chinY: -1, mouthCleftY: -0.5,
    },
  } as SegmentedHairVolume);
  // Less than a fixed timestep runs skinning without advancing the solver.
  simulator.step(1 / 120, createDefaultChaosPhysicsConfig(), geometry, config);
  deepStrictEqual(geometry.getAttribute('normal').array, normals);
  simulator.dispose();
  geometry.dispose();
});
