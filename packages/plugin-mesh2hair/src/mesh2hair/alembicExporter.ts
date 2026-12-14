import {
  DEFAULT_GROOM_NECK_ELEVATION_CM,
  createCoordinateTransformer,
  isIdentityGroomExportTransform,
  resolveExportAllowedGroupIds,
  sanitizeGroomExportTransform,
} from './serializers';
import { getGroomGroupWidthScale } from './stages/5_geometryBuilder';
import type {
  GroomCoordinateSpace,
  GroomExportBoundsCm,
  GroomExportFilter,
  GroomExportTransform,
  SegmentedHairVolume,
  TracedStrandCloud,
} from './types';

/**
 * Pure TypeScript Ogawa v1 Binary Alembic (`.abc`) Exporter for Unreal Engine 5 Groom & Blender 4.x/5.x.
 *
 * Implements Epic Games' Alembic Hair Groom Specification v1.5 (`groom_version_major = 1`,
 * `groom_version_minor = 5`) directly in the browser with zero external dependencies:
 * - `/Groom` (`AbcGeom_Xform_v3`)
 *   - `/Groom/Guides` (`AbcGeom_Curve_v2`, `groom_guide = 1`)
 *   - `/Groom/RenderStrands` (`AbcGeom_Curve_v2`, `groom_guide = 0`)
 *
 * Guarantees every active semantic `groom_group_id` (`0..4`: `head_hair`, `mustache`, `beard`,
 * `stubble`, `eyebrows`) has valid simulation guides and globally unique `groom_id` indices.
 */

const DATA_BIT = 1n << 63n;
const PROP_SCALAR = 1;
const PROP_ARRAY = 2;

const POD_BOOL = 0;
const POD_UINT8 = 1;
const POD_INT16 = 4;
const POD_INT32 = 6;
const POD_F32 = 10;
const POD_F64 = 11;

const CURVE_SCHEMA = 'schema=AbcGeom_Curve_v2;schemaBaseType=AbcGeom_GeomBase_v1';
const XFORM_SCHEMA = 'schema=AbcGeom_Xform_v3';

const textEncoder = new TextEncoder();

class ByteSink {
  private chunks: Uint8Array[] = [];
  private offset = 0;

  public tell(): number {
    return this.offset;
  }

  public write(bytes: Uint8Array): void {
    if (bytes.byteLength === 0) return;
    // Copy view slice when needed so pooled/shared buffers never mutate written chunks
    const owned =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? bytes
        : bytes.slice();
    this.chunks.push(owned);
    this.offset += owned.byteLength;
  }

  public writeRawView(bytes: Uint8Array): void {
    if (bytes.byteLength === 0) return;
    this.chunks.push(bytes);
    this.offset += bytes.byteLength;
  }

  public toBlob(mime = 'application/octet-stream'): Blob {
    return new Blob(this.chunks as BlobPart[], { type: mime });
  }

  public toUint8Array(): Uint8Array {
    return concatBytes(this.chunks);
  }
}

function u64LE(v: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
}

function u32LE(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, true);
  return b;
}

function i32LE(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, v | 0, true);
  return b;
}

function i16LE(v: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setInt16(0, v, true);
  return b;
}

function asBytes(arr: ArrayBufferView): Uint8Array {
  return new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (let i = 0; i < parts.length; i++) {
    total += parts[i].byteLength;
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (let i = 0; i < parts.length; i++) {
    out.set(parts[i], off);
    off += parts[i].byteLength;
  }
  return out;
}

/**
 * Deterministic 128-bit content key for Ogawa sample & property deduplication tags.
 */
function computeContentKey(blocks: Uint8Array[]): Uint8Array {
  let h1 = 0x6c62272e07bb0142n;
  let h2 = 0x62b821756295c58dn;
  const prime = 0x00000100000001b3n;
  const mask64 = 0xffffffffffffffffn;

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx];
    const step = block.byteLength > 65536 ? 7 : 1;
    for (let i = 0; i < block.byteLength; i += step) {
      const byteVal = BigInt(block[i]);
      h1 = ((h1 ^ byteVal) * prime) & mask64;
      h2 = ((h2 ^ (byteVal + BigInt(i & 255))) * prime) & mask64;
    }
    h1 = ((h1 ^ BigInt(block.byteLength)) * prime) & mask64;
  }

  const out = new Uint8Array(16);
  const dv = new DataView(out.buffer);
  dv.setBigUint64(0, h1, true);
  dv.setBigUint64(8, h2, true);
  return out;
}

