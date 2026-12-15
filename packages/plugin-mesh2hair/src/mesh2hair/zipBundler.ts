/**
 * Pure-TypeScript PKZIP v2.0 archive builder & verifier (`STORE` / uncompressed, UTF-8).
 * Packages matched `<base>-groom-curves.json` + `import_<base>_to_metahuman.py` into ONE `.zip`
 * download so Chrome / modern browsers never block a second automatic file download.
 */

export interface ZipFileInput {
  /** Relative filename inside the ZIP archive (e.g. `model-scalp-groom-curves.json`) */
  filename: string;
  /** UTF-8 string or raw binary payload */
  content: string | Uint8Array;
  /** Optional modification date (defaults to current time) */
  modifiedAt?: Date;
}

export interface ParsedZipEntry {
  filename: string;
  compressionMethod: number;
  crc32: number;
  computedCrc32: number;
  crcValid: boolean;
  compressedSize: number;
  uncompressedSize: number;
  data: Uint8Array;
  text: () => string;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Computes standard IEEE 802.3 CRC-32 checksum over a byte buffer.
 */
export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Sanitizes a relative archive path to prevent directory traversal (`..`), leading slashes, or backslashes.
 */
export function sanitizeZipEntryFilename(rawName: string): string {
  const normalized = rawName
    .replace(/\\/g, '/')
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part !== '.' && part !== '..')
    .join('/');
  return normalized || 'file.bin';
}

function encodeDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  const month = Math.min(12, Math.max(1, date.getMonth() + 1));
  const day = Math.min(31, Math.max(1, date.getDate()));
  const hours = Math.min(23, Math.max(0, date.getHours()));
  const minutes = Math.min(59, Math.max(0, date.getMinutes()));
  const seconds = Math.min(29, Math.max(0, Math.floor(date.getSeconds() / 2)));

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Builds a standards-compliant PKZIP v2.0 archive (`STORE`, General Purpose Flag `0x0800` UTF-8)
 * directly in memory with zero external dependencies.
 */
export function buildZipArchive(inputs: readonly ZipFileInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const prepared = inputs.map((item) => {
    const cleanName = sanitizeZipEntryFilename(item.filename);
    const nameBytes = encoder.encode(cleanName);
    const dataBytes =
      typeof item.content === 'string'
        ? encoder.encode(item.content)
        : item.content;
    const crc = computeCrc32(dataBytes);
    const { dosTime, dosDate } = encodeDosDateTime(item.modifiedAt ?? new Date());
    return {
      cleanName,
      nameBytes,
      dataBytes,
      crc,
      dosTime,
      dosDate,
      localHeaderOffset: 0,
    };
  });

  let localTotalBytes = 0;
  let centralTotalBytes = 0;
  for (let i = 0; i < prepared.length; i++) {
    const entry = prepared[i];
    entry.localHeaderOffset = localTotalBytes;
    localTotalBytes += 30 + entry.nameBytes.length + entry.dataBytes.length;
    centralTotalBytes += 46 + entry.nameBytes.length;
  }

  const totalBytes = localTotalBytes + centralTotalBytes + 22;
  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);
  const utf8Flag = 0x0800;
  const versionNeeded = 20; // PKZIP 2.0
  const versionMadeBy = 20;

  let cursor = 0;
  for (let i = 0; i < prepared.length; i++) {
    const entry = prepared[i];
    const size = entry.dataBytes.length;

    // Local File Header (30 bytes + filename)
    view.setUint32(cursor, 0x04034b50, true); // signature PK\x03\x04
    view.setUint16(cursor + 4, versionNeeded, true);
    view.setUint16(cursor + 6, utf8Flag, true);
    view.setUint16(cursor + 8, 0, true); // compression = 0 (STORE)
    view.setUint16(cursor + 10, entry.dosTime, true);
    view.setUint16(cursor + 12, entry.dosDate, true);
    view.setUint32(cursor + 14, entry.crc, true);
    view.setUint32(cursor + 18, size, true);
    view.setUint32(cursor + 22, size, true);
    view.setUint16(cursor + 26, entry.nameBytes.length, true);
    view.setUint16(cursor + 28, 0, true); // extra field length
    cursor += 30;

    out.set(entry.nameBytes, cursor);
    cursor += entry.nameBytes.length;

    out.set(entry.dataBytes, cursor);
    cursor += size;
  }

  const centralDirOffset = cursor;
  for (let i = 0; i < prepared.length; i++) {
    const entry = prepared[i];
    const size = entry.dataBytes.length;

    // Central Directory File Header (46 bytes + filename)
    view.setUint32(cursor, 0x02014b50, true); // signature PK\x01\x02
    view.setUint16(cursor + 4, versionMadeBy, true);
    view.setUint16(cursor + 6, versionNeeded, true);
    view.setUint16(cursor + 8, utf8Flag, true);
    view.setUint16(cursor + 10, 0, true); // compression = 0 (STORE)
    view.setUint16(cursor + 12, entry.dosTime, true);
    view.setUint16(cursor + 14, entry.dosDate, true);
    view.setUint32(cursor + 16, entry.crc, true);
    view.setUint32(cursor + 20, size, true);
    view.setUint32(cursor + 24, size, true);
    view.setUint16(cursor + 28, entry.nameBytes.length, true);
    view.setUint16(cursor + 30, 0, true); // extra length
    view.setUint16(cursor + 32, 0, true); // comment length
    view.setUint16(cursor + 34, 0, true); // disk number start
    view.setUint16(cursor + 36, 0, true); // internal file attrs
    view.setUint32(cursor + 38, 0, true); // external file attrs
    view.setUint32(cursor + 42, entry.localHeaderOffset, true);
    cursor += 46;

    out.set(entry.nameBytes, cursor);
    cursor += entry.nameBytes.length;
  }

  const centralDirSize = cursor - centralDirOffset;

  // End of Central Directory Record (22 bytes)
  view.setUint32(cursor, 0x06054b50, true); // signature PK\x05\x06
  view.setUint16(cursor + 4, 0, true); // disk number
  view.setUint16(cursor + 6, 0, true); // central dir start disk
  view.setUint16(cursor + 8, prepared.length, true);
  view.setUint16(cursor + 10, prepared.length, true);
  view.setUint32(cursor + 12, centralDirSize, true);
  view.setUint32(cursor + 16, centralDirOffset, true);
  view.setUint16(cursor + 20, 0, true); // comment length

  return out;
}

