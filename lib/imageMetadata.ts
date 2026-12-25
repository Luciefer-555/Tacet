import type { CompanyImageType } from '@/lib/companyImages';

/**
 * Take out of a PNG or JPEG what is not the picture: EXIF (which can hold the
 * place a photo was taken), XMP, IPTC, comments, text, embedded thumbnails and
 * anything after the end of the file. The picture data is copied as it is, so
 * nothing is compressed again. What stays is listed below; anything not listed
 * goes. Null when the file cannot be walked to its end.
 */
export function stripImageMetadata(bytes: Buffer, type: CompanyImageType): Buffer | null {
  return type === 'image/png' ? stripPng(bytes) : stripJpeg(bytes);
}

const PNG_SIGNATURE_LENGTH = 8;
/** The picture, its transparency, its colours, its pixel shape, and animation frames. */
const PNG_KEPT = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'sBIT', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT',
]);

function stripPng(bytes: Buffer): Buffer | null {
  const kept = [bytes.subarray(0, PNG_SIGNATURE_LENGTH)];
  let at = PNG_SIGNATURE_LENGTH;
  let hasPicture = false;
  // A chunk is a length, a type, the data and a checksum.
  while (at + 12 <= bytes.length) {
    const end = at + 12 + bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (end > bytes.length || (type === 'IHDR') !== (at === PNG_SIGNATURE_LENGTH)) return null;
    if (PNG_KEPT.has(type)) kept.push(bytes.subarray(at, end));
    // A capital first letter marks a chunk the picture cannot be read without.
    else if (/^[A-Z]/.test(type)) return null;
    if (type === 'IDAT') hasPicture = true;
    if (type === 'IEND') return hasPicture ? Buffer.concat(kept) : null;
    at = end;
  }
  return null;
}

const SOS = 0xda;
const EOI = 0xd9;

function stripJpeg(bytes: Buffer): Buffer | null {
  const kept = [bytes.subarray(0, 2)];
  let at = 2;
  let hasPicture = false;
  while (at + 2 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    // A marker may be preceded by any number of 0xff bytes.
    if (marker === 0xff) { at += 1; continue; }
    if (marker === EOI) return hasPicture ? Buffer.concat([...kept, bytes.subarray(at, at + 2)]) : null;
    if (at + 4 > bytes.length) return null;
    const length = bytes.readUInt16BE(at + 2);
    let end = at + 2 + length;
    if (length < 2 || end > bytes.length) return null;
    if (marker === SOS) {
      hasPicture = true;
      end = endOfScan(bytes, end);
    }
    const segment = keptSegment(marker, bytes.subarray(at, end));
    if (segment) kept.push(segment);
    at = end;
  }
  return null;
}

/** Picture data runs to the next marker. 0xff00 is a data byte, and 0xffd0 to 0xffd7 restart the decoder within it. */
function endOfScan(bytes: Buffer, from: number): number {
  let at = from;
  while (at + 1 < bytes.length) {
    const next = bytes[at + 1];
    if (bytes[at] === 0xff && next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) return at;
    at += 1;
  }
  return bytes.length;
}

/** The segment as it should be stored, or null to leave it out. `segment` starts at its marker. */
function keptSegment(marker: number, segment: Buffer): Buffer | null {
  const startsWith = (name: string) => segment.subarray(4, 4 + name.length).toString('latin1') === name;
  if (marker === 0xe0) return startsWith('JFIF\0') && segment.length >= 18 ? withoutThumbnail(segment) : null;
  if (marker === 0xe1) return startsWith('Exif\0\0') ? orientationOnly(segment.subarray(10)) : null;
  if (marker === 0xe2) return startsWith('ICC_PROFILE\0') ? segment : null;
  // Adobe's marker says how the colours are stored.
  if (marker === 0xee) return startsWith('Adobe') ? segment : null;
  const isApplicationData = marker >= 0xe0 && marker <= 0xef;
  const isComment = marker === 0xfe;
  // 0xf0 to 0xfd are reserved: no picture uses them.
  return isApplicationData || isComment || (marker >= 0xf0 && marker <= 0xfd) ? null : segment;
}

/** The JFIF header without its thumbnail: 16 bytes after the marker, thumbnail size 0 by 0. */
function withoutThumbnail(segment: Buffer): Buffer {
  const header = Buffer.from(segment.subarray(0, 18));
  header.writeUInt16BE(16, 2);
  header.writeUInt16BE(0, 16);
  return header;
}

/**
 * A camera stores a photo sideways and says so in EXIF. Without that one tag
 * the picture would turn, so it is written back alone. `tiff` is the EXIF data
 * after its name. Null for an upright picture or a tag that makes no sense.
 */
function orientationOnly(tiff: Buffer): Buffer | null {
  if (tiff.length < 8) return null;
  const littleEndian = tiff.toString('latin1', 0, 2) === 'II';
  const u16 = (at: number) => (littleEndian ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const directory = littleEndian ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (directory + 2 > tiff.length) return null;
  const entries = u16(directory);
  for (let index = 0; index < entries; index += 1) {
    const entry = directory + 2 + index * 12;
    if (entry + 12 > tiff.length) return null;
    if (u16(entry) !== 0x0112) continue;
    const orientation = u16(entry + 8);
    return orientation >= 2 && orientation <= 8 ? exifOrientation(orientation) : null;
  }
  return null;
}

/** An EXIF segment that holds one entry: tag 0x0112, one 16-bit number. */
function exifOrientation(orientation: number): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xe1, 0, 34]),
    Buffer.from('Exif\0\0MM\0*\0\0\0\x08', 'latin1'),
    Buffer.from([0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]),
  ]);
}