interface OgawaPropNode {
  name: string;
  flags: number;
  meta: string;
  pointer: bigint;
  key: Uint8Array;
}

interface OgawaObjectNode {
  header: Uint8Array;
  pointer: bigint;
  key: Uint8Array;
}

function encodePropHeader(p: OgawaPropNode): Uint8Array {
  const nameB = textEncoder.encode(p.name);
  const metaB = textEncoder.encode(p.meta);
  const flags = p.flags | (metaB.length > 0 ? 0xff << 20 : 0);
  const parts: Uint8Array[] = [u32LE(flags)];
  if (p.flags !== 0) {
    parts.push(new Uint8Array([1]));
  }
  parts.push(new Uint8Array([nameB.length]), nameB);
  if (metaB.length > 0) {
    parts.push(new Uint8Array([metaB.length]), metaB);
  }
  return concatBytes(parts);
}

class OgawaArchiveWriter {
  private sink = new ByteSink();
  private headerBytes = new Uint8Array(16);

  constructor() {
    this.headerBytes.set(textEncoder.encode('Ogawa'), 0);
    this.headerBytes[5] = 0x00;
    this.headerBytes[6] = 0x00;
    this.headerBytes[7] = 0x01;
    this.sink.writeRawView(this.headerBytes);
  }

  public data(...blocks: Uint8Array[]): bigint {
    let size = 0;
    for (let i = 0; i < blocks.length; i++) {
      size += blocks[i].byteLength;
    }
    if (size === 0) return DATA_BIT;
    const addr = BigInt(this.sink.tell());
    this.sink.write(u64LE(BigInt(size)));
    for (let i = 0; i < blocks.length; i++) {
      this.sink.write(blocks[i]);
    }
    return addr | DATA_BIT;
  }

  public group(entries: bigint[]): bigint {
    if (entries.length === 0) return 0n;
    const addr = BigInt(this.sink.tell());
    const buf = new Uint8Array((entries.length + 1) * 8);
    const dv = new DataView(buf.buffer);
    dv.setBigUint64(0, BigInt(entries.length), true);
    for (let i = 0; i < entries.length; i++) {
      dv.setBigUint64((i + 1) * 8, entries[i], true);
    }
    this.sink.writeRawView(buf);
    return addr;
  }

  public leaf(
    name: string,
    pod: number,
    extent: number,
    raw: Uint8Array,
    isArray = false,
    meta = ''
  ): OgawaPropNode {
    const key = computeContentKey([raw]);
    const sample = this.data(key, raw);
    const entries = isArray ? [sample, DATA_BIT] : [sample];
    const flags =
      (extent << 12) |
      (pod << 4) |
      0x0c00 |
      (isArray ? PROP_ARRAY : PROP_SCALAR);
    return {
      name,
      flags,
      meta,
      pointer: this.group(entries),
      key,
    };
  }

  public compound(
    name: string,
    children: OgawaPropNode[],
    meta = ''
  ): OgawaPropNode {
    const headers = concatBytes(children.map(encodePropHeader));
    const entries = children.map((c) => c.pointer);
    if (entries.length > 0) {
      entries.push(this.data(headers));
    }
    const key = computeContentKey([headers, ...children.map((c) => c.key)]);
    return {
      name,
      flags: 0,
      meta,
      pointer: this.group(entries),
      key,
    };
  }

