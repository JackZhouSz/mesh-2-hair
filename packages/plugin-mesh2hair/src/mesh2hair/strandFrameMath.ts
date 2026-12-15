/**
 * Singularity-free right-handed Bishop parallel-transport frame utilities for 3D hair curves.
 *
 * Canonical Mesh2Hair strand frame invariant (established across Stages 4, 4b, 4c, 5, Sculpt & Physics):
 *   - `tangent` (`T`): unit curve tangent from root (`p = 0`) toward tip (`p = P - 1`)
 *   - `side` (`S`): unit ribbon width axis, `S = T × N`
 *   - `fiberNormal` (`N`): unit outward shading normal, `N = S × T`
 *
 * Guarantees `|T| = |S| = |N| = 1`, `T · S = T · N = S · N = 0`, and zero `NaN` / zero-vector collapse
 * even when `T` is parallel to the surface normal, aligned with `±X / ±Y / ±Z`, or when adjacent control
 * points coincide.
 */

/**
 * Computes a unit tangent vector at control point `p` (`0 <= p < pointsPerStrand`) of a strand starting
 * at float offset `strandBase` inside `positions`.
 *
 * Uses central/forward/backward finite differences on immediate neighbors when non-degenerate
 * (preserving 100% identical floating-point results on well-spaced curves), and scans outward for the
 * nearest distinct control points when adjacent vertices coincide.
 */
export function computeCurvePointTangent(
  positions: ArrayLike<number>,
  strandBase: number,
  pointsPerStrand: number,
  p: number,
  outTan: Float64Array | Float32Array | number[],
  fallbackTx = 0,
  fallbackTy = -1,
  fallbackTz = 0
): void {
  const last = pointsPerStrand - 1;
  const idx = strandBase + p * 3;
  const iPrev = p <= 0 ? idx : idx - 3;
  const iNext = p >= last ? idx : idx + 3;

  let tx = positions[iNext] - positions[iPrev];
  let ty = positions[iNext + 1] - positions[iPrev + 1];
  let tz = positions[iNext + 2] - positions[iPrev + 2];
  let tl = Math.hypot(tx, ty, tz);

  if (tl > 1e-6) {
    outTan[0] = tx / tl;
    outTan[1] = ty / tl;
    outTan[2] = tz / tl;
    return;
  }

  // Adjacent vertices coincide: expand window outward to find nearest distinct chord along the strand
  for (let step = 2; step <= last; step++) {
    const kPrev = Math.max(0, p - step);
    const kNext = Math.min(last, p + step);
    if (kNext === kPrev) continue;
    const bPrev = strandBase + kPrev * 3;
    const bNext = strandBase + kNext * 3;
    tx = positions[bNext] - positions[bPrev];
    ty = positions[bNext + 1] - positions[bPrev + 1];
    tz = positions[bNext + 2] - positions[bPrev + 2];
    tl = Math.hypot(tx, ty, tz);
    if (tl > 1e-6) {
      outTan[0] = tx / tl;
      outTan[1] = ty / tl;
      outTan[2] = tz / tl;
      return;
    }
  }

  // Entire strand is collapsed to a single 3D point: normalize fallback tangent
  const fl = Math.hypot(fallbackTx, fallbackTy, fallbackTz);
  if (fl > 1e-6) {
    outTan[0] = fallbackTx / fl;
    outTan[1] = fallbackTy / fl;
    outTan[2] = fallbackTz / fl;
  } else {
    outTan[0] = 0;
    outTan[1] = -1;
    outTan[2] = 0;
  }
}

/**
 * Parallel-transports a previous fiber normal `(prevNx, prevNy, prevNz)` onto the plane orthogonal to
 * unit tangent `(tx, ty, tz)`, writing `[sx, sy, sz, fnx, fny, fnz]` into `outFrame`.
 *
 * When `prevN` is collinear with `T` (or zero), projects `(initNx, initNy, initNz)` orthogonal to `T`;
 * if `initN` is also collinear with `T` (e.g. a bristle emerging straight along the surface normal),
 * selects a guaranteed non-collinear cardinal axis (`|tz| < 0.9 ? +Z : +Y`) so `side` and `fiberNormal`
 * never collapse to `(0, 0, 0)`.
 */
