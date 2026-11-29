import { crc32 } from 'node:zlib';

export const mediaLimits = {
  avatar: { bytes: 512 * 1024, width: 960, height: 960 },
  banner: { bytes: 1536 * 1024, width: 1920, height: 960 }
};

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function valid(condition) {
  if (!condition) fail(422, 'O arquivo não corresponde a uma imagem PNG ou WebP estática válida.');
}

function verifyDimensions(width, height, limits) {
  if (!width || !height || width > limits.width || height > limits.height) {
    fail(422, 'Escolha uma imagem de até ' + limits.width + ' × ' + limits.height + ' pixels.');
  }
}

function cleanPng(bytes, limits) {
  valid(bytes.length >= 45 && bytes.subarray(0, 8).equals(pngSignature));
  const kept = [pngSignature];
  const headers = new Set();
  let offset = 8;
  while (offset < bytes.length) {
    valid(offset + 12 <= bytes.length);
    const length = bytes.readUInt32BE(offset);
    const end = offset + length + 12;
    valid(end <= bytes.length);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    valid(/^[A-Za-z]{4}$/.test(type) && !['acTL', 'fcTL', 'fdAT'].includes(type));
    valid(crc32(bytes.subarray(offset + 4, end - 4)) === bytes.readUInt32BE(end - 4));
    if (type === 'IHDR') {
      valid(offset === 8 && length === 13);
      verifyDimensions(bytes.readUInt32BE(offset + 8), bytes.readUInt32BE(offset + 12), limits);
    } else {
      valid(headers.has('IHDR'));
    }
    if (['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'].includes(type)) {
      if (type !== 'IDAT') valid(!headers.has(type));
      headers.add(type);
      kept.push(bytes.subarray(offset, end));
    } else {
      // A critical chunk must be understood. Discard ancillary metadata, including text and EXIF.
      valid(type[0] === type[0].toLowerCase());
    }
    if (type === 'IEND') {
      valid(length === 0 && end === bytes.length && headers.has('IDAT'));
      return Buffer.concat(kept);
    }
    offset = end;
  }
  valid(false);
}

function pictureSize(type, data) {
  if (type === 'VP8L') {
    valid(data.length > 5 && data[0] === 0x2f);
    const flags = data.readUInt32LE(1);
    valid((flags >>> 29) === 0);
    return [(flags & 0x3fff) + 1, ((flags >>> 14) & 0x3fff) + 1];
  }
  valid(data.length > 10 && !(data[0] & 1) && data[3] === 0x9d && data[4] === 1 && data[5] === 0x2a);
  return [data.readUInt16LE(6) & 0x3fff, data.readUInt16LE(8) & 0x3fff];
}

function cleanWebp(bytes, limits) {
  valid(bytes.length >= 26 && bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP' && bytes.readUInt32LE(4) === bytes.length - 8);
  const kept = [];
  let extensions;
  let picture;
  let alpha = false;
  for (let offset = 12; offset < bytes.length;) {
    valid(offset + 8 <= bytes.length);
    const type = bytes.toString('ascii', offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const next = offset + 8 + length + (length % 2);
    valid(next <= bytes.length && type !== 'ANIM' && type !== 'ANMF');
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'VP8X') {
      valid(!extensions && offset === 12 && length === 10 && !(data[0] & 0xc3));
      extensions = [data.readUIntLE(4, 3) + 1, data.readUIntLE(7, 3) + 1];
      verifyDimensions(...extensions, limits);
      const extended = Buffer.from(bytes.subarray(offset, next));
      // Keep only the alpha flag. Color profiles, metadata and animation are excluded.
      extended[8] &= 0x10;
      kept.push(extended);
    } else if (type === 'VP8 ' || type === 'VP8L') {
      valid(!picture && !(alpha && type === 'VP8L'));
      picture = pictureSize(type, data);
      verifyDimensions(...picture, limits);
      kept.push(bytes.subarray(offset, next));
    } else if (type === 'ALPH') {
      valid(!!extensions && !alpha && !picture && length > 1);
      alpha = true;
      kept.push(bytes.subarray(offset, next));
    }
    offset = next;
  }
  valid(!!picture && (!extensions || extensions.every((value, index) => value === picture[index])));
  const header = Buffer.from(bytes.subarray(0, 12));
  header.writeUInt32LE(4 + kept.reduce((size, chunk) => size + chunk.length, 0), 4);
  return Buffer.concat([header, ...kept]);
}

export function sanitizeProfileImage(input, type, kind) {
  const limits = mediaLimits[kind];
  if (type !== 'image/webp' && type !== 'image/png') fail(415, 'Envie uma imagem PNG ou WebP.');
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (bytes.length > limits.bytes) fail(413, 'A imagem excede o tamanho permitido.');
  return type === 'image/webp' ? cleanWebp(bytes, limits) : cleanPng(bytes, limits);
}