  public object(
    name: string,
    meta: string,
    props: OgawaPropNode,
    children: OgawaObjectNode[] = []
  ): OgawaObjectNode {
    const childHeaders = concatBytes(children.map((c) => c.header));
    const childKey = computeContentKey([
      childHeaders,
      ...children.map((c) => c.key),
    ]);
    const headers = this.data(childHeaders, props.key, childKey);
    const pointer = this.group([
      props.pointer,
      ...children.map((c) => c.pointer),
      headers,
    ]);
    const nameB = textEncoder.encode(name);
    const metaB = textEncoder.encode(meta);
    const header =
      metaB.length > 0
        ? concatBytes([
            u32LE(nameB.length),
            nameB,
            new Uint8Array([0xff]),
            u32LE(metaB.length),
            metaB,
          ])
        : concatBytes([u32LE(nameB.length), nameB, new Uint8Array([0])]);
    return {
      header,
      pointer,
      key: computeContentKey([props.key, childKey]),
    };
  }

  private finalizeArchive(topPointer: bigint, archiveInfo: string): void {
    const tsBuf = new Uint8Array(24);
    const dv = new DataView(tsBuf.buffer);
    dv.setUint32(0, 1, true);
    dv.setFloat64(4, 1.0, true);
    dv.setUint32(12, 1, true);
    dv.setFloat64(16, 0.0, true);

    const archive = this.group([
      this.data(i32LE(0)),
      this.data(i32LE(10809)), // Alembic 1.8.9 archive version tag
      topPointer,
      this.data(textEncoder.encode(archiveInfo)),
      this.data(tsBuf),
      DATA_BIT,
    ]);

    this.headerBytes[5] = 0xff;
    this.headerBytes[6] = 0x00;
    this.headerBytes[7] = 0x01;
    new DataView(this.headerBytes.buffer).setBigUint64(8, archive, true);
  }

  public finishBlob(topPointer: bigint, archiveInfo: string): Blob {
    this.finalizeArchive(topPointer, archiveInfo);
    return this.sink.toBlob('application/octet-stream');
  }

  public finishBytes(topPointer: bigint, archiveInfo: string): Uint8Array {
    this.finalizeArchive(topPointer, archiveInfo);
    return this.sink.toUint8Array();
  }
}

function buildGeomParamMeta(scope: 'uni' | 'vtx', pod: number, extent = 1): string {
  const podName = pod === POD_INT32 ? 'int32_t' : 'float32_t';
  const interp = extent > 1 ? 'interpretation=vector;' : '';
  return `arrayExtent=1;geoScope=${scope};${interp}isGeomParam=true;podExtent=${extent};podName=${podName}`;
}

interface AlembicCurveSetPayload {
  cv: Int32Array;
  xyz: Float32Array;
  groups: Int32Array;
  ids: Int32Array;
  guideFlags: Int32Array;
  uv: Float32Array;
  width: Float32Array;
  rgb: Float32Array;
}

