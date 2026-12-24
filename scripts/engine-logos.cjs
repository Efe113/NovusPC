'use strict';

/**
 * Builds `assets/engines/<engine-id>.svg` — one real brand mark per built-in search engine.
 *
 *   npm run logos:engines
 *
 * The vectors come from the `simple-icons` package that is already a dependency: it ships the
 * official logo geometry of each brand (CC0) together with the brand's own colour, and the files
 * are on disk, so nothing is downloaded here. Every mark is written as a complete favicon-style
 * tile (brand plate + white mark) so the same file also opens correctly in a browser.
 *
 * A handful of engines have no offline vector at all (Bing, Yandex, Marginalia, crates.io, Phind).
 * Those get a plate with the brand's own letter, and the file says so in its header: replacing the
 * file with the real logo the brand publishes is enough to change what the app shows, because the
 * renderer loads these files instead of a hand written glyph table.
 */

const fs = require('node:fs');
const path = require('node:path');
const { ALL_ENGINES } = require('../src/main/engines');

const ROOT = path.join(__dirname, '..');
const ICON_DIR = path.join(ROOT, 'node_modules', 'simple-icons', 'icons');
const DATA_FILE = path.join(ROOT, 'node_modules', 'simple-icons', 'data', 'simple-icons.json');
const OUT_DIR = path.join(ROOT, 'assets', 'engines');

/** engine id -> simple-icons slug. `null` means: no official vector ships in the pack. */
const SLUGS = {
  google: 'google',
  bing: null,
  duckduckgo: 'duckduckgo',
  startpage: 'startpage',
  brave: 'brave',
  ecosia: 'ecosia',
  mojeek: 'mojeek',
  qwant: 'qwant',
  wikipedia: 'wikipedia',
  'wikipedia-en': 'wikipedia',
  youtube: 'youtube',
  twitch: 'twitch',
  github: 'github',
  stackoverflow: 'stackoverflow',
  mdn: 'mdnwebdocs',
  npm: 'npm',
  'google-tr': 'google',
  maps: 'googlemaps',
  reddit: 'reddit',
  perplexity: 'perplexity',
  yandex: null,
  kagi: 'kagi',
  marginalia: null,
  scholar: 'googlescholar',
  arxiv: 'arxiv',
  pubmed: 'pubmed',
  hackernews: null,
  pypi: 'pypi',
  crates: null,
  phind: null,
};

/** The plate colour to use when the brand has no entry in the pack. */
const FALLBACK_HEX = {
  bing: '#008373',
  yandex: '#FC3F1D',
  marginalia: '#1F6FEB',
  crates: '#B7410E',
  phind: '#5C5CFF',
};

/**
 * Hacker News is the one mark outside the pack that is drawn from its published geometry: the
 * official favicon is an orange plate with a white "Y", and a "Y" is two arms and a stem.
 */
const AUTHORED = {
  hackernews: {
    fg: '#ffffff',
    d: 'M11.05 11.7 5.6 5.5h3.1l3.3 4 3.3-4h3.1l-5.45 6.2V18.5h-2.9Z',
    note: 'Marka faviconının geometrisi (Y sapı + iki kolu).',
  },
};

const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const singlePath = (svg) => /<path[^>]*\sd="([^"]+)"/.exec(String(svg ?? ''))?.[1] ?? '';
const hex = (value) => /^#[0-9a-f]{6}$/i.test(String(value ?? '')) ? String(value) : null;

