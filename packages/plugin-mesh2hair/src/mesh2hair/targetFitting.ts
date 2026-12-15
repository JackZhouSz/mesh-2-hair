import * as THREE from 'three';
import {
  sanitizeGroomExportTransform,
} from './serializers';
import type {
  GroomExportTransform,
  SegmentedHairVolume,
  TracedStrandCloud,
} from './types';

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

function hashCell3D(ix: number, iy: number, iz: number): number {
  return (
    ((ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791)) >>> 0
  );
}

export interface TargetHeadTriangle {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
  ua: number;
  va: number;
  ub: number;
  vb: number;
  uc: number;
  vc: number;
  area: number;
  isScalp: boolean;
}

/**
 * Extracted world-space representation of an un-centered, un-normalized lightweight MetaHuman Target `.GLB`.
 * Preserves 100% of the target asset's native coordinates and UV attributes (`FLOAT2`).
 */
export interface TargetHeadSurface {
  name: string;
  triangleCount: number;
  scalpTriangleCount: number;
  hasMeshUVs: boolean;
  /** Conversion factor from target native units to centimeters (`100` for glTF meters, `1` for centimeter GLBs) */
  unitToCm: number;
  /** Conversion factor from target native units to meters (`1` for glTF meters, `0.01` for centimeter GLBs) */
  unitToMeters: number;
  unitLabel: 'm' | 'cm';
  /** Detected anterior facial direction along native Z (`+1` for standard glTF `+Z` forward, `-1` if `-Z` forward) */
  forwardSignZ: 1 | -1;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  /** Cranial dome center in native target coordinates */
  cranCenter: [number, number, number];
  /** Cranial dome semi-axes `[rx, ry, rz]` in native target units */
  cranRadii: [number, number, number];
  /** Upper scalp crown Y in native target coordinates */
  crownY: number;
  /** Head/neck pivot in native target coordinates for optional shared UE5 Export Transform adjustments */
  neckPivot: [number, number, number];
  triangles: TargetHeadTriangle[];
  scalpTriangleIndices: Uint32Array;
  /** Fast spatial-hash query for nearest masked scalp triangle within `maxDist` (native units) */
  queryNearestScalpPoint: (
    x: number,
    y: number,
    z: number,
    maxDist: number,
    out: TargetSurfaceHit
  ) => boolean;
  /** Fast spatial-hash query for nearest exterior upper-head triangle (for gentle lock skin clearance) */
  queryNearestHeadPoint: (
    x: number,
    y: number,
    z: number,
    maxDist: number,
    out: TargetSurfaceHit
  ) => boolean;
}

export interface TargetSurfaceHit {
  qx: number;
  qy: number;
  qz: number;
  nx: number;
  ny: number;
  nz: number;
  u: number;
  v: number;
  dist: number;
  triIndex: number;
}

export interface TargetHeadSummary {
  name: string;
  triangleCount: number;
  scalpTriangleCount: number;
  hasMeshUVs: boolean;
  unitLabel: 'm' | 'cm';
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  fittedRootCount: number;
  totalScalpRootCount: number;
}

export interface FittedTargetGroom {
  /** Native-space 3D curve positions (`cloud.strandCount * cloud.pointsPerStrand * 3`) matching untouched Target `.GLB` */
  nativePositions: Float32Array;
  /** Fitted per-strand `FLOAT2` `[u, v]` root UVs (`cloud.strandCount * 2`), interpolated from Target `.GLB` scalp triangles */
  rootUVs: Float32Array;
  /** 1 if strand root snapped within scalp mask & max distance, 0 otherwise */
  fittedMask: Uint8Array;
  /** Conversion factor from source normalized length units to real-world UE5 centimeters (`cm`) */
  lengthScaleToCm: number;
  /** Conversion factor from UE5 centimeters (`cm`) to Target `.GLB` native units */
  cmToNative: number;
  /** Conversion factor from Target `.GLB` native units to UE5 centimeters (`cm`) */
  nativeToCm: number;
  fittedScalpRootCount: number;
  totalScalpRootCount: number;
}

/**
 * Closest point on 3D triangle `ABC` to query point `P`, returning barycentric weights `(wA, wB, wC)`.
 * Ericson, "Real-Time Collision Detection", §5.1.5.
 */