function buildCurveSetPayload(
  cloud: TracedStrandCloud,
  strandIndices: number[],
  isGuideSet: boolean,
  startCurveId: number,
  coordinateSpace: GroomCoordinateSpace,
  volume: SegmentedHairVolume | null | undefined,
  baseStrandWidth: number,
  tipTaperPower: number,
  exportTransform?: Partial<GroomExportTransform> | null
): AlembicCurveSetPayload {
  const nCurves = strandIndices.length;
  const P = cloud.pointsPerStrand;
  const nVerts = nCurves * P;

  const cv = new Int32Array(nCurves);
  const groups = new Int32Array(nCurves);
  const ids = new Int32Array(nCurves);
  const guideFlags = new Int32Array(nCurves);
  const uv = new Float32Array(nCurves * 2);

  const xyz = new Float32Array(nVerts * 3);
  const width = new Float32Array(nVerts);
  const rgb = new Float32Array(nVerts * 3);

  const xf = createCoordinateTransformer(
    coordinateSpace,
    volume,
    exportTransform
  );
  const guideFlagVal = isGuideSet ? 1 : 0;

  for (let c = 0; c < nCurves; c++) {
    const s = strandIndices[c];
    const gid = Math.min(4, Math.max(0, cloud.strandGroupIds[s] ?? 0));
    const strandWidthMult = cloud.strandWidthScales?.[s] ?? 1.0;

    cv[c] = P;
    groups[c] = gid;
    ids[c] = startCurveId + c;
    guideFlags[c] = guideFlagVal;

    const sBase = s * P * 3;
    const [rootU, rootV] = xf.computeSphericalRootUV(
      cloud.positions[sBase],
      cloud.positions[sBase + 1],
      cloud.positions[sBase + 2]
    );
    uv[c * 2] = rootU;
    uv[c * 2 + 1] = rootV;

    // Physical fiber root diameter in target units (meters or centimeters)
    const groupBaseWidth = gid === 0 ? baseStrandWidth : 0.0042;
    const rootPhysicalWidth = Math.max(
      coordinateSpace === 'ue5MetaHumanCentimeters' ? 0.009 : 0.00009,
      groupBaseWidth *
        0.08 *
        strandWidthMult *
        getGroomGroupWidthScale(gid) *
        xf.lengthScale
    );

    const vtxBase = c * P;
    for (let p = 0; p < P; p++) {
      const srcIdx = sBase + p * 3;
      const rx = cloud.positions[srcIdx];
      const ry = cloud.positions[srcIdx + 1];
      const rz = cloud.positions[srcIdx + 2];

      let outX: number;
      let outY: number;
      let outZ: number;

      if (coordinateSpace === 'ue5MetaHumanCentimeters') {
        // Convert Blender Z-up cm (+X right, -Y forward, +Z up) -> Native UE5 Groom (+X forward, +Y right, +Z up)
        // so dragging .abc into UE5 Groom Importer works with identity Rotation (0,0,0) & Scale (1,1,1)
        const [bx, by, bz] = xf.transformPoint(rx, ry, rz);
        outX = -by;
        outY = -bx;
        outZ = bz;
      } else if (coordinateSpace === 'blenderZUpMeters') {
        // Blender's built-in C++ Alembic importer converts Y-up Alembic -> Z-up Blender via (x, -z, y),
        // so writing (bx, bz, -by) lands directly upright at (bx, by, bz) in Blender 4.x/5.x with default settings!
        const [bx, by, bz] = xf.transformPoint(rx, ry, rz);
        outX = bx;
        outY = bz;
        outZ = -by;
      } else {
        const [tx, ty, tz] = xf.transformPoint(rx, ry, rz);
        outX = tx;
        outY = ty;
        outZ = tz;
      }

      const dstVtx = vtxBase + p;
      xyz[dstVtx * 3] = outX;
      xyz[dstVtx * 3 + 1] = outY;
      xyz[dstVtx * 3 + 2] = outZ;

      const t = P > 1 ? p / (P - 1) : 0;
      const taper = Math.max(0.1, Math.pow(1 - t, tipTaperPower));
      width[dstVtx] = rootPhysicalWidth * taper;

      rgb[dstVtx * 3] = Math.max(0, Math.min(1, cloud.colors[srcIdx]));
      rgb[dstVtx * 3 + 1] = Math.max(0, Math.min(1, cloud.colors[srcIdx + 1]));
      rgb[dstVtx * 3 + 2] = Math.max(0, Math.min(1, cloud.colors[srcIdx + 2]));
    }
  }

  return { cv, xyz, groups, ids, guideFlags, uv, width, rgb };
}