export function stepNormalBishopFrame(
  tx: number,
  ty: number,
  tz: number,
  prevNx: number,
  prevNy: number,
  prevNz: number,
  initNx: number,
  initNy: number,
  initNz: number,
  outFrame: Float64Array | Float32Array | number[]
): void {
  const nDotT = prevNx * tx + prevNy * ty + prevNz * tz;
  let fnx = prevNx - nDotT * tx;
  let fny = prevNy - nDotT * ty;
  let fnz = prevNz - nDotT * tz;
  let fnLen = Math.hypot(fnx, fny, fnz);

  if (fnLen > 1e-5) {
    fnx /= fnLen;
    fny /= fnLen;
    fnz /= fnLen;
  } else {
    // Try projecting initial reference normal orthogonal to T
    const iDotT = initNx * tx + initNy * ty + initNz * tz;
    fnx = initNx - iDotT * tx;
    fny = initNy - iDotT * ty;
    fnz = initNz - iDotT * tz;
    fnLen = Math.hypot(fnx, fny, fnz);

    if (fnLen > 1e-5) {
      fnx /= fnLen;
      fny /= fnLen;
      fnz /= fnLen;
    } else {
      // Guaranteed non-collinear axis for any unit vector T (`fnLen >= 0.4358`)
      if (Math.abs(tz) < 0.9) {
        fnx = -tz * tx;
        fny = -tz * ty;
        fnz = 1 - tz * tz;
      } else {
        fnx = -ty * tx;
        fny = 1 - ty * ty;
        fnz = -ty * tz;
      }
      fnLen = Math.hypot(fnx, fny, fnz) || 1;
      fnx /= fnLen;
      fny /= fnLen;
      fnz /= fnLen;
    }
  }

  // Right-handed ribbon width vector: side = T × fiberNormal
  let sx = ty * fnz - tz * fny;
  let sy = tz * fnx - tx * fnz;
  let sz = tx * fny - ty * fnx;
  const sLen = Math.hypot(sx, sy, sz) || 1;
  sx /= sLen;
  sy /= sLen;
  sz /= sLen;

  outFrame[0] = sx;
  outFrame[1] = sy;
  outFrame[2] = sz;
  outFrame[3] = fnx;
  outFrame[4] = fny;
  outFrame[5] = fnz;
}

/**
 * Parallel-transports a reference ribbon side vector `(refSx, refSy, refSz)` onto the plane orthogonal to
 * unit tangent `(tx, ty, tz)`, writing `[sx, sy, sz, fnx, fny, fnz]` into `outFrame` with
 * `fiberNormal = normalize(side × T)`.
 *
 * Used by interactive Groom Sculpting and Chaos FTL-XPBD CPU skinning to preserve ribbon roll continuity
 * without singularities along `(0, 0, ±1)` or `(0, ±1, 0)`.
 */
export function stepSideBishopFrame(
  tx: number,
  ty: number,
  tz: number,
  refSx: number,
  refSy: number,
  refSz: number,
  outFrame: Float64Array | Float32Array | number[]
): void {
  const dotST = refSx * tx + refSy * ty + refSz * tz;
  let sx = refSx - tx * dotST;
  let sy = refSy - ty * dotST;
  let sz = refSz - tz * dotST;
  let sl = Math.hypot(sx, sy, sz);

  if (sl < 1e-5) {
    // Guaranteed orthogonal vector for every unit vector T on S^2 (`sl >= 0.4358`, `S · T === 0`)
    if (Math.abs(ty) < 0.9) {
      sx = -tz;
      sy = 0;
      sz = tx;
    } else {
      sx = ty;
      sy = -tx;
      sz = 0;
    }
    sl = Math.hypot(sx, sy, sz) || 1;
  }
  sx /= sl;
  sy /= sl;
  sz /= sl;

  // Canonical right-handed outward normal: fiberNormal = side × tangent
  const fnx = sy * tz - sz * ty;
  const fny = sz * tx - sx * tz;
  const fnz = sx * ty - sy * tx;
  const fnl = Math.hypot(fnx, fny, fnz) || 1;

  outFrame[0] = sx;
  outFrame[1] = sy;
  outFrame[2] = sz;
  outFrame[3] = fnx / fnl;
  outFrame[4] = fny / fnl;
  outFrame[5] = fnz / fnl;
}
