import * as THREE from 'three';

export interface TexturePixelBuffer {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  luma: Float32Array;
  flipY: boolean;
}

export interface IntermediateSurfaceMesh {
  name: string;
  normalizationScale: number;
  normalizationOffset: [number, number, number];
  boundsMin: THREE.Vector3;
  boundsMax: THREE.Vector3;
  center: THREE.Vector3;
  normalizedSourceGroup: THREE.Group;
  rawPositions: Float32Array;
  rawNormals: Float32Array;
  rawUVs: Float32Array;
  rawGreenScores: Float32Array;
  triRawIndices: Uint32Array;
  triWeldedIndices: Uint32Array;
  triSamplerIndex: Int32Array;
  weldedPositions: Float32Array;
  weldedRawNormals: Float32Array;
  samplers: (TexturePixelBuffer | null)[];
  fallbackColors: THREE.Color[];
}

function srgbByteToLinear(byteVal: number): number {
  const c = byteVal / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function extractTexturePixelBuffer(
  texture: THREE.Texture | null | undefined,
  maxResolution = 1024
): TexturePixelBuffer | null {
  if (!texture || !texture.image) return null;

  // Headless / WebWorker / Node.js support for THREE.DataTexture or raw { data, width, height }
  const rawImg = texture.image as {
    data?: ArrayLike<number>;
    width?: number;
    height?: number;
  };
  if (
    rawImg.data &&
    typeof rawImg.width === 'number' &&
    typeof rawImg.height === 'number' &&
    Number.isFinite(rawImg.width) &&
    Number.isFinite(rawImg.height) &&
    rawImg.width > 0 &&
    rawImg.height > 0 &&
    rawImg.data.length > 0
  ) {
    const srcW = Math.max(1, Math.floor(rawImg.width));
    const srcH = Math.max(1, Math.floor(rawImg.height));
    const scale = Math.min(1, maxResolution / Math.max(srcW, srcH));
    const width = Math.max(16, Math.round(srcW * scale));
    const height = Math.max(16, Math.round(srcH * scale));
    const pixels = new Uint8ClampedArray(width * height * 4);
    const luma = new Float32Array(width * height);
    const rawChannels = Math.floor(rawImg.data.length / (srcW * srcH));
    const channels =
      rawChannels >= 4 ? 4 : rawChannels === 3 ? 3 : rawChannels >= 1 ? rawChannels : 4;

    for (let y = 0; y < height; y++) {
      const sy = Math.min(srcH - 1, Math.floor((y / height) * srcH));
      for (let x = 0; x < width; x++) {
        const sx = Math.min(srcW - 1, Math.floor((x / width) * srcW));
        const sp = (sy * srcW + sx) * channels;
        const dp = (y * width + x) * 4;
        const raw0 = rawImg.data[sp] ?? 0;
        const r0 = Number.isFinite(raw0) ? raw0 : 0;
        const raw1 = channels >= 3 ? (rawImg.data[sp + 1] ?? 0) : r0;
        const raw2 = channels >= 3 ? (rawImg.data[sp + 2] ?? 0) : r0;
        const raw3 = channels >= 4 ? (rawImg.data[sp + 3] ?? 255) : 255;
        const r = r0;
        const g = Number.isFinite(raw1) ? raw1 : 0;
        const b = Number.isFinite(raw2) ? raw2 : 0;
        const a = Number.isFinite(raw3) ? raw3 : 255;
        pixels[dp] = r;
        pixels[dp + 1] = g;
        pixels[dp + 2] = b;
        pixels[dp + 3] = a;
        luma[y * width + x] =
          (0.299 * pixels[dp] + 0.587 * pixels[dp + 1] + 0.114 * pixels[dp + 2]) /
          255;
      }
    }

    return {
      width,
      height,
      pixels,
      luma,
      flipY: Boolean(texture.flipY),
    };
  }

  if (typeof document === 'undefined') return null;
  const img = texture.image as
    | HTMLImageElement
    | HTMLCanvasElement
    | ImageBitmap;
  const srcW = (img as HTMLImageElement).naturalWidth || img.width || 0;
  const srcH = (img as HTMLImageElement).naturalHeight || img.height || 0;
  if (srcW <= 0 || srcH <= 0) return null;

  const scale = Math.min(1, maxResolution / Math.max(srcW, srcH));
  const width = Math.max(16, Math.round(srcW * scale));
  const height = Math.max(16, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(img as CanvasImageSource, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const luma = new Float32Array(width * height);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
    luma[i] =
      (0.299 * pixels[p] + 0.587 * pixels[p + 1] + 0.114 * pixels[p + 2]) / 255;
  }

  return {
    width,
    height,
    pixels,
    luma,
    flipY: Boolean(texture.flipY),
  };
}

export interface ChromaPigmentSample {
  r: number;
  g: number;
  b: number;
  cleanR: number;
  cleanG: number;
  cleanB: number;
  greenScore: number;
  spillScore: number;
  accessoryScore: number;
}

/**
 * Evaluates non-melanin cool accessory pigment dominance (`accessoryScore` in `0..1`,
 * e.g. cyan, turquoise, teal, azure, royal blue, violet/magenta hair cuffs & ties)
 * BEFORE chroma-key green cutout and green-spill compensation:
 * - Natural hair melanin (black, chestnut, auburn, blonde, ash, silver/white) has `bs <= rs + 0.06` or low saturation.
 * - Chroma-key green dummy skin has `gs >> bs` (`gs / bs > 1.70`).
 * - Cool cyan/teal/blue/violet accessories have strong blue elevation over red (`bs > rs + 0.075`)
 *   with high chromatic saturation and `gs / bs <= 1.62` (or purple/magenta `bs > gs + 0.10`).
 */
export function evaluateAccessoryChromaSrgb(
  rs: number,
  gs: number,
  bs: number
): number {
  const maxC = Math.max(rs, gs, bs);
  const minC = Math.min(rs, gs, bs);
  const chroma = maxC - minC;
  if (maxC < 0.07 || chroma < 0.075) return 0;
  const sat = chroma / Math.max(0.07, maxC);
  if (sat < 0.28) return 0;

  // 1. Cyan / Teal / Turquoise / Azure / Blue band: B elevated over R, and G not overwhelmingly > B (unlike green bust skin)
  let coolScore = 0;
  const blueOverRed = bs - rs;
  if (blueOverRed > 0.075) {
    const gOverB = gs / Math.max(0.03, bs);
    if (gOverB < 1.66) {
      const greenSkinExclusion =
        gOverB <= 1.34 ? 1 : Math.max(0, 1 - (gOverB - 1.34) / 0.32);
      const satGate = Math.min(1, Math.max(0, (sat - 0.28) / 0.24));
      const excessNorm = Math.min(1, (blueOverRed - 0.075) / 0.26);
      // Boost true cyan/teal where both G and B sit well above R
      const cyanBalance =
        Math.min(gs, bs) > rs + 0.06
          ? Math.min(1, (Math.min(gs, bs) - rs - 0.06) / 0.22)
          : 0;
      coolScore =
        Math.max(excessNorm * 0.92, cyanBalance) *
        satGate *
        greenSkinExclusion;
    }
  }

  // 2. Violet / Purple / Magenta band: B and R elevated over G with clear blue excess over green
  let violetScore = 0;
  if (bs > gs + 0.11 && rs > gs + 0.04 && bs > rs * 0.68) {
    const satGate = Math.min(1, Math.max(0, (sat - 0.32) / 0.24));
    violetScore = Math.min(1, ((bs - gs - 0.11) / 0.26) * satGate);
  }

  return Math.max(0, Math.min(1, Math.max(coolScore, violetScore)));
}

/**
 * Evaluates non-melanin accessory dominance (`accessoryScore`), perceptual chroma-key green dominance
 * (`greenScore` for skin cutout), and continuous melanin green-bleed contamination (`spillScore` for color
 * compensation, catching yellow-olive / chartreuse mixtures where `G <= R` on brown hair borders).
 */
export function evaluateChromaAndSpillSrgb(
  rs: number,
  gs: number,
  bs: number,
  rLin: number,
  gLin: number,
  bLin: number,
  outScores: {
    greenScore: number;
    spillScore: number;
    accessoryScore?: number;
  }
): void {
  const accessoryScore = evaluateAccessoryChromaSrgb(rs, gs, bs);
  outScores.accessoryScore = accessoryScore;
  // Suppress false green-skin / green-spill firing on cyan & turquoise cuffs evaluated before despill
  const nonAccessoryGate =
    accessoryScore > 0.08
      ? Math.max(0, 1 - Math.min(1, (accessoryScore - 0.08) * 1.65))
      : 1;

  const primaryExcess = Math.max(0, gs - Math.max(rs, bs));
  // Catch anti-aliased lime/chartreuse skin fringe where G >= 0.96*R and B is suppressed,
  // while keeping warm blonde/auburn/brown hair (where R > G * 1.04) at 0.00 skin penalty.
  let limeFringe = 0;
  if (gs >= rs * 0.95 && gs > bs + 0.075) {
    const rbBase = 0.72 * rs + 0.28 * bs;
    const gate = Math.min(1, Math.max(0, (gs - rs * 0.95) / 0.1));
    limeFringe = Math.max(0, gs - rbBase) * 0.54 * gate;
  }
  outScores.greenScore =
    Math.max(primaryExcess, Math.min(1, primaryExcess * 0.76 + limeFringe)) *
    nonAccessoryGate;

  // Natural hair melanin curve in linear RGB satisfies gLin <= ~0.53*rLin + 0.47*bLin
  // across black, brown, auburn, golden blonde, ash blonde, and neutral grey/white hair.
  // Even 10-25% green-key bleed into brown hair creates yellow-olive where gLin >> naturalGMax.
  const naturalGMax = 0.52 * rLin + 0.48 * bLin;
  const linExcess = Math.max(0, gLin - naturalGMax);
  const relLinSpill =
    linExcess > 0.003
      ? linExcess / Math.max(0.035, gLin + 0.22 * rLin)
      : 0;
  const srgbOliveExcess =
    gs > bs + 0.05 ? Math.max(0, gs - (0.64 * rs + 0.36 * bs)) : 0;

  outScores.spillScore =
    Math.min(
      1,
      Math.max(
        outScores.greenScore * 1.35,
        relLinSpill * 1.18,
        srgbOliveExcess * 1.25
      )
    ) * nonAccessoryGate;
}

const UV_LOOKAHEAD_DIRS: readonly [number, number][] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [-0.7071, -0.7071],
  [0.7071, -0.7071],
  [-0.7071, 0.7071],
  [0.7071, 0.7071],
];
const UV_LOOKAHEAD_RADII: readonly number[] = [4, 10, 18, 28];

/**
 * Bilinearly samples true linear RGB pigment, computes accessory chroma + perceptual chroma-key green score +
 * olive/chartreuse spill score, and finds a clean multi-ring interior hair UV candidate
 * (skipping empty black UV-atlas padding gutters and non-melanin accessory islands).
 */
export function samplePigmentAndChroma(
  sampler: TexturePixelBuffer | null,
  fallbackColor: THREE.Color,
  u: number,
  v: number,
  out: {
    r: number;
    g: number;
    b: number;
    cleanR?: number;
    cleanG?: number;
    cleanB?: number;
    greenScore: number;
    spillScore?: number;
    accessoryScore?: number;
  }
): void {
  const scores = { greenScore: 0, spillScore: 0, accessoryScore: 0 };
  if (!sampler || sampler.width < 1 || sampler.height < 1) {
    out.r = Number.isFinite(fallbackColor.r) ? fallbackColor.r : 0.43;
    out.g = Number.isFinite(fallbackColor.g) ? fallbackColor.g : 0.31;
    out.b = Number.isFinite(fallbackColor.b) ? fallbackColor.b : 0.23;
    const rs = Math.pow(Math.max(0, out.r), 1 / 2.2);
    const gs = Math.pow(Math.max(0, out.g), 1 / 2.2);
    const bs = Math.pow(Math.max(0, out.b), 1 / 2.2);
    evaluateChromaAndSpillSrgb(rs, gs, bs, out.r, out.g, out.b, scores);
    out.greenScore = scores.greenScore;
    out.spillScore = scores.spillScore;
    out.accessoryScore = scores.accessoryScore;
    out.cleanR = out.r;
    out.cleanG = out.g;
    out.cleanB = out.b;
    return;
  }

  const safeU = Number.isFinite(u) ? u : 0.5;
  const safeV = Number.isFinite(v) ? v : 0.5;
  const uu = ((safeU % 1) + 1) % 1;
  const vvRaw = ((safeV % 1) + 1) % 1;
  const vv = sampler.flipY ? 1 - vvRaw : vvRaw;

  const fx = uu * (sampler.width - 1);
  const fy = vv * (sampler.height - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(sampler.width - 1, x0 + 1);
  const y1 = Math.min(sampler.height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;

  const p00 = (y0 * sampler.width + x0) * 4;
  const p10 = (y0 * sampler.width + x1) * 4;
  const p01 = (y1 * sampler.width + x0) * 4;
  const p11 = (y1 * sampler.width + x1) * 4;

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  const rByte =
    sampler.pixels[p00] * w00 +
    sampler.pixels[p10] * w10 +
    sampler.pixels[p01] * w01 +
    sampler.pixels[p11] * w11;
  const gByte =
    sampler.pixels[p00 + 1] * w00 +
    sampler.pixels[p10 + 1] * w10 +
    sampler.pixels[p01 + 1] * w01 +
    sampler.pixels[p11 + 1] * w11;
  const bByte =
    sampler.pixels[p00 + 2] * w00 +
    sampler.pixels[p10 + 2] * w10 +
    sampler.pixels[p01 + 2] * w01 +
    sampler.pixels[p11 + 2] * w11;

  const rLin = srgbByteToLinear(rByte);
  const gLin = srgbByteToLinear(gByte);
  const bLin = srgbByteToLinear(bByte);

  const rs = rByte / 255;
  const gs = gByte / 255;
  const bs = bByte / 255;
  evaluateChromaAndSpillSrgb(rs, gs, bs, rLin, gLin, bLin, scores);

  out.r = rLin;
  out.g = gLin;
  out.b = bLin;
  out.greenScore = scores.greenScore;
  out.spillScore = scores.spillScore;
  out.accessoryScore = scores.accessoryScore;

  let cleanR = rLin;
  let cleanG = gLin;
  let cleanB = bLin;

  // Never run green-despill UV lookahead on non-melanin accessory texels (preserves cyan/blue cuffs verbatim)
  if (scores.spillScore > 0.015 && scores.accessoryScore < 0.14) {
    let bestCost = scores.spillScore;
    const baseByteSum = rByte + gByte + bByte;
    const minValidByteSum = baseByteSum > 24 ? 16 : 4;
    const resScale = Math.max(
      0.5,
      Math.min(2.0, Math.max(sampler.width, sampler.height) / 1024)
    );
    const candScores = { greenScore: 0, spillScore: 0, accessoryScore: 0 };

    for (let ri = 0; ri < UV_LOOKAHEAD_RADII.length; ri++) {
      const step = Math.max(1, Math.round(UV_LOOKAHEAD_RADII[ri] * resScale));
      const distPenalty = ri * 0.012;
      for (let di = 0; di < UV_LOOKAHEAD_DIRS.length; di++) {
        const dir = UV_LOOKAHEAD_DIRS[di];
        const nx = Math.max(
          0,
          Math.min(sampler.width - 1, Math.round(fx + dir[0] * step))
        );
        const ny = Math.max(
          0,
          Math.min(sampler.height - 1, Math.round(fy + dir[1] * step))
        );
        const np = (ny * sampler.width + nx) * 4;
        const nr = sampler.pixels[np];
        const ng = sampler.pixels[np + 1];
        const nb = sampler.pixels[np + 2];
        // Skip empty pitch-black UV-atlas background padding outside UV islands
        if (nr + ng + nb < minValidByteSum) continue;

        const nRLin = srgbByteToLinear(nr);
        const nGLin = srgbByteToLinear(ng);
        const nBLin = srgbByteToLinear(nb);
        evaluateChromaAndSpillSrgb(
          nr / 255,
          ng / 255,
          nb / 255,
          nRLin,
          nGLin,
          nBLin,
          candScores
        );
        // Reject accessory texels (e.g. cyan cuffs) as despill candidates for melanin hair
        if (candScores.accessoryScore > 0.12) continue;
        const cost = candScores.spillScore + distPenalty;
        if (cost < bestCost) {
          bestCost = cost;
          cleanR = nRLin;
          cleanG = nGLin;
          cleanB = nBLin;
        }
      }
      if (bestCost < 0.025) break;
    }
  }

  out.cleanR = cleanR;
  out.cleanG = cleanG;
  out.cleanB = cleanB;
}

/**
 * Stage 1: Extracts, normalizes, and topologically welds triangles & textures from any THREE.Object3D.
 */
export function extractIntermediateSurface(
  rawRoot: THREE.Object3D,
  name = 'model',
  targetHeight = 1.8
): IntermediateSurfaceMesh {
  rawRoot.updateMatrixWorld(true);

  const rawBox = new THREE.Box3();
  const boxVertTmp = new THREE.Vector3();
  rawRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const posAttr = obj.geometry.getAttribute('position');
    if (!posAttr) return;
    for (let i = 0; i < posAttr.count; i++) {
      boxVertTmp.fromBufferAttribute(posAttr, i).applyMatrix4(obj.matrixWorld);
      if (
        Number.isFinite(boxVertTmp.x) &&
        Number.isFinite(boxVertTmp.y) &&
        Number.isFinite(boxVertTmp.z)
      ) {
        rawBox.expandByPoint(boxVertTmp);
      }
    }
  });
  if (
    rawBox.isEmpty() ||
    !Number.isFinite(rawBox.min.x) ||
    !Number.isFinite(rawBox.min.y) ||
    !Number.isFinite(rawBox.min.z) ||
    !Number.isFinite(rawBox.max.x) ||
    !Number.isFinite(rawBox.max.y) ||
    !Number.isFinite(rawBox.max.z)
  ) {
    rawBox.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
  }
  const rawSize = rawBox.getSize(new THREE.Vector3());
  const rawCenter = rawBox.getCenter(new THREE.Vector3());
  const safeTargetHeight =
    Number.isFinite(targetHeight) && targetHeight > 1e-4 ? targetHeight : 1.8;
  const maxDim = Math.max(0.001, rawSize.x, rawSize.y, rawSize.z);

  const normScale = safeTargetHeight / maxDim;
  const offsetX = -rawCenter.x;
  const offsetY = -rawBox.min.y;
  const offsetZ = -rawCenter.z;

  const normMatrix = new THREE.Matrix4()
    .makeScale(normScale, normScale, normScale)
    .multiply(new THREE.Matrix4().makeTranslation(offsetX, offsetY, offsetZ));

  const normalizedSourceGroup = new THREE.Group();
  normalizedSourceGroup.add(rawRoot.clone(true));
  normalizedSourceGroup.position.set(
    offsetX * normScale,
    offsetY * normScale,
    offsetZ * normScale
  );
  normalizedSourceGroup.scale.setScalar(normScale);
  normalizedSourceGroup.updateMatrixWorld(true);

  const samplers: (TexturePixelBuffer | null)[] = [];
  const fallbackColors: THREE.Color[] = [];
  const meshEntries: {
    geometry: THREE.BufferGeometry;
    worldMat: THREE.Matrix4;
    normalMat: THREE.Matrix3;
    samplerIdx: number;
  }[] = [];

  const texCache = new Map<THREE.Texture, TexturePixelBuffer | null>();

  rawRoot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    let tex: THREE.Texture | null = null;
    let fallbackColor = new THREE.Color('#6e4e3a');

    if (mat && 'map' in mat && mat.map instanceof THREE.Texture) {
      tex = mat.map;
    }
    if (mat && 'color' in mat && mat.color instanceof THREE.Color) {
      fallbackColor = mat.color.clone();
    }

    let sampler: TexturePixelBuffer | null = null;
    if (tex) {
      if (texCache.has(tex)) {
        sampler = texCache.get(tex) ?? null;
      } else {
        sampler = extractTexturePixelBuffer(tex);
        texCache.set(tex, sampler);
      }
    }

    const samplerIdx = samplers.length;
    samplers.push(sampler);
    fallbackColors.push(fallbackColor);

    const worldMat = new THREE.Matrix4().multiplyMatrices(
      normMatrix,
      obj.matrixWorld
    );
    const normalMat = new THREE.Matrix3().getNormalMatrix(worldMat);

    meshEntries.push({
      geometry: obj.geometry,
      worldMat,
      normalMat,
      samplerIdx,
    });
  });

  const vertPos: number[] = [];
  const vertNorm: number[] = [];
  const vertUV: number[] = [];
  const vertGreen: number[] = [];
  const triRaw: number[] = [];
  const triWelded: number[] = [];
  const triSampler: number[] = [];

  const weldMap = new Map<string, number>();
  const weldedPos: number[] = [];
  const weldedNormSum: number[] = [];
  const weldQuant = 750;

  const vTmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();
  const cOut = { r: 0, g: 0, b: 0, greenScore: 0 };

  const boundsMin = new THREE.Vector3(Infinity, Infinity, Infinity);
  const boundsMax = new THREE.Vector3(-Infinity, -Infinity, -Infinity);

  for (const entry of meshEntries) {
    const geo = entry.geometry;
    const posAttr = geo.getAttribute('position');
    if (!posAttr) continue;
    const normAttr = geo.getAttribute('normal');
    const uvAttr = geo.getAttribute('uv');
    const indexAttr = geo.getIndex();

    const baseRaw = vertPos.length / 3;
    const rawToWelded = new Uint32Array(posAttr.count);
    const validVertex = new Uint8Array(posAttr.count);
    const sampler = samplers[entry.samplerIdx];
    const fbColor = fallbackColors[entry.samplerIdx];

    for (let i = 0; i < posAttr.count; i++) {
      vTmp.fromBufferAttribute(posAttr, i).applyMatrix4(entry.worldMat);
      const isPosFinite =
        Number.isFinite(vTmp.x) &&
        Number.isFinite(vTmp.y) &&
        Number.isFinite(vTmp.z);
      if (isPosFinite) {
        validVertex[i] = 1;
        boundsMin.min(vTmp);
        boundsMax.max(vTmp);
      } else {
        vTmp.set(0, 0, 0);
      }

      if (normAttr) {
        nTmp.fromBufferAttribute(normAttr, i).applyMatrix3(entry.normalMat);
        if (
          !Number.isFinite(nTmp.x) ||
          !Number.isFinite(nTmp.y) ||
          !Number.isFinite(nTmp.z) ||
          nTmp.lengthSq() < 1e-12
        ) {
          nTmp.set(0, 1, 0);
        } else {
          nTmp.normalize();
        }
      } else {
        nTmp.set(0, 1, 0);
      }

      const rawU = uvAttr ? uvAttr.getX(i) : 0.5;
      const rawV = uvAttr ? uvAttr.getY(i) : 0.5;
      const u = Number.isFinite(rawU) ? rawU : 0.5;
      const v = Number.isFinite(rawV) ? rawV : 0.5;
      samplePigmentAndChroma(sampler, fbColor, u, v, cOut);

      vertPos.push(vTmp.x, vTmp.y, vTmp.z);
      vertNorm.push(nTmp.x, nTmp.y, nTmp.z);
      vertUV.push(u, v);
      vertGreen.push(cOut.greenScore);

      const key = `${Math.round(vTmp.x * weldQuant)}_${Math.round(
        vTmp.y * weldQuant
      )}_${Math.round(vTmp.z * weldQuant)}`;
      let wIdx = weldMap.get(key);
      if (wIdx === undefined) {
        wIdx = weldedPos.length / 3;
        weldMap.set(key, wIdx);
        weldedPos.push(vTmp.x, vTmp.y, vTmp.z);
        weldedNormSum.push(nTmp.x, nTmp.y, nTmp.z);
      } else {
        weldedNormSum[wIdx * 3] += nTmp.x;
        weldedNormSum[wIdx * 3 + 1] += nTmp.y;
        weldedNormSum[wIdx * 3 + 2] += nTmp.z;
      }
      rawToWelded[i] = wIdx;
    }

    const triCount = indexAttr
      ? Math.floor(indexAttr.count / 3)
      : Math.floor(posAttr.count / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = indexAttr ? indexAttr.getX(t * 3) : t * 3;
      const i1 = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;
      if (
        !Number.isInteger(i0) ||
        !Number.isInteger(i1) ||
        !Number.isInteger(i2) ||
        i0 < 0 ||
        i1 < 0 ||
        i2 < 0 ||
        i0 >= posAttr.count ||
        i1 >= posAttr.count ||
        i2 >= posAttr.count ||
        !validVertex[i0] ||
        !validVertex[i1] ||
        !validVertex[i2]
      ) {
        continue;
      }

      triRaw.push(baseRaw + i0, baseRaw + i1, baseRaw + i2);
      triWelded.push(rawToWelded[i0], rawToWelded[i1], rawToWelded[i2]);
      triSampler.push(entry.samplerIdx);
    }
  }

  if (boundsMin.x === Infinity) {
    boundsMin.set(-0.5, 0, -0.5);
    boundsMax.set(0.5, safeTargetHeight, 0.5);
  }
  const center = boundsMin.clone().add(boundsMax).multiplyScalar(0.5);

  const W = weldedPos.length / 3;
  const weldedRawNormals = new Float32Array(W * 3);
  for (let i = 0; i < W; i++) {
    const nx = weldedNormSum[i * 3];
    const ny = weldedNormSum[i * 3 + 1];
    const nz = weldedNormSum[i * 3 + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    weldedRawNormals[i * 3] = nx / len;
    weldedRawNormals[i * 3 + 1] = ny / len;
    weldedRawNormals[i * 3 + 2] = nz / len;
  }

  return {
    name,
    normalizationScale: normScale,
    normalizationOffset: [offsetX, offsetY, offsetZ],
    boundsMin,
    boundsMax,
    center,
    normalizedSourceGroup,
    rawPositions: new Float32Array(vertPos),
    rawNormals: new Float32Array(vertNorm),
    rawUVs: new Float32Array(vertUV),
    rawGreenScores: new Float32Array(vertGreen),
    triRawIndices: new Uint32Array(triRaw),
    triWeldedIndices: new Uint32Array(triWelded),
    triSamplerIndex: new Int32Array(triSampler),
    weldedPositions: new Float32Array(weldedPos),
    weldedRawNormals,
    samplers,
    fallbackColors,
  };
}