function writeAlembicCurveObject(
  w: OgawaArchiveWriter,
  name: string,
  data: AlembicCurveSetPayload
): OgawaObjectNode {
  const geomParam = (
    propName: string,
    values: ArrayBufferView,
    scope: 'uni' | 'vtx',
    pod = POD_F32,
    extent = 1
  ) =>
    w.leaf(
      propName,
      pod,
      extent,
      asBytes(values),
      true,
      buildGeomParamMeta(scope, pod, extent)
    );

  const groomWidthProp = geomParam('groom_width', data.width, 'vtx', POD_F32, 1);
  const arbGeomParams = w.compound('.arbGeomParams', [
    geomParam('groom_guide', data.guideFlags, 'uni', POD_INT32, 1),
    geomParam('groom_group_id', data.groups, 'uni', POD_INT32, 1),
    geomParam('groom_id', data.ids, 'uni', POD_INT32, 1),
    geomParam('groom_root_uv', data.uv, 'uni', POD_F32, 2),
    groomWidthProp,
    geomParam('groom_color', data.rgb, 'vtx', POD_F32, 3),
  ]);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < data.xyz.length; i += 3) {
    const x = data.xyz[i];
    const y = data.xyz[i + 1];
    const z = data.xyz[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) {
    minX = minY = minZ = 0;
    maxX = maxY = maxZ = 0;
  }

  const selfBounds = new Float64Array([minX, minY, minZ, maxX, maxY, maxZ]);
  const standardWidthAlias: OgawaPropNode = {
    ...groomWidthProp,
    name: 'width',
  };

  const geomSchema = w.compound(
    '.geom',
    [
      w.leaf(
        '.selfBnds',
        POD_F64,
        6,
        asBytes(selfBounds),
        false,
        'interpretation=box'
      ),
      w.leaf(
        'P',
        POD_F32,
        3,
        asBytes(data.xyz),
        true,
        'geoScope=vtx;interpretation=point'
      ),
      w.leaf('nVertices', POD_INT32, 1, asBytes(data.cv), true),
      // kLinear (1), kNonPeriodic (0), kNoBasis (0), pad (0)
      w.leaf('curveBasisAndType', POD_UINT8, 4, new Uint8Array([1, 0, 0, 0])),
      standardWidthAlias,
      arbGeomParams,
    ],
    CURVE_SCHEMA
  );

  return w.object(
    name,
    `${CURVE_SCHEMA};schemaObjTitle=AbcGeom_Curve_v2:.geom`,
    w.compound('', [geomSchema])
  );
}

/**
 * Selects active render strands and ensures every non-empty `groom_group_id` (`0..4`)
 * has a well-distributed set of simulation guide curves (`groom_guide = 1`) for UE5 Chaos Groom.
 */
export function collectRenderAndGuideStrands(
  cloud: TracedStrandCloud,
  allowedSet: Set<number> | null = null
): {
  renderIndices: number[];
  guideIndices: number[];
} {
  const activeMask = cloud.strandActive;
  const byGroup: number[][] = [[], [], [], [], []];
  const flaggedGuidesByGroup: number[][] = [[], [], [], [], []];
  const renderIndices: number[] = [];

  for (let s = 0; s < cloud.strandCount; s++) {
    if (activeMask && activeMask[s] === 0) continue;
    const gid = Math.min(4, Math.max(0, cloud.strandGroupIds[s] ?? 0));
    if (allowedSet && !allowedSet.has(gid)) continue;
    renderIndices.push(s);
    byGroup[gid].push(s);
    if (cloud.strandGuideFlags[s]) {
      flaggedGuidesByGroup[gid].push(s);
    }
  }

  const guideIndices: number[] = [];
  for (let gid = 0; gid < 5; gid++) {
    const groupAll = byGroup[gid];
    if (groupAll.length === 0) continue;

    const flagged = flaggedGuidesByGroup[gid];
    // Target ~6–10% guides per group (at least min(groupAll.length, 4), capped cleanly for UE5 Chaos performance)
    const minGuidesNeeded = Math.min(
      groupAll.length,
      Math.max(4, Math.round(groupAll.length * 0.04))
    );
    const maxGuidesForGroup = gid === 0 ? 640 : 160;

    if (flagged.length >= minGuidesNeeded) {
      if (flagged.length <= maxGuidesForGroup) {
        for (let i = 0; i < flagged.length; i++) {
          guideIndices.push(flagged[i]);
        }
      } else {
        const stride = flagged.length / maxGuidesForGroup;
        for (let i = 0; i < maxGuidesForGroup; i++) {
          guideIndices.push(
            flagged[Math.min(flagged.length - 1, Math.floor(i * stride))]
          );
        }
      }
    } else {
      const targetCount = Math.min(
        maxGuidesForGroup,
        Math.max(minGuidesNeeded, Math.round(groupAll.length * 0.07))
      );
      const picked = new Set<number>(flagged);
      const stride = groupAll.length / Math.max(1, targetCount);
      for (let i = 0; i < targetCount && picked.size < targetCount; i++) {
        picked.add(
          groupAll[Math.min(groupAll.length - 1, Math.floor(i * stride))]
        );
      }
      for (const idx of picked) {
        guideIndices.push(idx);
      }
    }
  }

  return { renderIndices, guideIndices };
}

