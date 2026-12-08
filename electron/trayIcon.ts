import zlib from 'node:zlib';
import { nativeImage, NativeImage } from 'electron';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/**
 * Generates a crisp 32x32 neon cyan/magenta tray emblem in memory so the tray icon
 * never breaks in dev or packaged asar builds.
 */
export function createTrayIcon(): NativeImage {
  const size = 32;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const half = size / 2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const squircle = Math.pow(Math.abs(dx), 4) + Math.pow(Math.abs(dy), 4);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      if (squircle <= 0.94) {
        r = 12;
        g = 17;
        b = 30;
        a = 255;

        if (squircle > 0.72) {
          const t = (dx + 1) / 2;
          r = Math.round(0 * (1 - t) + 255 * t);
          g = Math.round(245 * (1 - t) + 46 * t);
          b = Math.round(255 * (1 - t) + 147 * t);
        }

        const inStem = dx > -0.38 && dx < -0.14 && dy > -0.4 && dy < 0.4;
        const inTop = dx > -0.38 && dx < 0.16 && dy > -0.4 && dy < -0.2;
        const inMid = dx > -0.38 && dx < 0.14 && dy > -0.05 && dy < 0.13;
        const inRight = dx > 0.0 && dx < 0.22 && dy > -0.32 && dy < 0.06;
        const inLeg =
          dy >= 0.06 &&
          dy < 0.4 &&
          dx > -0.1 &&
          dx < 0.32 &&
          Math.abs(dx + 0.04 - (dy - 0.06) * 0.95) < 0.14;
        const inR = inStem || inTop || inMid || inRight || inLeg;
        const inDot = Math.hypot(dx - 0.32, dy + 0.24) < 0.18;

        if (inR) {
          r = 0;
          g = 245;
          b = 255;
        }
        if (inDot) {
          r = 255;
          g = 46;
          b = 147;
        }
      }

      const idx = rowStart + 1 + x * 4;
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const idat = zlib.deflateSync(raw);
  const png = Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
  return nativeImage.createFromBuffer(png);
}
