'use strict';

/**
 * Dictionary guard: `npm run check:i18n`
 *
 * 1.0.0 moved page copy, report headings and the tray notifications into
 * src/shared/locales, which makes two failure modes easy to create by accident:
 * a key the code asks for that no dictionary contains (the label silently becomes
 * `undefined`/the raw key), and a key that exists in one language only (the English
 * UI inherits Turkish text and nobody notices until a screenshot is reviewed).
 *
 * So both dictionaries are compared with each other, and every literal key used in
 * src/** is looked up. `t()` returns null for an unknown key by design, so this is the
 * only place that catches it without a screenshot.
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const LOCALES = ['tr', 'en'];
const dicts = {};
for (const lang of LOCALES) {
  dicts[lang] = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'shared', 'locales', `${lang}.json`), 'utf8'));
}

const problems = [];
const base = Object.keys(dicts[LOCALES[0]]);
for (const lang of LOCALES.slice(1)) {
  const keys = Object.keys(dicts[lang]);
  const missing = base.filter((k) => !keys.includes(k));
  const extra = keys.filter((k) => !base.includes(k));
  if (missing.length) problems.push(`${lang}.json is missing: ${missing.join(', ')}`);
  if (extra.length) problems.push(`${lang}.json has extra keys: ${extra.join(', ')}`);
}

/* A placeholder that only exists in one language renders a half-finished sentence in the
   other one, and the caller has no way to notice. */
const placeholders = (doc) => Object.fromEntries(
  Object.keys(doc)
    .map((k) => [k, (doc[k].match(/\{\w+\}/g) || []).sort().join(',')])
    .filter(([, v]) => v),
);
const ph = placeholders(dicts.tr);
const phEn = placeholders(dicts.en);
const phDiff = Object.keys(ph).filter((k) => ph[k] !== phEn[k]);
if (phDiff.length) problems.push(`placeholder mismatch: ${phDiff.map((k) => `${k} (${ph[k]} | ${phEn[k]})`).join(', ')}`);

const known = new Set(base);
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(full) : [full];
});
const sources = walk(path.join(ROOT, 'src')).filter((f) => /\.(js|jsx)$/.test(f));

/* t('a.b'), tNow('a.b'), lang.t('a.b'), txt('a.b', 'fallback') — the catalog helper the main
   process uses for data rows — translate(lang, 'a.b') and the dynamic t(`a.b.${x}`) form, where
   only the literal prefix can be checked. */
const CALL = /(?:\btxt|\bt|\btNow|lang\.t|translate)\s*\(\s*(?:lang,\s*)?(?:'([a-z][A-Za-z0-9_.]*)'|`([a-z][A-Za-z0-9_.]*?)\$\{)/g;
const used = new Map();
for (const file of sources) {
  const text = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  for (let m = CALL.exec(text); m; m = CALL.exec(text)) {
    const key = m[1] || m[2];
    // selftest.js probes an intentionally absent key to prove the fallback works.
    if (key === 'definitely.not.a.key') continue;
    /* A backtick call only carries a namespace (`gb.row.${row.key}`), so the check is that at
       least one dictionary entry lives under it — a typo'd prefix still fails. */
    if (m[2]) {
      if (base.some((k) => k.startsWith(key))) continue;
      problems.push(`unknown namespace "${key}*" used in ${rel}`);
      continue;
    }
    if (!known.has(key)) {
      if (!used.has(key)) used.set(key, new Set());
      used.get(key).add(rel);
    }
  }
}
for (const [key, where] of used) problems.push(`unknown key "${key}" used in ${[...where].join(', ')}`);

/** Every namespace seen in a dynamic call, used to excuse those keys from "unused". */
const literalUsed = new Set();
const scan = new RegExp(CALL.source, 'g');
for (const file of sources) {
  const text = fs.readFileSync(file, 'utf8');
  for (let m = scan.exec(text); m; m = scan.exec(text)) {
    if (m[1]) literalUsed.add(m[1]);
    else base.filter((k) => k.startsWith(m[2])).forEach((k) => literalUsed.add(k));
  }
}

const unused = base.filter((k) => {
  const literal = new RegExp(`['"\`]${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`);
  // Keys reached through a namespace (`nav.${id}.title`) are never written out literally.
  return !literalUsed.has(k) && !sources.some((f) => literal.test(fs.readFileSync(f, 'utf8')));
});

console.log(`i18n check keys=${base.length} langs=${LOCALES.length} sources=${sources.length}${unused.length ? ` unused=${unused.length}` : ''} ${problems.length ? 'FAIL' : 'PASS'}`);
for (const problem of problems) console.error(`FAIL: ${problem}`);
if (unused.length) console.error(`note: unused keys (may be dynamic): ${unused.slice(0, 12).join(', ')}${unused.length > 12 ? ' …' : ''}`);
process.exit(problems.length ? 1 : 0);