function closestPointOnTriangleBarycentric(
  px: number,
  py: number,
  pz: number,
  t: TargetHeadTriangle,
  outBary: Float64Array
): void {
  const abx = t.bx - t.ax;
  const aby = t.by - t.ay;
  const abz = t.bz - t.az;
  const acx = t.cx - t.ax;
  const acy = t.cy - t.ay;
  const acz = t.cz - t.az;
  const apx = px - t.ax;
  const apy = py - t.ay;
  const apz = pz - t.az;

  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    outBary[0] = 1;
    outBary[1] = 0;
    outBary[2] = 0;
    return;
  }

  const bpx = px - t.bx;
  const bpy = py - t.by;
  const bpz = pz - t.bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    outBary[0] = 0;
    outBary[1] = 1;
    outBary[2] = 0;
    return;
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3 || 1e-12);
    outBary[0] = 1 - v;
    outBary[1] = v;
    outBary[2] = 0;
    return;
  }

  const cpx = px - t.cx;
  const cpy = py - t.cy;
  const cpz = pz - t.cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    outBary[0] = 0;
    outBary[1] = 0;
    outBary[2] = 1;
    return;
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6 || 1e-12);
    outBary[0] = 1 - w;
    outBary[1] = 0;
    outBary[2] = w;
    return;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6) || 1e-12);
    outBary[0] = 0;
    outBary[1] = 1 - w;
    outBary[2] = w;
    return;
  }

  const denom = 1 / (va + vb + vc || 1e-12);
  const v = vb * denom;
  const w = vc * denom;
  outBary[0] = 1 - v - w;
  outBary[1] = v;
  outBary[2] = w;
}

function buildTriangleSpatialGrid(
  triangles: TargetHeadTriangle[],
  indices: Uint32Array,
  cellSize: number
): (
  x: number,
  y: number,
  z: number,
  maxDist: number,
  out: TargetSurfaceHit
) => boolean {
  const invCell = 1 / Math.max(1e-5, cellSize);
  const buckets = new Map<number, number[]>();

  for (let k = 0; k < indices.length; k++) {
    const ti = indices[k];
    const t = triangles[ti];
    const minIx = Math.floor(Math.min(t.ax, t.bx, t.cx) * invCell);
    const maxIx = Math.floor(Math.max(t.ax, t.bx, t.cx) * invCell);
    const minIy = Math.floor(Math.min(t.ay, t.by, t.cy) * invCell);
    const maxIy = Math.floor(Math.max(t.ay, t.by, t.cy) * invCell);
    const minIz = Math.floor(Math.min(t.az, t.bz, t.cz) * invCell);
    const maxIz = Math.floor(Math.max(t.az, t.bz, t.cz) * invCell);

    // Guard against huge background triangles flooding hash cells
    if ((maxIx - minIx + 1) * (maxIy - minIy + 1) * (maxIz - minIz + 1) > 125) {
      const cx = Math.floor(t.px * invCell);
      const cy = Math.floor(t.py * invCell);
      const cz = Math.floor(t.pz * invCell);
      const hk = hashCell3D(cx, cy, cz);
      let list = buckets.get(hk);
      if (!list) {
        list = [];
        buckets.set(hk, list);
      }
      list.push(ti);
      continue;
    }

    for (let iz = minIz; iz <= maxIz; iz++) {
      for (let iy = minIy; iy <= maxIy; iy++) {
        for (let ix = minIx; ix <= maxIx; ix++) {
          const hk = hashCell3D(ix, iy, iz);
          let list = buckets.get(hk);
          if (!list) {
            list = [];
            buckets.set(hk, list);
          }
          list.push(ti);
        }
      }
    }
  }

  const bary = new Float64Array(3);
  let queryGeneration = 1;
  const visitedStamp = new Int32Array(triangles.length);

  return (
    x: number,
    y: number,
    z: number,
    maxDist: number,
    out: TargetSurfaceHit
  ): boolean => {
    if (indices.length === 0 || maxDist <= 0) return false;
    queryGeneration = (queryGeneration + 1) | 0;
    if (queryGeneration <= 0) {
      visitedStamp.fill(0);
      queryGeneration = 1;
    }
    const stamp = queryGeneration;

    const rCells = Math.min(4, Math.max(1, Math.ceil(maxDist * invCell)));
    const cix = Math.floor(x * invCell);
    const ciy = Math.floor(y * invCell);
    const ciz = Math.floor(z * invCell);

    let bestD2 = maxDist * maxDist;
    let bestTri = -1;
    let bestQx = 0;
    let bestQy = 0;
    let bestQz = 0;
    let bestU = 0.5;
    let bestV = 0.5;

    for (let dz = -rCells; dz <= rCells; dz++) {
      for (let dy = -rCells; dy <= rCells; dy++) {
        for (let dx = -rCells; dx <= rCells; dx++) {
          const list = buckets.get(hashCell3D(cix + dx, ciy + dy, ciz + dz));
          if (!list) continue;
          for (let i = 0; i < list.length; i++) {
            const ti = list[i];
            if (visitedStamp[ti] === stamp) continue;
            visitedStamp[ti] = stamp;

            const t = triangles[ti];
            closestPointOnTriangleBarycentric(x, y, z, t, bary);
            const qx = bary[0] * t.ax + bary[1] * t.bx + bary[2] * t.cx;
            const qy = bary[0] * t.ay + bary[1] * t.by + bary[2] * t.cy;
            const qz = bary[0] * t.az + bary[1] * t.bz + bary[2] * t.cz;

            const ddx = x - qx;
            const ddy = y - qy;
            const ddz = z - qz;
            const d2 = ddx * ddx + ddy * ddy + ddz * ddz;
            if (d2 <= bestD2) {
              bestD2 = d2;
              bestTri = ti;
              bestQx = qx;
              bestQy = qy;
              bestQz = qz;
              bestU = bary[0] * t.ua + bary[1] * t.ub + bary[2] * t.uc;
              bestV = bary[0] * t.va + bary[1] * t.vb + bary[2] * t.vc;
            }
          }
        }
      }
    }

    if (bestTri < 0) return false;
    const hitTri = triangles[bestTri];
    out.qx = bestQx;
    out.qy = bestQy;
    out.qz = bestQz;
    out.nx = hitTri.nx;
    out.ny = hitTri.ny;
    out.nz = hitTri.nz;
    out.u = bestU;
    out.v = bestV;
    out.dist = Math.sqrt(bestD2);
    out.triIndex = bestTri;
    return true;
  };
}

