// Adapted from ARRRmada's listing validator. See ARRRmada-LICENSE.txt.
import { Buffer } from 'node:buffer';
import { check, SubmissionError } from '../assets/js/article.mjs';

// Canvas may add an ICC profile. Strip it, check both canvas and frame sizes,
// and reject animation, extra metadata or trailing data.
export function validateWebP(data) {
  const invalid = 'Choose a valid still WebP image up to 1920 × 1920 pixels.';
  check(data.length >= 26 && data.toString('latin1', 0, 4) === 'RIFF' &&
    data.readUInt32LE(4) === data.length - 8 && data.toString('latin1', 8, 12) === 'WEBP', invalid);
  let canvas, alpha = false, profileEnd;
  for (let offset = 12; offset + 8 <= data.length;) {
    const type = data.toString('latin1', offset, offset + 4);
    const size = data.readUInt32LE(offset + 4);
    const start = offset + 8;
    offset = start + size + (size % 2);
    check(size > 0 && offset <= data.length, invalid);
    if (type === 'VP8X') {
      check(start === 20 && size === 10 && !(data[start] & ~0x30), invalid);
      canvas = [1 + data.readUIntLE(start + 4, 3), 1 + data.readUIntLE(start + 7, 3)];
      continue;
    }
    if (type === 'ICCP') {
      check(canvas && start === 38 && (data[20] & 0x20), invalid);
      profileEnd = offset;
      continue;
    }
    if (canvas && (data[20] & 0x20)) check(profileEnd, invalid);
    if (type === 'ALPH') {
      check(canvas && !alpha, invalid);
      alpha = true;
      continue;
    }

    check(offset === data.length, invalid);
    let width, height;
    if (type === 'VP8L') {
      check(!alpha && size > 5 && data[start] === 0x2f && !(data[start + 4] & 0xe0), invalid);
      const bits = data.readUInt32LE(start + 1);
      width = 1 + (bits & 0x3fff);
      height = 1 + ((bits >>> 14) & 0x3fff);
    } else {
      check(type === 'VP8 ' && size > 10 && !(data[start] & 1) &&
        data.readUIntBE(start + 3, 3) === 0x9d012a, invalid);
      width = data.readUInt16LE(start + 6) & 0x3fff;
      height = data.readUInt16LE(start + 8) & 0x3fff;
    }
    check(width && width <= 1920 && height && height <= 1920 &&
      (!canvas || (canvas[0] === width && canvas[1] === height)), invalid);
    if (profileEnd) {
      data = Buffer.concat([data.subarray(0, 30), data.subarray(profileEnd)]);
      data.writeUInt32LE(data.length - 8, 4);
      data[20] &= ~0x20;
    }
    return data;
  }
  throw new SubmissionError(invalid);
}