/**
 * Computes the exact bounding box of the filtered exported curves (both render strands and guides)
 * in canonical UE5 Z-Up centimeters (`+X` Forward, `+Y` Right, `+Z` Up).
 */
export function computeGroomExportBoundsInUE5Cm(
  cloud: TracedStrandCloud,
  volume?: SegmentedHairVolume | null,
  allowedGroups?: GroomExportFilter | readonly number[] | null,
  exportTransform?: Partial<GroomExportTransform> | null
): GroomExportBoundsCm | null {
  const allowedSet = resolveExportAllowedGroupIds(allowedGroups);
  const { renderIndices, guideIndices } = collectRenderAndGuideStrands(
    cloud,
    allowedSet
  );
  if (renderIndices.length === 0) {
    return null;
  }

  const cleanTransform = sanitizeGroomExportTransform(exportTransform);
  const xf = createCoordinateTransformer(
    'ue5MetaHumanCentimeters',
    volume,
    cleanTransform
  );
  const P = cloud.pointsPerStrand;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < renderIndices.length; i++) {
    const s = renderIndices[i];
    const sBase = s * P * 3;
    for (let p = 0; p < P; p++) {
      const idx = sBase + p * 3;
      const [ux, uy, uz] = xf.transformPointToUE5Cm(
        cloud.positions[idx],
        cloud.positions[idx + 1],
        cloud.positions[idx + 2]
      );
      if (ux < minX) minX = ux;
      if (ux > maxX) maxX = ux;
      if (uy < minY) minY = uy;
      if (uy > maxY) maxY = uy;
      if (uz < minZ) minZ = uz;
      if (uz > maxZ) maxZ = uz;
    }
  }

  if (!Number.isFinite(minX)) {
    return null;
  }

  return {
    minX: Math.round(minX * 100) / 100,
    maxX: Math.round(maxX * 100) / 100,
    minY: Math.round(minY * 100) / 100,
    maxY: Math.round(maxY * 100) / 100,
    minZ: Math.round(minZ * 100) / 100,
    maxZ: Math.round(maxZ * 100) / 100,
    pivotZCm:
      Math.round(
        (DEFAULT_GROOM_NECK_ELEVATION_CM + cleanTransform.offsetZCm) * 100
      ) / 100,
    curveCount: renderIndices.length,
    guideCount: guideIndices.length,
  };
}

export interface AlembicExportOptions {
  coordinateSpace?: GroomCoordinateSpace;
  volume?: SegmentedHairVolume | null;
  sourceName?: string;
  baseStrandWidth?: number;
  tipTaperPower?: number;
  guidesOnly?: boolean;
  /** Independent export group filter (e.g. 'scalpOnly' -> group 0 only, excluding mustache & beard) */
  allowedGroups?: GroomExportFilter | readonly number[] | null;
  /** Shared UE5 Z-Up export transform (uniform scale + XYZ offset in cm) applied to both Guides and RenderStrands */
  exportTransform?: Partial<GroomExportTransform> | null;
}

/**
 * Encodes a `TracedStrandCloud` directly into a binary Ogawa v1 `.abc` Alembic Groom `Blob`
 * ready for drag-and-drop import into Unreal Engine 5 (`GroomAsset`) or Blender 4.x/5.x.
 */
