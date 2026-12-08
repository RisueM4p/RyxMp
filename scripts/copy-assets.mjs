import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = process.cwd();

// 1. Copy WinRT PowerShell SMTC bridge next to compiled Electron main files
const srcPs1 = path.join(root, 'electron', 'smtc-bridge.ps1');
const destDir = path.join(root, 'dist-electron');
fs.mkdirSync(destDir, { recursive: true });
fs.copyFileSync(srcPs1, path.join(destDir, 'smtc-bridge.ps1'));

// 2. Generate build/icon.png (256x256 neon RyxMp emblem) for electron-builder
const buildDir = path.join(root, 'build');
fs.mkdirSync(buildDir, { recursive: true });
const iconPath = path.join(buildDir, 'icon.png');
fs.writeFileSync(iconPath, generateNeonIconPng(256));

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function generateNeonIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const dx = (x - cx) / (size / 2);
      const dy = (y - cy) / (size / 2);
      const dist = Math.hypot(dx, dy);

      // Rounded squircle mask
      const squircle = Math.pow(Math.abs(dx), 4.5) + Math.pow(Math.abs(dy), 4.5);
      let r = 0, g = 0, b = 0, a = 0;

      if (squircle <= 0.96) {
        // Deep midnight glass background
        r = 11;
        g = 15;
        b = 26;
        a = 255;

        // Subtle cyan/magenta diagonal ambient glow
        const grad = (dx + dy + 2) / 4;
        r += Math.round(grad * 32);
        g += Math.round((1 - grad) * 28);
        b += Math.round(48);

        // Glowing outer ring
        if (squircle > 0.78) {
          const t = (dx + 1) / 2;
          r = Math.round(0 * (1 - t) + 255 * t);
          g = Math.round(245 * (1 - t) + 46 * t);
          b = Math.round(255 * (1 - t) + 147 * t);
        }

        // Stylized bold "R" + neon cursor spark in center for RyxMp
        const inStem = dx > -0.36 && dx < -0.16 && dy > -0.38 && dy < 0.38;
        const inTopBar = dx > -0.36 && dx < 0.16 && dy > -0.38 && dy < -0.20;
        const inMidBar = dx > -0.36 && dx < 0.14 && dy > -0.04 && dy < 0.12;
        const inLoopRight = dx > 0.02 && dx < 0.22 && dy > -0.32 && dy < 0.06;
        const diagDist = Math.abs((dx + 0.04) - (dy - 0.06) * 0.95);
        const inLeg = dy >= 0.06 && dy < 0.38 && dx > -0.12 && dx < 0.30 && diagDist < 0.12;
        const inR = inStem || inTopBar || inMidBar || inLoopRight || inLeg;

        const inCursorDot = Math.hypot(dx - 0.32, dy + 0.24) < 0.13;
        const inCursorHalo = Math.hypot(dx - 0.32, dy + 0.24) < 0.23;

        if (inCursorHalo && !inCursorDot) {
          r = Math.min(255, r + 90);
          g = Math.min(255, g + 20);
          b = Math.min(255, b + 80);
        }
        if (inR) {
          r = 0;
          g = 245;
          b = 255;
        }
        if (inCursorDot) {
          r = 255;
          g = 46;
          b = 147;
        }
        if (Math.hypot(dx - 0.32, dy + 0.24) < 0.06) {
          r = 255;
          g = 255;
          b = 255;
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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}
