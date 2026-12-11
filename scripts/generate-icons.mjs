/**
 * 生成扩展图标（纯 Node 实现，无第三方依赖）。
 * 图形：深色圆角底 + 蓝色选择框。
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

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

function insideRoundedRect(x, y, size, radius) {
  const cx = Math.min(x, size - 1 - x);
  const cy = Math.min(y, size - 1 - y);
  if (cx >= radius || cy >= radius) return cx >= 0 && cy >= 0;
  const dx = radius - cx;
  const dy = radius - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function render(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const radius = Math.max(2, Math.round(size * 0.22));
  const padding = Math.max(2, Math.round(size * 0.2));
  const border = Math.max(1, Math.round(size * 0.08));

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = (y * size + x) * 4;
      if (!insideRoundedRect(x, y, size, radius)) continue;

      let r = 0x16;
      let g = 0x17;
      let b = 0x1d;

      const inFrame =
        x >= padding && x < size - padding && y >= padding && y < size - padding;
      if (inFrame) {
        const onBorder =
          x < padding + border ||
          x >= size - padding - border ||
          y < padding + border ||
          y >= size - padding - border;
        if (onBorder) {
          r = 0x3b;
          g = 0x82;
          b = 0xf6;
        } else {
          r = 0x0b;
          g = 0x12;
          b = 0x20;
        }
      }

      // 中心亮点
      const centerX = size / 2;
      const centerY = size / 2;
      const distance = Math.hypot(x - centerX, y - centerY);
      if (distance < size * 0.07) {
        r = 0x60;
        g = 0xa5;
        b = 0xfa;
      }

      pixels[offset] = r;
      pixels[offset + 1] = g;
      pixels[offset + 2] = b;
      pixels[offset + 3] = 0xff;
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
