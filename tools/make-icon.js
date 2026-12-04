// make-icon.js – rysuje ikonę KtosBoard (fioletowy kwadrat z „przyciskiem”) i zapisuje jako PNG.
// Uruchom raz:  node tools/make-icon.js   (pliki trafią do assets/)
// Nie potrzebuje żadnych bibliotek – PNG składamy ręcznie z pikseli.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// Kolor piksela (x, y) w ikonie o rozmiarze size – zwraca [r, g, b, a]
function pixel(x, y, size) {
  const u = x / size, v = y / size;          // współrzędne 0..1
  // Zaokrąglony kwadrat (tło)
  const r = 0.2, m = 0.04;
  const dx = Math.max(m + r - u, 0, u - (1 - m - r));
  const dy = Math.max(m + r - v, 0, v - (1 - m - r));
  if (u < m || u > 1 - m || v < m || v > 1 - m || dx * dx + dy * dy > r * r) return [0, 0, 0, 0];
  // Okrągły „przycisk” soundboardu
  const d = Math.hypot(u - 0.5, v - 0.52);
  if (d < 0.17) return [124, 92, 255, 255];   // środek przycisku (fiolet)
  if (d < 0.30) return [255, 255, 255, 255];  // biały pierścień
  return [124, 92, 255, 255];                  // tło (fiolet)
}

// Wygładzanie krawędzi: każdy piksel liczymy jako średnią z 4×4 próbek
function render(size) {
  const data = Buffer.alloc(size * size * 4);
  const s = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0, 0];
      for (let sy = 0; sy < s; sy++) {
        for (let sx = 0; sx < s; sx++) {
          const p = pixel(x + (sx + 0.5) / s, y + (sy + 0.5) / s, size);
          acc[0] += p[0] * p[3]; acc[1] += p[1] * p[3]; acc[2] += p[2] * p[3]; acc[3] += p[3];
        }
      }
      const i = (y * size + x) * 4;
      const a = acc[3] / (s * s);
      data[i] = acc[3] ? acc[0] / acc[3] : 0;
      data[i + 1] = acc[3] ? acc[1] / acc[3] : 0;
      data[i + 2] = acc[3] ? acc[2] / acc[3] : 0;
      data[i + 3] = a;
    }
  }
  return data;
}

// Zapis pikseli RGBA jako plik PNG
function toPng(rgba, size) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, body) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
    const tb = Buffer.concat([Buffer.from(type), body]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(tb));
    return Buffer.concat([len, tb, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;   // 8 bitów, RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))
  ]);
}

// Plik .ico (ikona pliku .exe) to kilka obrazków PNG w różnych rozmiarach + mały spis treści
function toIco(sizes) {
  const images = sizes.map((size) => toPng(render(size), size));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);             // zarezerwowane
  header.writeUInt16LE(1, 2);             // typ: ikona
  header.writeUInt16LE(images.length, 4); // liczba obrazków
  const entries = [];
  let offset = 6 + 16 * images.length;
  images.forEach((png, i) => {
    const e = Buffer.alloc(16);
    e[0] = sizes[i] >= 256 ? 0 : sizes[i];  // 0 oznacza 256
    e[1] = sizes[i] >= 256 ? 0 : sizes[i];
    e.writeUInt16LE(1, 4);                  // płaszczyzny
    e.writeUInt16LE(32, 6);                 // bity na piksel
    e.writeUInt32LE(png.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += png.length;
    entries.push(e);
  });
  return Buffer.concat([header, ...entries, ...images]);
}

const outDir = path.join(__dirname, '..', 'assets');
fs.mkdirSync(outDir, { recursive: true });
for (const [name, size] of [['icon.png', 256], ['tray.png', 32]]) {
  fs.writeFileSync(path.join(outDir, name), toPng(render(size), size));
  console.log('Zapisano', name);
}
fs.writeFileSync(path.join(outDir, 'icon.ico'), toIco([256, 48, 32, 16]));
console.log('Zapisano icon.ico');
