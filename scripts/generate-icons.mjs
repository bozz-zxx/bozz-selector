/**
 * 生成扩展图标（纯 Node 实现，无第三方依赖）。
 * 图形：X 风格极简斜体双线镂空字母 Z（白底黑 Z + 细灰圆角边框），使用 8×8 超采样抗锯齿。
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKEW_TAN = Math.tan((12 * Math.PI) / 180);

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let index = 0; index < buffer.length; index += 1) {
    crc ^= buffer[index];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

function encodePng(size, pixels) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 0; // filter: none
    pixels.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 在 [0, 24] 归一化坐标系中判断点是否位于内缩 inset 后的圆角矩形内 */
function insideRoundedSquare(u, v, radius, inset = 0) {
  const min = inset;
  const max = 24 - inset;
  if (u < min || u > max || v < min || v > max) return false;
  const r = Math.max(0, radius - inset);
  const cx = Math.min(u - min, max - u);
  const cy = Math.min(v - min, max - v);
  if (cx >= r || cy >= r) return true;
  const dx = r - cx;
  const dy = r - cy;
  return dx * dx + dy * dy <= r * r;
}

/**
 * X 风格双线镂空斜体字母 Z（坐标空间 0..24）：
 * - 先绕中心 (12, 12) 做 -12° 水平斜切逆变换，再按方案 01 双线几何求交
 */
function insideItalicZGlyph(u, v) {
  // 逆变换：u_orig = u + tan(12°) * (v - 12)
  const uOrig = u + SKEW_TAN * (v - 12);

  const topY = 4.6;
  const bottomY = 19.4;
  const barThickness = 1.65;
  const leftX = 4.8;
  const rightX = 19.2;

  if (v < topY || v > bottomY || uOrig < leftX || uOrig > rightX) return false;

  const ribbonWidth = 5.6;
  const wallWidth = 1.45;
  const t = (v - topY) / (bottomY - topY);
  const xLeft = rightX - ribbonWidth - (rightX - ribbonWidth - leftX) * t;
  const xRight = xLeft + ribbonWidth;

  if (v <= topY + barThickness) {
    return uOrig >= leftX && uOrig <= xRight;
  }

  if (v >= bottomY - barThickness) {
    return uOrig >= xLeft && uOrig <= rightX;
  }

  if (uOrig >= xLeft && uOrig <= xRight) {
    const inHollow = uOrig > xLeft + wallWidth && uOrig < xRight - wallWidth;
    return !inHollow;
  }

  return false;
}

function render(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const samples = 8;
  const totalSamples = samples * samples;
  const radius = 5.2;
  const borderWidth = 0.85;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let hitCount = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;

      for (let sy = 0; sy < samples; sy += 1) {
        const v = ((y + (sy + 0.5) / samples) / size) * 24;
        for (let sx = 0; sx < samples; sx += 1) {
          const u = ((x + (sx + 0.5) / samples) / size) * 24;
          if (!insideRoundedSquare(u, v, radius, 0)) continue;
          hitCount += 1;

          if (insideItalicZGlyph(u, v)) {
            // 纯黑 Z (#000000)
            continue;
          }
          if (!insideRoundedSquare(u, v, radius, borderWidth)) {
            // 外圈浅灰细边 (#cfd9de)
            sumR += 0xcf;
            sumG += 0xd9;
            sumB += 0xde;
          } else {
            // 纯白底 (#ffffff)
            sumR += 0xff;
            sumG += 0xff;
            sumB += 0xff;
          }
        }
      }

      const offset = (y * size + x) * 4;
      if (hitCount === 0) continue;

      pixels[offset] = Math.round(sumR / hitCount);
      pixels[offset + 1] = Math.round(sumG / hitCount);
      pixels[offset + 2] = Math.round(sumB / hitCount);
      pixels[offset + 3] = Math.round((hitCount / totalSamples) * 255);
    }
  }

  return encodePng(size, pixels);
}

const iconDir = join(root, 'public', 'icon');
mkdirSync(iconDir, { recursive: true });

for (const size of [16, 32, 48, 96, 128]) {
  const file = join(iconDir, `${size}.png`);
  writeFileSync(file, render(size));
  console.log(`generated ${file}`);
}
