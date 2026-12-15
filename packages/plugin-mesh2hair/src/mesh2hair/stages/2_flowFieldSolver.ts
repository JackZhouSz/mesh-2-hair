import type { AnalyzedSurface, SurfaceSample } from '../types';
import {
  type IntermediateSurfaceMesh,
  type TexturePixelBuffer,
  samplePigmentAndChroma,
} from './1_surfaceExtractor';

/**
 * Computes 2D painted hair-streak tangent in UV space via a 3x3 Sobel structure tensor.
 * The minor eigenvector runs along painted hair fibers in the texture map.
 */
function sampleUVStreakTangent(
  sampler: TexturePixelBuffer | null,
  u: number,
  v: number,
  out: { du: number; dv: number; confidence: number }
): void {
  out.du = 0;
  out.dv = 0;
  out.confidence = 0;
  if (
    !sampler ||
    sampler.width < 5 ||
    sampler.height < 5 ||
    !Number.isFinite(u) ||
    !Number.isFinite(v)
  ) {
    return;
  }

  const uu = ((u % 1) + 1) % 1;
  const vvRaw = ((v % 1) + 1) % 1;
  const vv = sampler.flipY ? 1 - vvRaw : vvRaw;

  const cx = Math.max(
    2,
    Math.min(sampler.width - 3, Math.round(uu * (sampler.width - 1)))
  );
  const cy = Math.max(
    2,
    Math.min(sampler.height - 3, Math.round(vv * (sampler.height - 1)))
  );
  const w = sampler.width;
  const L = sampler.luma;

  let jxx = 0;
  let jxy = 0;
  let jyy = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      const gx =
        -L[(y - 1) * w + (x - 1)] +
        L[(y - 1) * w + (x + 1)] -
        2 * L[y * w + (x - 1)] +
        2 * L[y * w + (x + 1)] -
        L[(y + 1) * w + (x - 1)] +
        L[(y + 1) * w + (x + 1)];
      const gy =
        -L[(y - 1) * w + (x - 1)] -
        2 * L[(y - 1) * w + x] -
        L[(y - 1) * w + (x + 1)] +
        L[(y + 1) * w + (x - 1)] +
        2 * L[(y + 1) * w + x] +
        L[(y + 1) * w + (x + 1)];
      jxx += gx * gx;
      jxy += gx * gy;
      jyy += gy * gy;
    }
  }

  const trace = jxx + jyy;
  if (trace < 1e-5) return;

  const diff = jxx - jyy;
  const disc = Math.sqrt(diff * diff + 4 * jxy * jxy);
  const lambda1 = 0.5 * (trace + disc);
  const lambda2 = 0.5 * (trace - disc);
  const coherence = (lambda1 - lambda2) / (trace + 1e-6);
  if (coherence < 0.12) return;

  let ex = jxy;
  let ey = lambda2 - jxx;
  const len = Math.hypot(ex, ey);
  if (len < 1e-7) {
    ex = 1;
    ey = 0;
  } else {
    ex /= len;
    ey /= len;
  }

  out.du = ex;
  out.dv = sampler.flipY ? -ey : ey;
  out.confidence = Math.min(1, coherence * 1.35);
}

/**
 * Stage 2: Solves smoothed sculptural proxy normals, cavity occlusion,
 * classic 3D sculptural ridge curvature + crown-to-tip gravity flow,
 * and 2D UV structure-tensor streak flow across the welded surface.
 */