export function serializeStrandCloudToAlembicBlob(
  cloud: TracedStrandCloud,
  options: AlembicExportOptions = {}
): Blob {
  const bytes = serializeStrandCloudToAlembicBytes(cloud, options);
  return new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
}

export function serializeStrandCloudToAlembicBytes(
  cloud: TracedStrandCloud,
  options: AlembicExportOptions = {}
): Uint8Array {
  const coordinateSpace = options.coordinateSpace ?? 'ue5MetaHumanCentimeters';
  const baseStrandWidth = options.baseStrandWidth ?? 0.0165;
  const tipTaperPower = options.tipTaperPower ?? 0.68;
  const guidesOnly = options.guidesOnly ?? false;
  const sourceName = options.sourceName ?? 'Mesh2Hair';
  const allowedSet = resolveExportAllowedGroupIds(options.allowedGroups);
  const cleanTransform = sanitizeGroomExportTransform(options.exportTransform);

  const { renderIndices, guideIndices } = collectRenderAndGuideStrands(
    cloud,
    allowedSet
  );
  if (renderIndices.length === 0) {
    throw new Error(
      'No active hair strands match the selected export group filter for Alembic (.abc).'
    );
  }

  const w = new OgawaArchiveWriter();
  const children: OgawaObjectNode[] = [];

  const guidesPayload = buildCurveSetPayload(
    cloud,
    guideIndices,
    true,
    0,
    coordinateSpace,
    options.volume,
    baseStrandWidth,
    tipTaperPower,
    cleanTransform
  );
  children.push(writeAlembicCurveObject(w, 'Guides', guidesPayload));

  if (!guidesOnly) {
    const renderPayload = buildCurveSetPayload(
      cloud,
      renderIndices,
      false,
      guideIndices.length,
      coordinateSpace,
      options.volume,
      baseStrandWidth,
      tipTaperPower,
      cleanTransform
    );
    children.push(writeAlembicCurveObject(w, 'RenderStrands', renderPayload));
  }

  const userProps = w.compound('.userProperties', [
    w.leaf('groom_version_major', POD_INT16, 1, i16LE(1)),
    w.leaf('groom_version_minor', POD_INT16, 1, i16LE(5)),
  ]);

  const identityMat = new Float64Array(16);
  identityMat[0] = 1.0;
  identityMat[5] = 1.0;
  identityMat[10] = 1.0;
  identityMat[15] = 1.0;

  const xformSchema = w.compound(
    '.xform',
    [
      w.leaf('.inherits', POD_BOOL, 1, new Uint8Array([1])),
      w.leaf('.ops', POD_UINT8, 1, new Uint8Array([0x30])),
      w.leaf('.vals', POD_F64, 16, asBytes(identityMat)),
      userProps,
    ],
    XFORM_SCHEMA
  );

  const groomRoot = w.object(
    'Groom',
    `${XFORM_SCHEMA};schemaObjTitle=AbcGeom_Xform_v3:.xform`,
    w.compound('', [xformSchema]),
    children
  );

  const topObj = w.object('', '', w.compound('', []), [groomRoot]);
  const spaceDesc =
    coordinateSpace === 'ue5MetaHumanCentimeters'
      ? 'UE5 Groom (cm, +X forward, +Z up)'
      : coordinateSpace === 'blenderZUpMeters'
        ? 'Blender Groom (m)'
        : 'Normalized Y-Up';
  const xfDesc = isIdentityGroomExportTransform(cleanTransform)
    ? ''
    : ` [UE5 scale=${cleanTransform.scale.toFixed(3)}, offsetCm=(${cleanTransform.offsetXCm.toFixed(2)},${cleanTransform.offsetYCm.toFixed(2)},${cleanTransform.offsetZCm.toFixed(2)})]`;

  return w.finishBytes(
    topObj.pointer,
    `_ai_Application=Mesh2Hair Studio;_ai_Description=${sourceName} ${spaceDesc}${xfDesc}`
  );
}
