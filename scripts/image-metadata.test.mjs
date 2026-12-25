import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { stripImageMetadata } from '../lib/imageMetadata.ts';

/** Logos and banners lose what a camera or an editor wrote into them, and keep every byte of the picture. */

const ascii = (text) => Buffer.from(text, 'latin1');
const SECRET = 'GPS 12.9N 79.7E, taken by Asha';

// PNG: length, type, data, CRC. The stripper copies chunks whole, so the CRC may be anything here.
const PNG_START = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const chunk = (type, data = Buffer.alloc(0)) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, ascii(type), data, Buffer.from([1, 2, 3, 4])]);
};
const png = (...chunks) => Buffer.concat([PNG_START, ...chunks]);
const IHDR = chunk('IHDR', Buffer.alloc(13, 1));
const IDAT = chunk('IDAT', ascii('pixels'));
const IEND = chunk('IEND');

// JPEG: a marker, a length that counts itself, the data.
const segment = (marker, data) => {
  const length = Buffer.alloc(2);
  length.writeUInt16BE(data.length + 2);
  return Buffer.concat([Buffer.from([0xff, marker]), length, data]);
};
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
const JFIF = segment(0xe0, Buffer.concat([ascii('JFIF\0'), Buffer.from([1, 1, 0, 0, 1, 0, 1, 0, 0])]));
const DQT = segment(0xdb, Buffer.alloc(65, 2));
const SOF = segment(0xc2, Buffer.alloc(15, 3));
const DHT = segment(0xc4, Buffer.alloc(20, 4));
// Picture data holds stuffed 0xff00 and restart markers, which end nothing.
const scan = (text) => Buffer.concat([segment(0xda, Buffer.alloc(10, 5)), ascii(text), Buffer.from([0xff, 0x00, 7, 0xff, 0xd3, 8])]);
const jpeg = (...parts) => Buffer.concat([SOI, ...parts, EOI]);

function exif(orientation, order = 'MM') {
  const big = order === 'MM';
  const u16 = (value) => { const out = Buffer.alloc(2); if (big) out.writeUInt16BE(value); else out.writeUInt16LE(value); return out; };
  const u32 = (value) => { const out = Buffer.alloc(4); if (big) out.writeUInt32BE(value); else out.writeUInt32LE(value); return out; };
  const entry = (tag, value) => Buffer.concat([u16(tag), u16(3), u32(1), u16(value), u16(0)]);
  return segment(0xe1, Buffer.concat([ascii('Exif\0\0'), ascii(order), u16(42), u32(8), u16(2), entry(0x0100, 640), entry(0x0112, orientation), u32(0), ascii(SECRET)]));
}

test('a PNG keeps its picture and loses text, EXIF, time, unknown chunks and anything after its end', () => {
  const colour = [chunk('gAMA', Buffer.alloc(4)), chunk('iCCP', ascii('profile')), chunk('pHYs', Buffer.alloc(9))];
  const alpha = chunk('tRNS', Buffer.alloc(2));
  const dirty = png(IHDR, ...colour, chunk('tEXt', ascii(SECRET)), chunk('zTXt', ascii(SECRET)), chunk('iTXt', ascii(SECRET)), chunk('eXIf', ascii(SECRET)),
    chunk('tIME', Buffer.alloc(7)), chunk('prVt', ascii(SECRET)), alpha, IDAT, IDAT, IEND, ascii(SECRET));
  assert.deepEqual(stripImageMetadata(dirty, 'image/png'), png(IHDR, ...colour, alpha, IDAT, IDAT, IEND));
});

test('a JPEG keeps its picture and loses EXIF, XMP, IPTC, comments, thumbnails and anything after its end', () => {
  const icc = segment(0xe2, ascii('ICC_PROFILE\0\x01\x01profile'));
  const adobe = segment(0xee, ascii('Adobe\0d\0\0\0\0\x01'));
  const thumbnail = segment(0xe0, Buffer.concat([ascii('JFIF\0'), Buffer.from([1, 1, 0, 0, 1, 0, 1, 1, 1]), ascii('RGB')]));
  const dirty = jpeg(thumbnail, segment(0xe0, ascii(`JFXX\0${SECRET}`)), exif(1), segment(0xe1, ascii(`http://ns.adobe.com/xap/1.0/\0${SECRET}`)), icc, segment(0xe2, ascii(`MPF\0${SECRET}`)),
    segment(0xed, ascii(`Photoshop 3.0\0${SECRET}`)), adobe, segment(0xfe, ascii(SECRET)), DQT, SOF, DHT, scan('first'), segment(0xfe, ascii(SECRET)), DHT, scan('second'));
  const clean = stripImageMetadata(Buffer.concat([dirty, ascii(SECRET)]), 'image/jpeg');
  assert.deepEqual(clean, jpeg(JFIF, icc, adobe, DQT, SOF, DHT, scan('first'), DHT, scan('second')));
});

