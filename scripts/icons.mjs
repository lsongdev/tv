import { deflateSync } from 'node:zlib';

// A small dependency-free PNG renderer for the mask-safe TV mark.
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type);
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  name.copy(out, 4);
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([name, data])), out.length - 4);
  return out;
}
function roundedRect(x, y, w, h, r) {
  const dx = Math.max(Math.abs(x) - w / 2 + r, 0);
  const dy = Math.max(Math.abs(y) - h / 2 + r, 0);
  return dx * dx + dy * dy <= r * r;
}
function isMark(x, y) {
  const outer = roundedRect(x - 96, y - 96, 117, 93, 24.5);
  const inner = roundedRect(x - 96, y - 96, 99, 75, 15.5);
  const triangle = x >= 84 && x <= 120 && Math.abs(y - 96) <= 21 * (120 - x) / 36;
  return (outer && !inner) || triangle;
}
export function makeIcon(size) {
  const raw = Buffer.alloc(size * (1 + size * 3));
  const background = [185, 243, 111], foreground = [21, 34, 11];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let cover = 0;
      for (const dy of [.25, .75]) for (const dx of [.25, .75]) if (isMark((x + dx) * 192 / size, (y + dy) * 192 / size)) cover += .25;
      const p = y * (size * 3 + 1) + 1 + x * 3;
      for (let c = 0; c < 3; c++) raw[p+c] = Math.round(background[c] * (1 - cover) + foreground[c] * cover);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