/**
 * Extracts triangles, world-space coordinates, `FLOAT2` UVs, anatomical cranial dome bounds,
 * and an isolated **Target Scalp Mask** (strictly excluding forehead, face, ears, and neck)
 * from a lightweight MetaHuman Target `.GLB` WITHOUT re-centering or re-normalizing the mesh.
 */
export function extractTargetHeadSurface(
  rawRoot: THREE.Object3D,
  name = 'target-head.glb'
): TargetHeadSurface {
  rawRoot.updateMatrixWorld(true);

  const triangles: TargetHeadTriangle[] = [];
  let hasMeshUVs = false;

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const faceN = new THREE.Vector3();

  rawRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const geo = obj.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute('position') as
      | THREE.BufferAttribute
      | THREE.InterleavedBufferAttribute
      | undefined;
    if (!pos || pos.count < 3) return;

    const uvAttr = geo.getAttribute('uv') as
      | THREE.BufferAttribute
      | THREE.InterleavedBufferAttribute
      | undefined;
    if (uvAttr && uvAttr.itemSize >= 2) {
      hasMeshUVs = true;
    }

    const index = geo.getIndex();
    const triCount = index
      ? Math.floor(index.count / 3)
      : Math.floor(pos.count / 3);
    const matWorld = obj.matrixWorld;

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(pos, i0).applyMatrix4(matWorld);
      vB.fromBufferAttribute(pos, i1).applyMatrix4(matWorld);
      vC.fromBufferAttribute(pos, i2).applyMatrix4(matWorld);

      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      faceN.crossVectors(e1, e2);
      const twiceArea = faceN.length();
      if (twiceArea <= 1e-12) continue;
      faceN.multiplyScalar(1 / twiceArea);

      if (vA.x < minX) minX = vA.x;
      if (vB.x < minX) minX = vB.x;
      if (vC.x < minX) minX = vC.x;
      if (vA.x > maxX) maxX = vA.x;
      if (vB.x > maxX) maxX = vB.x;
      if (vC.x > maxX) maxX = vC.x;

      if (vA.y < minY) minY = vA.y;
      if (vB.y < minY) minY = vB.y;
      if (vC.y < minY) minY = vC.y;
      if (vA.y > maxY) maxY = vA.y;
      if (vB.y > maxY) maxY = vB.y;
      if (vC.y > maxY) maxY = vC.y;

      if (vA.z < minZ) minZ = vA.z;
      if (vB.z < minZ) minZ = vB.z;
      if (vC.z < minZ) minZ = vC.z;
      if (vA.z > maxZ) maxZ = vA.z;
      if (vB.z > maxZ) maxZ = vB.z;
      if (vC.z > maxZ) maxZ = vC.z;

      const ua = uvAttr ? uvAttr.getX(i0) : 0.5;
      const va = uvAttr ? uvAttr.getY(i0) : 0.5;
      const ub = uvAttr ? uvAttr.getX(i1) : 0.5;
      const vb = uvAttr ? uvAttr.getY(i1) : 0.5;
      const uc = uvAttr ? uvAttr.getX(i2) : 0.5;
      const vc = uvAttr ? uvAttr.getY(i2) : 0.5;

      triangles.push({
        ax: vA.x,
        ay: vA.y,
        az: vA.z,
        bx: vB.x,
        by: vB.y,
        bz: vB.z,
        cx: vC.x,
        cy: vC.y,
        cz: vC.z,
        px: (vA.x + vB.x + vC.x) / 3,
        py: (vA.y + vB.y + vC.y) / 3,
        pz: (vA.z + vB.z + vC.z) / 3,
        nx: faceN.x,
        ny: faceN.y,
        nz: faceN.z,
        ua: Number.isFinite(ua) ? ua : 0.5,
        va: Number.isFinite(va) ? va : 0.5,
        ub: Number.isFinite(ub) ? ub : 0.5,
        vb: Number.isFinite(vb) ? vb : 0.5,
        uc: Number.isFinite(uc) ? uc : 0.5,
        vc: Number.isFinite(vc) ? vc : 0.5,
        area: twiceArea * 0.5,
        isScalp: false,
      });
    }
  });

  if (triangles.length === 0) {
    throw new Error(
      'Target GLB contains no valid mesh triangles for MetaHuman scalp fitting.'
    );
  }

  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const spanZ = maxZ - minZ;

  // 1. Isolate upper cranial head dome (works identically for head-only GLBs and full-body GLBs)
  const isFullBodyAspect = spanY > Math.max(spanX, spanZ) * 2.05;
  const roughCrownFloorY = isFullBodyAspect
    ? maxY - spanY * 0.13
    : maxY - Math.min(spanY * 0.58, Math.max(spanX, spanZ) * 0.85);

  let domeMinX = Infinity;
  let domeMaxX = -Infinity;
  let domeMinZ = Infinity;
  let domeMaxZ = -Infinity;
  for (let i = 0; i < triangles.length; i++) {
    const t = triangles[i];
    if (t.py < roughCrownFloorY) continue;
    if (t.px < domeMinX) domeMinX = t.px;
    if (t.px > domeMaxX) domeMaxX = t.px;
    if (t.pz < domeMinZ) domeMinZ = t.pz;
    if (t.pz > domeMaxZ) domeMaxZ = t.pz;
  }
  if (!Number.isFinite(domeMinX)) {
    domeMinX = minX;
    domeMaxX = maxX;
    domeMinZ = minZ;
    domeMaxZ = maxZ;
  }

  const headWidth = Math.max(1e-4, domeMaxX - domeMinX);
  const headDepth = Math.max(1e-4, domeMaxZ - domeMinZ);
  const headHorizSpan = Math.max(headWidth, headDepth);

  // Human head width/depth is ~0.16-0.23 in meters vs ~16-23 in centimeters
  const isCentimeters = headHorizSpan > 2.5;
  const unitToCm = isCentimeters ? 1.0 : 100.0;
  const unitToMeters = isCentimeters ? 0.01 : 1.0;
  const unitLabel: 'm' | 'cm' = isCentimeters ? 'cm' : 'm';

  // Refine cranial dome bounds over upper 13.5 cm of skull (strictly above shoulders & jaw)
  const upperSkullBandY = maxY - Math.min(spanY * 0.65, 13.5 / unitToCm);
  let cMinX = Infinity;
  let cMaxX = -Infinity;
  let cMinZ = Infinity;
  let cMaxZ = -Infinity;
  for (let i = 0; i < triangles.length; i++) {
    const t = triangles[i];
    if (t.py < upperSkullBandY) continue;
    if (Math.min(t.ax, t.bx, t.cx) < cMinX) cMinX = Math.min(t.ax, t.bx, t.cx);
    if (Math.max(t.ax, t.bx, t.cx) > cMaxX) cMaxX = Math.max(t.ax, t.bx, t.cx);
    if (Math.min(t.az, t.bz, t.cz) < cMinZ) cMinZ = Math.min(t.az, t.bz, t.cz);
    if (Math.max(t.az, t.bz, t.cz) > cMaxZ) cMaxZ = Math.max(t.az, t.bz, t.cz);
  }
  if (!Number.isFinite(cMinX)) {
    cMinX = domeMinX;
    cMaxX = domeMaxX;
    cMinZ = domeMinZ;
    cMaxZ = domeMaxZ;
  }

  const cranCx = 0.5 * (cMinX + cMaxX);
  const cranCz = 0.5 * (cMinZ + cMaxZ);
  const cranRx = Math.max(4.0 / unitToCm, 0.5 * (cMaxX - cMinX));
  const cranRz = Math.max(4.5 / unitToCm, 0.5 * (cMaxZ - cMinZ));
  const cranRy = Math.max(4.5 / unitToCm, 0.53 * (cranRx + cranRz));
  const cranCy = maxY - cranRy;

  // 2. Detect anterior facial nose direction (+Z vs -Z) in mid-face band
  const midFaceTopY = cranCy - cranRy * 0.08;
  const midFaceBotY = cranCy - cranRy * 1.05;
  let maxMidPosZ = 0;
  let maxMidNegZ = 0;
  for (let i = 0; i < triangles.length; i++) {
    const t = triangles[i];
    if (t.py > midFaceTopY || t.py < midFaceBotY) continue;
    if (Math.abs(t.px - cranCx) > cranRx * 0.36) continue;
    const dz = t.pz - cranCz;
    if (dz > maxMidPosZ) maxMidPosZ = dz;
    if (-dz > maxMidNegZ) maxMidNegZ = -dz;
  }
  const forwardSignZ: 1 | -1 =
    maxMidNegZ > maxMidPosZ * 1.12 ? -1 : 1;

  // 3. Classify Target Scalp Mask (excluding forehead, face, ears, and neck) + spherical fallback UVs if mesh lacks UVs
  const scalpList: number[] = [];
  const headList: number[] = [];
  let crownY = -Infinity;

  for (let i = 0; i < triangles.length; i++) {
    const t = triangles[i];
    const qx = (t.px - cranCx) / cranRx;
    const qy = (t.py - cranCy) / cranRy;
    const qzRaw = (t.pz - cranCz) / cranRz;
    const qzFwd = qzRaw * forwardSignZ;
    const qRad = Math.hypot(qx, qy, qzFwd);

    if (!hasMeshUVs) {
      const writeSphericalCorner = (
        vx: number,
        vy: number,
        vz: number
      ): [number, number] => {
        const dx = vx - cranCx;
        const dy = vy - cranCy;
        const dz = (vz - cranCz) * forwardSignZ;
        const r = Math.hypot(dx, dy, dz) || 1;
        const u = 0.5 + Math.atan2(dx * forwardSignZ, dz) / (Math.PI * 2);
        const v = 0.5 + Math.asin(clamp(dy / r, -1, 1)) / Math.PI;
        return [u, v];
      };
      [t.ua, t.va] = writeSphericalCorner(t.ax, t.ay, t.az);
      [t.ub, t.vb] = writeSphericalCorner(t.bx, t.by, t.bz);
      [t.uc, t.vc] = writeSphericalCorner(t.cx, t.cy, t.cz);
    }

    if (qy < -1.45 || qRad > 1.55) continue;

    // Outward radial normal check rejects eye/mouth bags and inward ear-canal cavities
    const radialDot =
      (t.nx * qx + t.ny * qy + t.nz * qzRaw) / Math.max(1e-4, qRad);
    if (radialDot > 0.08) {
      headList.push(i);
    }
    if (radialDot < 0.24 || qRad > 1.42) continue;

    // A) Forehead, Brow, Eye, Nose, Cheek & Jaw Facial Exclusion
    if (qzFwd > 0.14) {
      const antT = clamp((qzFwd - 0.14) / 0.86, 0, 1);
      const templeRelief = 1 - 0.34 * Math.min(1, qx * qx);
      const minAnteriorHairlineQy = 0.32 + 0.27 * antT * templeRelief;
      if (qy < minAnteriorHairlineQy) continue;
    }

    // B) Symmetric Lateral Ear Pinna Ellipsoid Exclusion
    const earDist = Math.hypot(
      (Math.abs(qx) - 0.96) / 0.25,
      (qy - -0.18) / 0.35,
      (qzFwd - -0.05) / 0.28
    );
    if (earDist < 1.06) continue;
    if (Math.abs(qx) > 0.93 && qy < 0.14 && radialDot < 0.56) continue;

    // C) Occipital Nape & Lower Neck Exclusion
    if (qzFwd <= 0.14) {
      const latT = clamp((qzFwd + 0.36) / 0.5, 0, 1);
      const minPosteriorNapeQy = -0.5 + 0.44 * latT;
      if (qy < minPosteriorNapeQy) continue;
    }

    t.isScalp = true;
    scalpList.push(i);
    const triTopY = Math.max(t.ay, t.by, t.cy);
    if (triTopY > crownY) crownY = triTopY;
  }

  // Fallback if an unconventional mesh had very few triangles passing strict dome bounds
  if (scalpList.length === 0) {
    for (let i = 0; i < triangles.length; i++) {
      const t = triangles[i];
      if (t.py >= cranCy + cranRy * 0.2 && t.ny > 0.2) {
        t.isScalp = true;
        scalpList.push(i);
        const triTopY = Math.max(t.ay, t.by, t.cy);
        if (triTopY > crownY) crownY = triTopY;
      }
    }
  }
  if (!Number.isFinite(crownY)) {
    crownY = maxY;
  }

  const scalpTriangleIndices = new Uint32Array(scalpList);
  const headTriangleIndices = new Uint32Array(
    headList.length > 0 ? headList : scalpList
  );
  const gridCellSize = 2.4 / unitToCm;

  const neckPivot: [number, number, number] = [
    cranCx,
    cranCy - cranRy * 1.48,
    cranCz,
  ];

  return {
    name,
    triangleCount: triangles.length,
    scalpTriangleCount: scalpTriangleIndices.length,
    hasMeshUVs,
    unitToCm,
    unitToMeters,
    unitLabel,
    forwardSignZ,
    boundsMin: [minX, minY, minZ],
    boundsMax: [maxX, maxY, maxZ],
    cranCenter: [cranCx, cranCy, cranCz],
    cranRadii: [cranRx, cranRy, cranRz],
    crownY,
    neckPivot,
    triangles,
    scalpTriangleIndices,
    queryNearestScalpPoint: buildTriangleSpatialGrid(
      triangles,
      scalpTriangleIndices,
      gridCellSize
    ),
    queryNearestHeadPoint: buildTriangleSpatialGrid(
      triangles,
      headTriangleIndices,
      gridCellSize
    ),
  };
}