/**
 * Parses and validates a PKZIP `STORE` archive created by `buildZipArchive`,
 * verifying EOCD, Central Directory headers, Local File Headers, and CRC-32 checksums.
 */
export function inspectZipArchive(archiveBytes: Uint8Array): ParsedZipEntry[] {
  if (archiveBytes.byteLength < 22) {
    throw new Error('Invalid ZIP archive: shorter than 22-byte EOCD record.');
  }
  const view = new DataView(
    archiveBytes.buffer,
    archiveBytes.byteOffset,
    archiveBytes.byteLength
  );
  const decoder = new TextDecoder('utf-8');

  let eocdOffset = -1;
  const minSearch = Math.max(0, archiveBytes.byteLength - 65557);
  for (let pos = archiveBytes.byteLength - 22; pos >= minSearch; pos--) {
    if (view.getUint32(pos, true) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: End of Central Directory signature not found.');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  if (centralDirOffset + centralDirSize > eocdOffset) {
    throw new Error('Invalid ZIP archive: Central Directory bounds exceed EOCD offset.');
  }

  const entries: ParsedZipEntry[] = [];
  let cdCursor = centralDirOffset;
  for (let i = 0; i < entryCount; i++) {
    if (view.getUint32(cdCursor, true) !== 0x02014b50) {
      throw new Error(`Invalid Central Directory header signature at entry ${i}.`);
    }
    const compressionMethod = view.getUint16(cdCursor + 10, true);
    const crc32 = view.getUint32(cdCursor + 16, true);
    const compressedSize = view.getUint32(cdCursor + 20, true);
    const uncompressedSize = view.getUint32(cdCursor + 24, true);
    const nameLen = view.getUint16(cdCursor + 28, true);
    const extraLen = view.getUint16(cdCursor + 30, true);
    const commentLen = view.getUint16(cdCursor + 32, true);
    const localHeaderOffset = view.getUint32(cdCursor + 42, true);

    const filename = decoder.decode(
      archiveBytes.subarray(cdCursor + 46, cdCursor + 46 + nameLen)
    );
    cdCursor += 46 + nameLen + extraLen + commentLen;

    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid Local File Header signature for "${filename}".`);
    }
    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > centralDirOffset) {
      throw new Error(`Invalid data slice bounds for "${filename}".`);
    }

    const data = archiveBytes.slice(dataStart, dataEnd);
    const computedCrc32 = computeCrc32(data);
    entries.push({
      filename,
      compressionMethod,
      crc32,
      computedCrc32,
      crcValid: computedCrc32 === crc32,
      compressedSize,
      uncompressedSize,
      data,
      text: () => decoder.decode(data),
    });
  }

  return entries;
}
