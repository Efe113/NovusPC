'use strict';

/**
 * Icon builder: `npm run icon`  (runs *inside* Electron — `electron scripts/make-icon.cjs`)
 *
 * Renders assets/novus-logo.svg, the same geometry the React <NovusMark/> draws,
 * into a transparent PNG plus a PNG-payload .ico. Chromium does the rasterising,
 * so no native image dependency is needed.
 */

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const ROOT = path.join(__dirname, '..');
const SVG_FILE = path.join(ROOT, 'assets', 'novus-logo.svg');
const OUT_DIR = path.join(ROOT, 'build');
const SIZES = [256, 128, 64, 48, 32, 16];

/** Rasterise the SVG at `size` and return base64 PNG. executeJavaScript awaits the promise. */
function rasterScript(svgDataUrl, size) {
  return `(async () => {
    const img = new Image();
    img.src = ${JSON.stringify(svgDataUrl)};
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = ${size};
    canvas.height = ${size};
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, ${size}, ${size});
    return canvas.toDataURL('image/png').split(',')[1];
  })()`;
}

/** Vista+ icon files may embed PNG payloads; that keeps the .ico tiny. */
function buildIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6 + count * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  let offset = header.length;
  entries.forEach((png, index) => {
    const entry = 6 + index * 16;
    const dim = png.size >= 256 ? 0 : png.size;
    header.writeUInt8(dim, entry);
    header.writeUInt8(dim, entry + 1);
    header.writeUInt8(0, entry + 2);
    header.writeUInt8(0, entry + 3);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.data.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.data.length;
  });
  return Buffer.concat([header, ...entries.map((png) => png.data)]);
}

app.whenReady().then(async () => {
  if (!fs.existsSync(SVG_FILE)) {
    console.error(`[icon] kaynak yok: ${SVG_FILE}`);
    app.exit(1);
    return;
  }
  const svg = fs.readFileSync(SVG_FILE);
  const dataUrl = `data:image/svg+xml;base64,${svg.toString('base64')}`;

  const win = new BrowserWindow({ show: false, width: 320, height: 320, webPreferences: { sandbox: true, offscreen: true } });
  await win.loadURL('data:text/html,<title>icon</title><body style="margin:0"></body>');

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const entries = [];
  for (const size of SIZES) {
    try {
      const base64 = await win.webContents.executeJavaScript(rasterScript(dataUrl, size), true);
      const data = Buffer.from(base64, 'base64');
      entries.push({ size, data });
      const name = size === 256 ? 'icon.png' : `icon-${size}.png`;
      fs.writeFileSync(path.join(OUT_DIR, name), data);
      console.log(`[icon] build/${name}  ${data.length} B`);
    } catch (err) {
      console.error(`[icon] ${size}px başarısız: ${err.message}`);
    }
  }
  win.destroy();

  if (!entries.length) {
    console.error('[icon] hiçbiri üretilemedi');
    app.exit(1);
    return;
  }
  const largest = entries.find((entry) => entry.size === 256) ?? entries[0];
  fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), largest.data);
  const ico = buildIco(entries);
  fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), ico);
  console.log(`[icon] build/icon.ico  ${ico.length} B (${entries.length} boyut)`);
  app.exit(0);
});