/** White mark on a dark plate, near-black mark on a light one: the tile has to stay readable. */
function inkFor(color) {
  const n = parseInt(String(color).slice(1), 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.72 ? '#141414' : '#ffffff';
}

function brandData() {
  const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.icons ?? [];
  const map = new Map();
  for (const row of list) if (row?.slug) map.set(row.slug, row);
  return map;
}

/** Complete 24x24 tile: plate + mark, with the mark inset the same way the app draws it. */
function tile({ title, plate, body, note }) {
  return [
    /* width/height are deliberate: an SVG with only a viewBox has no intrinsic size, and an <img> of it
       reports naturalWidth 0 — the app measures the decoded tile, so the file has to declare it. */
    '<svg role="img" width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">',
    `  <title>${esc(title)}</title>`,
    `  <!-- Novus · scripts/engine-logos.cjs ile üretildi (npm run logos:engines). Bu dosyayı markanın resmî SVG/PNG ikonu ile değiştirirseniz 24x24 ölçünüzü koruyun; arayüz bu dosyayı kullanır. -->`,
    note ? `  <!-- ${esc(note)} -->` : null,
    `  <rect width="24" height="24" rx="6.7" fill="${plate}" />`,
    `  <g transform="translate(12 12) scale(0.74) translate(-12 -12)">`,
    body.map((line) => `    ${line}`),
    '  </g>',
    '</svg>',
    '',
  ].filter((line) => line !== null).join('\n');
}

function main() {
  const brands = brandData();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const rows = [];
  let official = 0;
  let authored = 0;
  let plated = 0;

  for (const engine of ALL_ENGINES) {
    const slug = Object.prototype.hasOwnProperty.call(SLUGS, engine.id) ? SLUGS[engine.id] : null;
    const brand = slug ? brands.get(slug) : null;
    const iconFile = slug ? path.join(ICON_DIR, `${slug}.svg`) : null;
    const d = brand && iconFile && fs.existsSync(iconFile) ? singlePath(fs.readFileSync(iconFile, 'utf8')) : '';
    const plate = hex(brand?.hex) ?? hex(FALLBACK_HEX[engine.id]) ?? hex(engine.color) ?? '#5b6472';
    let body;
    let note;
    if (d) {
      official += 1;
      note = `Resmî marka vektörü: simple-icons/${slug} (CC0). Renk: ${brand.title}.`;
      body = [`<path d="${d}" fill="${inkFor(plate)}" />`];
    } else if (AUTHORED[engine.id]) {
      authored += 1;
      const mark = AUTHORED[engine.id];
      note = mark.note;
      body = [`<path d="${mark.d}" fill="${mark.fg}" />`];
    } else {
      plated += 1;
      const letter = /^[A-Za-z]/.test(engine.name) ? engine.name.charAt(0).toUpperCase() : '?';
      note = engine.adult === true
        ? 'Resmî vektör pakette yok (+18): harf plakası. Plak rengi markanın kendi <meta> beyanı, yoksa Novus +18 plakası. Gerçek logoyu bu dosyanın yerine koyun.'
        : 'Resmî vektör pakette yok: marka rengi + harf plakası. Gerçek logoyu bu dosyanın yerine koyun.';
      body = [
        `<text x="12" y="12" fill="${inkFor(plate)}" font-family="Segoe UI, Arial, sans-serif" font-size="13" font-weight="700" text-anchor="middle" dominant-baseline="central">${esc(letter)}</text>`,
      ];
    }
    const file = `${engine.id}.svg`;
    fs.writeFileSync(path.join(OUT_DIR, file), tile({ title: engine.name, plate, body, note }), 'utf8');
    rows.push({ id: engine.id, slug: slug ?? null, plate, official: Boolean(d) });
  }

  const extra = fs.existsSync(OUT_DIR)
    ? fs.readdirSync(OUT_DIR).filter((name) => name.endsWith('.svg') && !ALL_ENGINES.some((engine) => `${engine.id}.svg` === name))
    : [];
  console.log(`assets/engines: ${rows.length} engine tile(s) — ${official} official vector, ${authored} authored, ${plated} brand-colour plate`);
  if (extra.length) console.log('note: hand placed file(s) kept: ' + extra.join(', '));
  const missing = rows.filter((row) => !row.official).map((row) => row.id);
  if (missing.length) console.log('no offline vector for: ' + missing.join(', '));
}

main();