/**
 * Seats a `TracedStrandCloud` onto an un-centered lightweight MetaHuman Target `.GLB`:
 * 1. Registers the generated groom's inner dermal cranial dome onto the Target `.GLB`'s cranial dome
 *    in the Target `.GLB`'s native coordinate frame (without mutating or re-centering the Target `.GLB`).
 * 2. Corresponds scalp strand roots and barycentric `FLOAT2` `groom_root_uv` onto masked target scalp triangles
 *    within `maxSnapDistanceCm` (excluding forehead, face, ears, and neck).
 * 3. Parallel-transports the remaining control points `p = 1..P-1` of each strand by `deltaRoot`
 *    (plus gentle exterior head-surface clearance) so every curl and macro-lock silhouette is preserved.
 */
export function fitStrandCloudToTargetHead(
  cloud: TracedStrandCloud,
  volume: SegmentedHairVolume | null | undefined,
  targetHead: TargetHeadSurface,
  options: {
    exportTransform?: Partial<GroomExportTransform> | null;
    maxSnapDistanceCm?: number;
  } = {}
): FittedTargetGroom {
  const cleanXf = sanitizeGroomExportTransform(options.exportTransform);
  const maxSnapDistanceCm = Math.max(0.25, options.maxSnapDistanceCm ?? 2.4);
  const maxSnapDistNative = maxSnapDistanceCm / targetHead.unitToCm;

  // 1. Measure source groom's inner dermal cranial dome in normalized Three.js portrait space
  const faceUnit = volume ? Math.max(0.16, volume.semantics.faceUnit) : 0.42;
  const defaultCmPerNorm = (0.074 / faceUnit) * 100;

  let srcCx = volume ? volume.semantics.craniumCenter[0] : 0;
  const srcCy = volume ? volume.semantics.craniumCenter[1] : 1.05;
  let srcCz = volume ? volume.semantics.craniumCenter[2] : 0;
  const srcRx = volume ? Math.max(0.06, volume.semantics.craniumRadii[0]) : 0.22;
  const srcRy = volume ? Math.max(0.06, volume.semantics.craniumRadii[1]) : 0.25;
  const srcRz = volume ? Math.max(0.06, volume.semantics.craniumRadii[2]) : 0.24;
  let srcCrownY = srcCy + srcRy;

  if (volume && volume.activeSampleIndices.length > 0) {
    const { inferredRootPositions, sampleGroupIds, activeSampleIndices } =
      volume;
    let sumX = 0;
    let sumZ = 0;
    let cnt = 0;
    let maxDermalY = -Infinity;
    for (let i = 0; i < activeSampleIndices.length; i++) {
      if (sampleGroupIds[i] !== 0) continue;
      const rx = inferredRootPositions[i * 3];
      const ry = inferredRootPositions[i * 3 + 1];
      const rz = inferredRootPositions[i * 3 + 2];
      if (ry > maxDermalY) maxDermalY = ry;
      if (ry >= srcCy - srcRy * 0.15) {
        sumX += rx;
        sumZ += rz;
        cnt++;
      }
    }
    if (cnt >= 12) {
      srcCx = 0.5 * srcCx + 0.5 * (sumX / cnt);
      srcCz = 0.5 * srcCz + 0.5 * (sumZ / cnt);
    }
    if (Number.isFinite(maxDermalY) && maxDermalY > srcCy) {
      srcCrownY = maxDermalY;
    }
  } else if (cloud.strandCount > 0) {
    const P = cloud.pointsPerStrand;
    let minRx = Infinity;
    let maxRx = -Infinity;
    let maxRy = -Infinity;
    let minRz = Infinity;
    let maxRz = -Infinity;
    for (let s = 0; s < cloud.strandCount; s++) {
      if (cloud.strandActive && cloud.strandActive[s] === 0) continue;
      const b = s * P * 3;
      const rx = cloud.positions[b];
      const ry = cloud.positions[b + 1];
      const rz = cloud.positions[b + 2];
      if (rx < minRx) minRx = rx;
      if (rx > maxRx) maxRx = rx;
      if (ry > maxRy) maxRy = ry;
      if (rz < minRz) minRz = rz;
      if (rz > maxRz) maxRz = rz;
    }
    if (Number.isFinite(minRx)) {
      srcCx = 0.5 * (minRx + maxRx);
      srcCz = 0.5 * (minRz + maxRz);
      srcCrownY = maxRy;
    }
  }

  const srcHorizR = Math.sqrt(srcRx * srcRz);
  const [tgtCx, tgtCy, tgtCz] = targetHead.cranCenter;
  const [tgtRx, tgtRy, tgtRz] = targetHead.cranRadii;
  const tgtHorizR = Math.sqrt(tgtRx * tgtRz);

  const baselineScaleToNative = defaultCmPerNorm / targetHead.unitToCm;
  const domeRatioScale = tgtHorizR / Math.max(0.04, srcHorizR);
  const baseScaleToNative = clamp(
    domeRatioScale,
    baselineScaleToNative * 0.65,
    baselineScaleToNative * 1.48
  );
  const scaleToNative = baseScaleToNative * cleanXf.scale;
  const lengthScaleToCm = scaleToNative * targetHead.unitToCm;

  const fwdSign = targetHead.forwardSignZ;
  const cmToNative = 1 / targetHead.unitToCm;
  // Shared UE5 Export Transform offset in cm (+X Fwd, +Y Right, +Z Up) mapped into native target frame
  const xfOffsetNativeX = -cleanXf.offsetYCm * cmToNative * fwdSign;
  const xfOffsetNativeY = cleanXf.offsetZCm * cmToNative;
  const xfOffsetNativeZ = cleanXf.offsetXCm * cmToNative * fwdSign;
  const [pivX, pivY, pivZ] = targetHead.neckPivot;

  const alignPointToNative = (
    x: number,
    y: number,
    z: number,
    out: Float64Array
  ): void => {
    // Align dermal crown & cranial center first at baseScaleToNative, then apply optional cleanXf around target neckPivot
    const bx = tgtCx + (x - srcCx) * fwdSign * baseScaleToNative;
    const by = targetHead.crownY + (y - srcCrownY) * baseScaleToNative;
    const bz = tgtCz + (z - srcCz) * fwdSign * baseScaleToNative;

    out[0] = pivX + (bx - pivX) * cleanXf.scale + xfOffsetNativeX;
    out[1] = pivY + (by - pivY) * cleanXf.scale + xfOffsetNativeY;
    out[2] = pivZ + (bz - pivZ) * cleanXf.scale + xfOffsetNativeZ;
  };

  const computeTargetSphericalUV = (
    nx: number,
    ny: number,
    nz: number
  ): [number, number] => {
    const dx = (nx - tgtCx) * fwdSign;
    const dy = ny - tgtCy;
    const dz = (nz - tgtCz) * fwdSign;
    const r = Math.hypot(dx, dy, dz) || 1;
    const u = 0.5 + Math.atan2(dx, dz) / (Math.PI * 2);
    const v = 0.5 + Math.asin(clamp(dy / r, -1, 1)) / Math.PI;
    return [u, v];
  };

  const N = cloud.strandCount;
  const P = cloud.pointsPerStrand;
  const nativePositions = new Float32Array(N * P * 3);
  const rootUVs = new Float32Array(N * 2);
  const fittedMask = new Uint8Array(N);

  const alignedPt = new Float64Array(3);
  const hit: TargetSurfaceHit = {
    qx: 0,
    qy: 0,
    qz: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    u: 0.5,
    v: 0.5,
    dist: 0,
    triIndex: -1,
  };

  const skinClearanceNative = 0.035 * cmToNative; // 0.35 mm gentle shaft clearance
  const shaftQueryRadius = Math.max(0.8 * cmToNative, skinClearanceNative * 4);
  const minHorizOrient = -0.18 * tgtHorizR;

  let fittedScalpRootCount = 0;
  let totalScalpRootCount = 0;

  for (let s = 0; s < N; s++) {
    const isActive = !cloud.strandActive || cloud.strandActive[s] !== 0;
    const gid = cloud.strandGroupIds[s] ?? 0;
    const sBase = s * P * 3;

    alignPointToNative(
      cloud.positions[sBase],
      cloud.positions[sBase + 1],
      cloud.positions[sBase + 2],
      alignedPt
    );
    const r0x = alignedPt[0];
    const r0y = alignedPt[1];
    const r0z = alignedPt[2];

    let deltaX = 0;
    let deltaY = 0;
    let deltaZ = 0;
    let rootU = 0.5;
    let rootV = 0.5;
    let didFit = false;

    if (isActive && gid === 0) {
      totalScalpRootCount++;
      if (
        targetHead.queryNearestScalpPoint(
          r0x,
          r0y,
          r0z,
          maxSnapDistNative,
          hit
        )
      ) {
        const cdx = r0x - tgtCx;
        const cdy = r0y - tgtCy;
        const cdz = r0z - tgtCz;
        const orientOk =
          cdx * hit.nx + cdy * hit.ny + cdz * hit.nz >= minHorizOrient;

        if (orientOk) {
          const wSnap =
            1 -
            smoothstep(
              maxSnapDistNative * 0.65,
              maxSnapDistNative,
              hit.dist
            );
          if (wSnap > 1e-4) {
            deltaX = (hit.qx - r0x) * wSnap;
            deltaY = (hit.qy - r0y) * wSnap;
            deltaZ = (hit.qz - r0z) * wSnap;
            rootU = hit.u;
            rootV = hit.v;
            didFit = true;
            fittedScalpRootCount++;
            fittedMask[s] = 1;
          }
        }
      }
    } else if (isActive) {
      // Facial hair groups (if All Hair is exported alongside target head)
      const facialMaxDist = 1.6 * cmToNative;
      if (
        targetHead.queryNearestHeadPoint(r0x, r0y, r0z, facialMaxDist, hit)
      ) {
        const wSnap = 1 - smoothstep(facialMaxDist * 0.6, facialMaxDist, hit.dist);
        deltaX = (hit.qx - r0x) * wSnap;
        deltaY = (hit.qy - r0y) * wSnap;
        deltaZ = (hit.qz - r0z) * wSnap;
        rootU = hit.u;
        rootV = hit.v;
        didFit = true;
        fittedMask[s] = 1;
      }
    }

    const finalRootX = r0x + deltaX;
    const finalRootY = r0y + deltaY;
    const finalRootZ = r0z + deltaZ;

    if (!didFit) {
      [rootU, rootV] = computeTargetSphericalUV(
        finalRootX,
        finalRootY,
        finalRootZ
      );
    }

    rootUVs[s * 2] = rootU;
    rootUVs[s * 2 + 1] = rootV;

    nativePositions[sBase] = finalRootX;
    nativePositions[sBase + 1] = finalRootY;
    nativePositions[sBase + 2] = finalRootZ;

    // Parallel-transport remaining control points by deltaRoot so lock curls & silhouette remain intact,
    // with gentle outward push only if a mid-shaft point dips slightly inside the target head mesh.
    let carryPushX = 0;
    let carryPushY = 0;
    let carryPushZ = 0;

    for (let p = 1; p < P; p++) {
      const idx = sBase + p * 3;
      const prevIdx = idx - 3;
      const targetSegLen =
        Math.hypot(
          cloud.positions[idx] - cloud.positions[prevIdx],
          cloud.positions[idx + 1] - cloud.positions[prevIdx + 1],
          cloud.positions[idx + 2] - cloud.positions[prevIdx + 2]
        ) * scaleToNative;

      alignPointToNative(
        cloud.positions[idx],
        cloud.positions[idx + 1],
        cloud.positions[idx + 2],
        alignedPt
      );

      let px = alignedPt[0] + deltaX + carryPushX;
      let py = alignedPt[1] + deltaY + carryPushY;
      let pz = alignedPt[2] + deltaZ + carryPushZ;

      if (
        isActive &&
        py > tgtCy - tgtRy * 1.28 &&
        targetHead.queryNearestHeadPoint(px, py, pz, shaftQueryRadius, hit)
      ) {
        const signedDepth =
          (px - hit.qx) * hit.nx +
          (py - hit.qy) * hit.ny +
          (pz - hit.qz) * hit.nz;
        const minClear =
          p === 1 ? skinClearanceNative * 0.35 : skinClearanceNative;
        if (signedDepth < minClear && signedDepth > -1.4 * cmToNative) {
          const push = minClear - signedDepth;
          const pushX = hit.nx * push;
          const pushY = hit.ny * push;
          const pushZ = hit.nz * push;
          px += pushX;
          py += pushY;
          pz += pushZ;
          carryPushX = (carryPushX + pushX) * 0.85;
          carryPushY = (carryPushY + pushY) * 0.85;
          carryPushZ = (carryPushZ + pushZ) * 0.85;
        } else {
          carryPushX *= 0.88;
          carryPushY *= 0.88;
          carryPushZ *= 0.88;
        }
      }

      // Preserve exact inextensible segment arc-length so deflection over target cranium never stretches lock curls
      const prevX = nativePositions[prevIdx];
      const prevY = nativePositions[prevIdx + 1];
      const prevZ = nativePositions[prevIdx + 2];
      const dx = px - prevX;
      const dy = py - prevY;
      const dz = pz - prevZ;
      const curLen = Math.hypot(dx, dy, dz);
      if (curLen > 1e-8 && targetSegLen > 1e-8) {
        const ratio = targetSegLen / curLen;
        px = prevX + dx * ratio;
        py = prevY + dy * ratio;
        pz = prevZ + dz * ratio;
      }

      nativePositions[idx] = px;
      nativePositions[idx + 1] = py;
      nativePositions[idx + 2] = pz;
    }
  }

  return {
    nativePositions,
    rootUVs,
    fittedMask,
    lengthScaleToCm,
    cmToNative,
    nativeToCm: targetHead.unitToCm,
    fittedScalpRootCount,
    totalScalpRootCount,
  };
}
