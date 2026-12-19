import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ICONS_DIR = path.resolve(import.meta.dirname, '..', 'icons');
const SIZES = [16, 32, 48, 128];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function mix(a, b, t) {
  return Math.round(a + (b - a) * t);
}

/**
 * Renders a crisp Shadow Blocker shield icon at the requested pixel size.
 */
function renderShieldRgba(size) {
  const rgba = Buffer.alloc(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const nx = (x + 0.5) / size; // 0..1
      const ny = (y + 0.5) / size; // 0..1

      // Rounded dark badge background
      const dx = Math.max(0, Math.abs(nx - 0.5) - 0.30);
      const dy = Math.max(0, Math.abs(ny - 0.5) - 0.30);
      const badgeDist = Math.hypot(dx, dy) - 0.16;

      // Shield silhouette inside the badge
      const sx = Math.abs(nx - 0.5);
      const shieldTop = 0.17;
      const shieldBottom = 0.85;
      let inShield = false;
      let inInnerGlow = false;

      if (ny >= shieldTop && ny <= shieldBottom) {
        const t = (ny - shieldTop) / (shieldBottom - shieldTop);
        const halfWidth = t < 0.48
          ? 0.27
          : 0.27 * Math.max(0, 1 - Math.pow((t - 0.48) / 0.52, 1.35));
        inShield = sx <= halfWidth;
        inInnerGlow = sx <= halfWidth * 0.68 && ny >= 0.24 && ny <= 0.76;
      }

      // Diagonal slash inside shield representing "blocked"
      const slashDist = Math.abs((nx - 0.5) * 0.76 + (ny - 0.52) * 0.65);
      const inSlash = inShield && nx > 0.31 && nx < 0.69 && ny > 0.30 && ny < 0.72 && slashDist < 0.055;

      const idx = (y * size + x) * 4;
      if (badgeDist > 0.02) {
        rgba[idx + 3] = 0;
        continue;
      }

      const edgeAlpha = badgeDist > -0.02 ? Math.max(0, Math.min(255, Math.round((0.02 - badgeDist) / 0.04 * 255))) : 255;

      // Dark slate backdrop with indigo-cyan gradient shield
      let r = mix(15, 28, ny);
      let g = mix(23, 36, ny);
      let b = mix(42, 64, ny);

      if (inShield) {
        r = mix(99, 56, ny);
        g = mix(102, 189, ny);
        b = mix(241, 248, ny);
      }
      if (inInnerGlow) {
        r = mix(17, 30, ny);
        g = mix(24, 41, ny);
        b = mix(39, 59, ny);
      }
      if (inSlash) {
        r = 248;
        g = 113;
        b = 113;
      }

      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = edgeAlpha;
    }
  }

  return rgba;
}

fs.mkdirSync(ICONS_DIR, { recursive: true });
for (const size of SIZES) {
  const png = encodeRgbaPng(size, size, renderShieldRgba(size));
  const outPath = path.join(ICONS_DIR, `icon${size}.png`);
  fs.writeFileSync(outPath, png);
  console.log(`Generated ${outPath}`);
}
