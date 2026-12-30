// Zeichnet die App-Icons (Umschläge auf dunklem Grund) ohne Zusatzprogramme.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const GROUND = [13, 16, 22];
const LIGHT = [242, 244, 248];
const MID = [143, 162, 255];
const GOLD = [240, 179, 90];
// x, y, Breite, Höhe (Anteile), Farbe
const BARS = [
  [0.22, 0.27, 0.56, 0.12, LIGHT],
  [0.22, 0.44, 0.35, 0.12, MID], [0.60, 0.44, 0.18, 0.12, GOLD],
  [0.22, 0.61, 0.20, 0.12, LIGHT],
];

const inside = (x, y, [bx, by, w, h]) => {
  const r = 0.035;
  const dx = Math.max(bx + r - x, 0, x - (bx + w - r));
  const dy = Math.max(by + r - y, 0, y - (by + h - r));
  return dx * dx + dy * dy <= r * r;
};
const colorAt = (x, y) => (BARS.find((bar) => inside(x, y, bar)) || [0, 0, 0, 0, GROUND])[4];

const table = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = crc32 || ((buffer) => (buffer.reduce((c, b) => table[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0);

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body) >>> 0, body.length + 4);
  return out;
}

for (const size of [180, 192, 512]) {
  const rows = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const sum = [0, 0, 0];
    for (let s = 0; s < 16; s += 1) {
      const color = colorAt((x + ((s % 4) + 0.5) / 4) / size, (y + ((s >> 2) + 0.5) / 4) / size);
      for (let i = 0; i < 3; i += 1) sum[i] += color[i] / 16;
    }
    for (let i = 0; i < 3; i += 1) rows[y * (size * 3 + 1) + 1 + x * 3 + i] = Math.round(sum[i]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  writeFileSync(fileURLToPath(new URL(`../haushaltsbuch/icon-${size}.png`, import.meta.url)), png);
}