export function solveSurfaceFlowField(
  mesh: IntermediateSurfaceMesh
): AnalyzedSurface {
  const W = mesh.weldedPositions.length / 3;
  const totalTriangles = mesh.triWeldedIndices.length / 3;

  // Build 1-ring welded adjacency
  const neighbors: number[][] = Array.from({ length: W }, () => []);
  const link = (a: number, b: number) => {
    if (a === b) return;
    const la = neighbors[a];
    if (la.length < 18 && !la.includes(b)) la.push(b);
    const lb = neighbors[b];
    if (lb.length < 18 && !lb.includes(a)) lb.push(a);
  };

  for (let t = 0; t < totalTriangles; t++) {
    const w0 = mesh.triWeldedIndices[t * 3];
    const w1 = mesh.triWeldedIndices[t * 3 + 1];
    const w2 = mesh.triWeldedIndices[t * 3 + 2];
    link(w0, w1);
    link(w1, w2);
    link(w2, w0);
  }

  // Smooth Proxy Normals (5 Laplacian passes) for unified stylized lighting transfer
  let proxyNorm = new Float32Array(mesh.weldedRawNormals);
  let scratchNorm = new Float32Array(W * 3);
  for (let pass = 0; pass < 5; pass++) {
    for (let i = 0; i < W; i++) {
      let sx = proxyNorm[i * 3] * 1.5;
      let sy = proxyNorm[i * 3 + 1] * 1.5;
      let sz = proxyNorm[i * 3 + 2] * 1.5;
      const nb = neighbors[i];
      for (let k = 0; k < nb.length; k++) {
        const j = nb[k];
        sx += proxyNorm[j * 3];
        sy += proxyNorm[j * 3 + 1];
        sz += proxyNorm[j * 3 + 2];
      }
      const len = Math.hypot(sx, sy, sz) || 1;
      scratchNorm[i * 3] = sx / len;
      scratchNorm[i * 3 + 1] = sy / len;
      scratchNorm[i * 3 + 2] = sz / len;
    }
    const tmp = proxyNorm;
    proxyNorm = scratchNorm;
    scratchNorm = tmp;
  }

  // Compute Cavity Occlusion + Classic 3D Sculptural Ridge Curvature & Crown-to-Tip Flow
  const weldedCavity = new Float32Array(W);
  let weldedFlow = new Float32Array(W * 3);
  const heightSpan = Math.max(0.01, mesh.boundsMax.y - mesh.boundsMin.y);
  const crownX = mesh.center.x;
  const crownY = mesh.boundsMin.y + heightSpan * 0.91;
  const crownZ = mesh.center.z - (mesh.boundsMax.z - mesh.boundsMin.z) * 0.08;

  for (let i = 0; i < W; i++) {
    const px = mesh.weldedPositions[i * 3];
    const py = mesh.weldedPositions[i * 3 + 1];
    const pz = mesh.weldedPositions[i * 3 + 2];

    const rnx = mesh.weldedRawNormals[i * 3];
    const rny = mesh.weldedRawNormals[i * 3 + 1];
    const rnz = mesh.weldedRawNormals[i * 3 + 2];

    const pnx = proxyNorm[i * 3];
    const pny = proxyNorm[i * 3 + 1];
    const pnz = proxyNorm[i * 3 + 2];

    let ux = 0,
      uy = 1,
      uz = 0;
    if (Math.abs(pny) > 0.92) {
      ux = 1;
      uy = 0;
      uz = 0;
    }
    let t1x = uy * pnz - uz * pny;
    let t1y = uz * pnx - ux * pnz;
    let t1z = ux * pny - uy * pnx;
    const t1Len = Math.hypot(t1x, t1y, t1z) || 1;
    t1x /= t1Len;
    t1y /= t1Len;
    t1z /= t1Len;

    const t2x = pny * t1z - pnz * t1y;
    const t2y = pnz * t1x - pnx * t1z;
    const t2z = pnx * t1y - pny * t1x;

    const yNorm = (py - mesh.boundsMin.y) / heightSpan;
    let gx: number;
    let gy: number;
    let gz: number;
    if (yNorm > 0.68) {
      const dx = px - crownX;
      const dy = py - crownY;
      const dz = pz - crownZ;
      const dLen = Math.hypot(dx, dy, dz) || 1;
      gx = (dx / dLen) * 0.58;
      gy = (dy / dLen) * 0.42 - 0.85;
      gz = (dz / dLen) * 0.58;
    } else {
      gx = 0;
      gy = -0.97;
      gz = pz >= mesh.center.z ? 0.12 : -0.06;
    }

    const gDotN = gx * pnx + gy * pny + gz * pnz;
    gx -= gDotN * pnx;
    gy -= gDotN * pny;
    gz -= gDotN * pnz;
    const gLen = Math.hypot(gx, gy, gz);
    if (gLen > 1e-5) {
      gx /= gLen;
      gy /= gLen;
      gz /= gLen;
    } else {
      gx = t1x;
      gy = t1y;
      gz = t1z;
    }

    const nb = neighbors[i];
    let cxx = 0,
      cxy = 0,
      cyy = 0;
    let cavSum = 0;

    for (let k = 0; k < nb.length; k++) {
      const j = nb[k];
      const dnx = mesh.weldedRawNormals[j * 3] - rnx;
      const dny = mesh.weldedRawNormals[j * 3 + 1] - rny;
      const dnz = mesh.weldedRawNormals[j * 3 + 2] - rnz;

      const u1 = dnx * t1x + dny * t1y + dnz * t1z;
      const u2 = dnx * t2x + dny * t2y + dnz * t2z;
      cxx += u1 * u1;
      cxy += u1 * u2;
      cyy += u2 * u2;

      const dpx = mesh.weldedPositions[j * 3] - px;
      const dpy = mesh.weldedPositions[j * 3 + 1] - py;
      const dpz = mesh.weldedPositions[j * 3 + 2] - pz;
      const dpLen = Math.hypot(dpx, dpy, dpz) || 1;
      cavSum += (dpx * rnx + dpy * rny + dpz * rnz) / dpLen;
    }

    if (nb.length > 0) {
      weldedCavity[i] = Math.max(
        0,
        Math.min(1, (cavSum / nb.length) * 2.4 + 0.15)
      );
    }

    let fx = gx,
      fy = gy,
      fz = gz;

    // Sculptural 3D Ridge Axis (minor normal-variation eigenvector runs along sculpted locks)
    const trace = cxx + cyy;
    if (trace > 1e-5) {
      const diff = cxx - cyy;
      const disc = Math.sqrt(diff * diff + 4 * cxy * cxy);
      const l1 = 0.5 * (trace + disc);
      const l2 = 0.5 * (trace - disc);
      const ridgeAniso = Math.min(1, ((l1 - l2) / (trace + 1e-6)) * 1.4);

      if (ridgeAniso > 0.1) {
        let e1 = cxy;
        let e2 = l2 - cxx;
        const eLen = Math.hypot(e1, e2);
        if (eLen > 1e-6) {
          e1 /= eLen;
          e2 /= eLen;
          let rx = t1x * e1 + t2x * e2;
          let ry = t1y * e1 + t2y * e2;
          let rz = t1z * e1 + t2z * e2;
          if (rx * gx + ry * gy + rz * gz < 0) {
            rx = -rx;
            ry = -ry;
            rz = -rz;
          }
          const w = ridgeAniso * 0.72;
          fx = fx * (1 - w) + rx * w;
          fy = fy * (1 - w) + ry * w;
          fz = fz * (1 - w) + rz * w;
          const fl = Math.hypot(fx, fy, fz) || 1;
          fx /= fl;
          fy /= fl;
          fz /= fl;
        }
      }
    }

    weldedFlow[i * 3] = fx;
    weldedFlow[i * 3 + 1] = fy;
    weldedFlow[i * 3 + 2] = fz;
  }

  // Vector-Heat discrete tangent smoothing (5 passes)
  let nextFlow = new Float32Array(W * 3);
  for (let pass = 0; pass < 5; pass++) {
    for (let i = 0; i < W; i++) {
      let sx = weldedFlow[i * 3] * 1.5;
      let sy = weldedFlow[i * 3 + 1] * 1.5;
      let sz = weldedFlow[i * 3 + 2] * 1.5;
      const nb = neighbors[i];
      for (let k = 0; k < nb.length; k++) {
        const j = nb[k];
        sx += weldedFlow[j * 3];
        sy += weldedFlow[j * 3 + 1];
        sz += weldedFlow[j * 3 + 2];
      }
      const pnx = proxyNorm[i * 3];
      const pny = proxyNorm[i * 3 + 1];
      const pnz = proxyNorm[i * 3 + 2];
      const d = sx * pnx + sy * pny + sz * pnz;
      sx -= d * pnx;
      sy -= d * pny;
      sz -= d * pnz;
      const len = Math.hypot(sx, sy, sz) || 1;
      nextFlow[i * 3] = sx / len;
      nextFlow[i * 3 + 1] = sy / len;
      nextFlow[i * 3 + 2] = sz / len;
    }
    const tmp = weldedFlow;
    weldedFlow = nextFlow;
    nextFlow = tmp;
  }

  // Assemble per-triangle SurfaceSamples (7-point UV quadrature for clean chroma boundary & spill-resistant pigment)
  const samples: SurfaceSample[] = new Array(totalTriangles);
  let chromaCount = 0;
  const cOut = {
    r: 0.3,
    g: 0.2,
    b: 0.15,
    cleanR: 0.3,
    cleanG: 0.2,
    cleanB: 0.15,
    greenScore: 0,
    spillScore: 0,
    accessoryScore: 0,
  };
  const qSample = {
    r: 0.3,
    g: 0.2,
    b: 0.15,
    cleanR: 0.3,
    cleanG: 0.2,
    cleanB: 0.15,
    greenScore: 0,
    spillScore: 0,
    accessoryScore: 0,
  };
  const qRawR = new Float32Array(7);
  const qRawG = new Float32Array(7);
  const qRawB = new Float32Array(7);
  const qCleanR = new Float32Array(7);
  const qCleanG = new Float32Array(7);
  const qCleanB = new Float32Array(7);
  const qSpills = new Float32Array(7);
  const qAccs = new Float32Array(7);
  const quadUV = new Float32Array(14);
  const uvDir = { du: 0, dv: 0, confidence: 0 };

  for (let t = 0; t < totalTriangles; t++) {
    const r0 = mesh.triRawIndices[t * 3];
    const r1 = mesh.triRawIndices[t * 3 + 1];
    const r2 = mesh.triRawIndices[t * 3 + 2];

    const w0 = mesh.triWeldedIndices[t * 3];
    const w1 = mesh.triWeldedIndices[t * 3 + 1];
    const w2 = mesh.triWeldedIndices[t * 3 + 2];

    const ax = mesh.rawPositions[r0 * 3],
      ay = mesh.rawPositions[r0 * 3 + 1],
      az = mesh.rawPositions[r0 * 3 + 2];
    const bx = mesh.rawPositions[r1 * 3],
      by = mesh.rawPositions[r1 * 3 + 1],
      bz = mesh.rawPositions[r1 * 3 + 2];
    const cx = mesh.rawPositions[r2 * 3],
      cy = mesh.rawPositions[r2 * 3 + 1],
      cz = mesh.rawPositions[r2 * 3 + 2];

    const px = (ax + bx + cx) / 3;
    const py = (ay + by + cy) / 3;
    const pz = (az + bz + cz) / 3;

    const e1x = bx - ax,
      e1y = by - ay,
      e1z = bz - az;
    const e2x = cx - ax,
      e2y = cy - ay,
      e2z = cz - az;

    const crx = e1y * e2z - e1z * e2y;
    const cry = e1z * e2x - e1x * e2z;
    const crz = e1x * e2y - e1y * e2x;
    const area = Math.hypot(crx, cry, crz) * 0.5;

    let nx =
      (mesh.rawNormals[r0 * 3] +
        mesh.rawNormals[r1 * 3] +
        mesh.rawNormals[r2 * 3]) /
      3;
    let ny =
      (mesh.rawNormals[r0 * 3 + 1] +
        mesh.rawNormals[r1 * 3 + 1] +
        mesh.rawNormals[r2 * 3 + 1]) /
      3;
    let nz =
      (mesh.rawNormals[r0 * 3 + 2] +
        mesh.rawNormals[r1 * 3 + 2] +
        mesh.rawNormals[r2 * 3 + 2]) /
      3;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;

    let pnx =
      (proxyNorm[w0 * 3] + proxyNorm[w1 * 3] + proxyNorm[w2 * 3]) / 3;
    let pny =
      (proxyNorm[w0 * 3 + 1] + proxyNorm[w1 * 3 + 1] + proxyNorm[w2 * 3 + 1]) /
      3;
    let pnz =
      (proxyNorm[w0 * 3 + 2] + proxyNorm[w1 * 3 + 2] + proxyNorm[w2 * 3 + 2]) /
      3;
    const pnl = Math.hypot(pnx, pny, pnz) || 1;
    pnx /= pnl;
    pny /= pnl;
    pnz /= pnl;

    let fgx =
      (weldedFlow[w0 * 3] + weldedFlow[w1 * 3] + weldedFlow[w2 * 3]) / 3;
    let fgy =
      (weldedFlow[w0 * 3 + 1] +
        weldedFlow[w1 * 3 + 1] +
        weldedFlow[w2 * 3 + 1]) /
      3;
    let fgz =
      (weldedFlow[w0 * 3 + 2] +
        weldedFlow[w1 * 3 + 2] +
        weldedFlow[w2 * 3 + 2]) /
      3;
    const fgl = Math.hypot(fgx, fgy, fgz) || 1;
    fgx /= fgl;
    fgy /= fgl;
    fgz /= fgl;

    const u0 = mesh.rawUVs[r0 * 2],
      v0 = mesh.rawUVs[r0 * 2 + 1];
    const u1 = mesh.rawUVs[r1 * 2],
      v1 = mesh.rawUVs[r1 * 2 + 1];
    const u2 = mesh.rawUVs[r2 * 2],
      v2 = mesh.rawUVs[r2 * 2 + 1];
    const cu = (u0 + u1 + u2) / 3;
    const cv = (v0 + v1 + v2) / 3;

    const sIdx = mesh.triSamplerIndex[t];
    const sampler = mesh.samplers[sIdx];
    const fbColor = mesh.fallbackColors[sIdx];

    let ftx = fgx,
      fty = fgy,
      ftz = fgz;
    sampleUVStreakTangent(sampler, cu, cv, uvDir);
    if (uvDir.confidence > 0.12) {
      const du1 = u1 - u0,
        dv1 = v1 - v0;
      const du2 = u2 - u0,
        dv2 = v2 - v0;
      const det = du1 * dv2 - dv1 * du2;
      if (Math.abs(det) > 1e-8) {
        const invDet = 1 / det;
        const dPduX = (e1x * dv2 - e2x * dv1) * invDet;
        const dPduY = (e1y * dv2 - e2y * dv1) * invDet;
        const dPduZ = (e1z * dv2 - e2z * dv1) * invDet;

        const dPdvX = (e2x * du1 - e1x * du2) * invDet;
        const dPdvY = (e2y * du1 - e1y * du2) * invDet;
        const dPdvZ = (e2z * du1 - e1z * du2) * invDet;

        let tx = dPduX * uvDir.du + dPdvX * uvDir.dv;
        let ty = dPduY * uvDir.du + dPdvY * uvDir.dv;
        let tz = dPduZ * uvDir.du + dPdvZ * uvDir.dv;

        const tDotN = tx * pnx + ty * pny + tz * pnz;
        tx -= tDotN * pnx;
        ty -= tDotN * pny;
        tz -= tDotN * pnz;
        const tl = Math.hypot(tx, ty, tz);
        if (tl > 1e-5) {
          tx /= tl;
          ty /= tl;
          tz /= tl;
          if (tx * fgx + ty * fgy + tz * fgz < 0) {
            tx = -tx;
            ty = -ty;
            tz = -tz;
          }
          const uvW = Math.min(0.95, 0.36 + uvDir.confidence * 0.64);
          ftx = fgx * (1 - uvW) + tx * uvW;
          fty = fgy * (1 - uvW) + ty * uvW;
          ftz = fgz * (1 - uvW) + tz * uvW;
          const ftl = Math.hypot(ftx, fty, ftz) || 1;
          ftx /= ftl;
          fty /= ftl;
          ftz /= ftl;
        }
      }
    }

    // 7-point triangle UV quadrature (centroid, 3 corners, 3 edge midpoints):
    // 1) Yields crisp, anti-aliased greenScore & accessoryScore so cuff boundaries stay razor-sharp
    // 2) Isolates majority-hair triangles from cyan cuff bleed AND majority-accessory triangles from hair/green bleed!
    quadUV[0] = cu;
    quadUV[1] = cv;
    quadUV[2] = u0;
    quadUV[3] = v0;
    quadUV[4] = u1;
    quadUV[5] = v1;
    quadUV[6] = u2;
    quadUV[7] = v2;
    quadUV[8] = (u0 + u1) * 0.5;
    quadUV[9] = (v0 + v1) * 0.5;
    quadUV[10] = (u1 + u2) * 0.5;
    quadUV[11] = (v1 + v2) * 0.5;
    quadUV[12] = (u2 + u0) * 0.5;
    quadUV[13] = (v2 + v0) * 0.5;

    samplePigmentAndChroma(sampler, fbColor, cu, cv, cOut);

    let sumGScore = cOut.greenScore * 1.4;
    let sumAccScore = (cOut.accessoryScore ?? 0) * 1.4;
    let sumGW = 1.4;
    let maxG = Math.max(
      cOut.greenScore,
      mesh.rawGreenScores[r0],
      mesh.rawGreenScores[r1],
      mesh.rawGreenScores[r2]
    );
    let maxAcc = cOut.accessoryScore ?? 0;
    let greenHitCount = cOut.greenScore > 0.11 ? 1 : 0;
    let accHitCount = (cOut.accessoryScore ?? 0) > 0.14 ? 1 : 0;

    qRawR[0] = cOut.r;
    qRawG[0] = cOut.g;
    qRawB[0] = cOut.b;
    qCleanR[0] = cOut.cleanR ?? cOut.r;
    qCleanG[0] = cOut.cleanG ?? cOut.g;
    qCleanB[0] = cOut.cleanB ?? cOut.b;
    qSpills[0] = cOut.spillScore ?? 0;
    qAccs[0] = cOut.accessoryScore ?? 0;

    let minSpill = qSpills[0];
    let avgSpillSum = qSpills[0];

    for (let q = 1; q < 7; q++) {
      samplePigmentAndChroma(
        sampler,
        fbColor,
        quadUV[q * 2],
        quadUV[q * 2 + 1],
        qSample
      );
      const qG = qSample.greenScore;
      const qSpill = qSample.spillScore ?? 0;
      const qAcc = qSample.accessoryScore ?? 0;
      const qAreaW = q <= 3 ? 0.85 : 1.05;
      sumGScore += qG * qAreaW;
      sumAccScore += qAcc * qAreaW;
      sumGW += qAreaW;
      if (qG > maxG) maxG = qG;
      if (qAcc > maxAcc) maxAcc = qAcc;
      if (qG > 0.11) greenHitCount++;
      if (qAcc > 0.14) accHitCount++;
      if (qSpill < minSpill) minSpill = qSpill;
      avgSpillSum += qSpill;

      qRawR[q] = qSample.r;
      qRawG[q] = qSample.g;
      qRawB[q] = qSample.b;
      qCleanR[q] = qSample.cleanR ?? qSample.r;
      qCleanG[q] = qSample.cleanG ?? qSample.g;
      qCleanB[q] = qSample.cleanB ?? qSample.b;
      qSpills[q] = qSpill;
      qAccs[q] = qAcc;
    }

    const avgAcc = sumAccScore / sumGW;
    const accMajorityBoost =
      accHitCount >= 5 ? 0.12 : accHitCount >= 4 ? 0.06 : 0;
    const accessoryScore = Math.min(
      1,
      avgAcc * 0.66 + maxAcc * 0.34 + accMajorityBoost * maxAcc
    );
    const isMajorityAccessory = accHitCount >= 4 || avgAcc >= 0.22;

    let rawRSum = 0,
      rawGSum = 0,
      rawBSum = 0,
      cleanRSum = 0,
      cleanGSum = 0,
      cleanBSum = 0,
      colWSum = 0;

    for (let q = 0; q < 7; q++) {
      const qSpill = qSpills[q];
      const qAcc = qAccs[q];
      const baseW = q === 0 ? 1.0 : q <= 3 ? 0.9 : 1.0;
      // Majority-hair triangles penalize both green spill AND accessory corners so straddling hair keeps pure melanin;
      // Majority-accessory triangles weight strongly toward pure accessory texels so cuffs preserve crisp cyan pigment!
      const penalty = isMajorityAccessory
        ? Math.max(0, 0.65 - qAcc) + qSpill * 0.5
        : Math.max(qSpill, qAcc * 1.35);
      const wCol =
        baseW / (0.0008 + penalty * penalty * penalty + penalty * 0.08);
      rawRSum += qRawR[q] * wCol;
      rawGSum += qRawG[q] * wCol;
      rawBSum += qRawB[q] * wCol;
      cleanRSum += qCleanR[q] * wCol;
      cleanGSum += qCleanG[q] * wCol;
      cleanBSum += qCleanB[q] * wCol;
      colWSum += wCol;
    }

    const avgG = sumGScore / sumGW;
    // Majority-green boundary polygons (where >= 4 of 7 sample points sit in chroma skin) receive a clean edge boost
    // so thin green halo slivers don't cling to hairlines or mustache corners, while genuine hair polygons stay intact.
    const majorityBoost = greenHitCount >= 5 ? 0.1 : greenHitCount >= 4 ? 0.045 : 0;
    const greenScore = Math.min(
      1,
      avgG * 0.64 + maxG * 0.36 + majorityBoost * maxG
    );
    if (greenScore > 0.14) chromaCount++;

    const invColW = 1 / Math.max(1e-8, colWSum);
    const triRawR = rawRSum * invColW;
    const triRawG = rawGSum * invColW;
    const triRawB = rawBSum * invColW;
    const triCleanR = cleanRSum * invColW;
    const triCleanG = cleanGSum * invColW;
    const triCleanB = cleanBSum * invColW;
    const greenSpill = Math.min(1, minSpill * 0.45 + (avgSpillSum / 7) * 0.55);

    const cavity =
      (weldedCavity[w0] + weldedCavity[w1] + weldedCavity[w2]) / 3;
    const yNorm = Math.max(0, Math.min(1, (py - mesh.boundsMin.y) / heightSpan));

    samples[t] = {
      px,
      py,
      pz,
      ax,
      ay,
      az,
      bx,
      by,
      bz,
      cx,
      cy,
      cz,
      nx,
      ny,
      nz,
      pnx,
      pny,
      pnz,
      fgx,
      fgy,
      fgz,
      ftx,
      fty,
      ftz,
      cr: triRawR,
      cg: triRawG,
      cb: triRawB,
      cleanCr: triCleanR,
      cleanCg: triCleanG,
      cleanCb: triCleanB,
      greenScore,
      greenSpill,
      accessoryScore,
      area,
      cavity,
      yNorm,
    };
  }

  return {
    name: mesh.name,
    totalTriangles,
    hasChromaKeyMask:
      totalTriangles > 0 && chromaCount / totalTriangles > 0.04,
    normalizationScale: mesh.normalizationScale,
    normalizationOffset: mesh.normalizationOffset,
    boundsMin: mesh.boundsMin,
    boundsMax: mesh.boundsMax,
    center: mesh.center,
    samples,
    rawPositions: mesh.rawPositions,
    rawNormals: mesh.rawNormals,
    triRawIndices: mesh.triRawIndices,
    triWeldedIndices: mesh.triWeldedIndices,
    weldedPositions: mesh.weldedPositions,
    normalizedSourceGroup: mesh.normalizedSourceGroup,
  };
}