test('a photo that a camera stored sideways stays upright, with its orientation and nothing else', () => {
  for (const order of ['MM', 'II']) {
    const clean = stripImageMetadata(jpeg(exif(6, order), DQT, SOF, scan('x')), 'image/jpeg');
    assert.ok(!clean.includes(SECRET), order);
    const kept = clean.subarray(2, 2 + 36);
    assert.equal(kept.subarray(4, 10).toString('latin1'), 'Exif\0\0');
    assert.deepEqual([kept.readUInt16BE(18), kept.readUInt16BE(20), kept.readUInt16BE(28)], [1, 0x0112, 6], 'one entry: the orientation');
    assert.deepEqual(clean.subarray(38), Buffer.concat([DQT, SOF, scan('x'), EOI]));
  }
});

test('an orientation that makes no sense is dropped, and never read from outside its segment', () => {
  const broken = segment(0xe1, Buffer.concat([ascii('Exif\0\0MM\0*'), Buffer.from([0xff, 0xff, 0xff, 0xff])]));
  for (const bad of [exif(0), exif(9), exif(700), broken, segment(0xe1, ascii('Exif\0\0'))]) {
    assert.deepEqual(stripImageMetadata(jpeg(bad, DQT, SOF, scan('x')), 'image/jpeg'), jpeg(DQT, SOF, scan('x')));
  }
});

test('a file that cannot be walked to its end is refused, so nothing is stored unchecked', () => {
  const long = chunk('IDAT', ascii('pixels'));
  long.writeUInt32BE(0x7fffffff);
  for (const [bytes, type, why] of [
    [png(IHDR, IDAT), 'image/png', 'a PNG without an end'],
    [png(IHDR, IEND), 'image/png', 'a PNG without a picture'],
    [png(IDAT, IEND), 'image/png', 'a PNG that does not start with its header'],
    [png(IHDR, long, IEND), 'image/png', 'a chunk longer than the file'],
    [png(IHDR, chunk('ABCD'), IDAT, IEND), 'image/png', 'an unknown chunk the picture depends on'],
    [Buffer.concat([PNG_START, ascii('png-body')]), 'image/png', 'not a PNG after its signature'],
    [Buffer.concat([SOI, DQT, SOF, scan('x')]), 'image/jpeg', 'a JPEG without an end'],
    [jpeg(DQT, SOF), 'image/jpeg', 'a JPEG without a picture'],
    [Buffer.concat([SOI, Buffer.from([0xff, 0xdb, 0xff, 0xff]), ascii('x')]), 'image/jpeg', 'a segment longer than the file'],
    [Buffer.concat([SOI, Buffer.from([0xff, 0xe0]), ascii('jpeg-body')]), 'image/jpeg', 'not a JPEG after its signature'],
    [Buffer.alloc(0), 'image/png', 'empty'],
    [Buffer.alloc(0), 'image/jpeg', 'empty'],
  ]) assert.equal(stripImageMetadata(bytes, type), null, why);
});

test('real pictures are accepted, and a clean one is left alone', () => {
  const folder = new URL('../public/', import.meta.url);
  const pictures = readdirSync(folder).filter((name) => /\.(png|jpg)$/.test(name));
  assert.ok(pictures.length > 10);
  for (const name of pictures) {
    const file = readFileSync(new URL(name, folder));
    const type = file[0] === 0xff ? 'image/jpeg' : 'image/png';
    const clean = stripImageMetadata(file, type);
    assert.ok(clean && clean.length <= file.length, name);
    assert.deepEqual(stripImageMetadata(clean, type), clean, name);
  }
});
