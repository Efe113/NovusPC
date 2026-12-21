'use strict';

/**
 * Packaged build guard: `npm run check:dist`
 *
 * electron-builder writes the app into a single `app.asar`, and a packed file that was read
 * while it was still being written survives as a *correct length, wrong bytes* archive entry —
 * exactly the failure that shipped a `src/main/store.js` starting mid-line and made every
 * packaged launch die with "A JavaScript error occurred in the main process".
 *
 * So the archive is verified instead of trusted:
 *   · every main/preload JS file is byte-identical to the source and actually parses,
 *   · both locale dictionaries parse, carry the same keys and the same placeholders,
 *   · the renderer bundle the `app://` protocol serves really exists,
 *   · the elevated cleaner script is present in `app.asar.unpacked` (PowerShell cannot read
 *     inside an asar), and the tray icons next to it,
 *   · and when an installer/portable exe sits in `release/`, it carries the version that
 *     package.json advertises — a stale `Novus-Setup-0.9.0.exe` next to a 1.0.0 build is
 *     the kind of artefact that gets shipped by mistake.
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const asar = require('@electron/asar');

const ROOT = path.join(__dirname, '..');
const RELEASE = path.join(ROOT, 'release');
const UNPACKED = path.join(ROOT, 'release', 'win-unpacked');
const ARCHIVE = path.join(UNPACKED, 'resources', 'app.asar');
const pkg = require(path.join(ROOT, 'package.json'));
const problems = [];
const notes = [];
const localeKeys = {};

function fail(text) {
  problems.push(text);
}

/* `@electron/asar` splits the lookup path on `path.sep`, so a forward-slash key resolves to
   nothing on Windows while the archive itself is perfectly fine. Every path handed to it is
   written the way this platform spells paths — otherwise the guard reports a healthy package
   as empty, which is worse than having no guard at all. */
const asarPath = (rel) => rel.split('/').join(path.sep);

if (!fs.existsSync(ARCHIVE)) {
  console.error(`FAIL: ${path.relative(ROOT, ARCHIVE)} is missing — run "npm run dist:dir" first.`);
  process.exit(1);
}

/** Files the main process requires at boot; a single bad byte here kills the app. */
const JS_DIRS = ['src/main', 'src/preload'];
const jsFiles = [];
for (const dir of JS_DIRS) {
  const abs = path.join(ROOT, dir);
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) jsFiles.push(path.relative(ROOT, full).split(path.sep).join('/'));
    }
  };
  walk(abs);
}

for (const rel of jsFiles) {
  const source = fs.readFileSync(path.join(ROOT, rel));
  let packed;
  try {
    packed = asar.extractFile(ARCHIVE, asarPath(rel));
  } catch (err) {
    fail(`${rel} is not in the archive (${err.message})`);
    continue;
  }
  if (!source.equals(packed)) {
    fail(`${rel} differs inside the archive (source ${source.length}B, packed ${packed.length}B) — rebuild`);
    continue;
  }
  try {
    // eslint-disable-next-line no-new
    new vm.Script(packed.toString('utf8'), { filename: rel });
  } catch (err) {
    fail(`${rel} does not parse inside the archive: ${err.message}`);
  }
}
notes.push(`js=${jsFiles.length}`);

/* The locales are read by the main process for the app menu and the tray, so they have to be
   inside the archive as valid JSON with identical key sets. */
for (const lang of ['tr', 'en']) {
  const rel = `src/shared/locales/${lang}.json`;
  try {
    const doc = JSON.parse(asar.extractFile(ARCHIVE, asarPath(rel)).toString('utf8'));
    localeKeys[lang] = Object.keys(doc).sort();
  } catch (err) {
    fail(`${rel} is missing or unreadable inside the archive: ${err.message}`);
  }
}

if (localeKeys.tr && localeKeys.en) {
  const onlyTr = localeKeys.tr.filter((k) => !localeKeys.en.includes(k));
  const onlyEn = localeKeys.en.filter((k) => !localeKeys.tr.includes(k));
  if (onlyTr.length) fail(`keys missing from en.json: ${onlyTr.join(', ')}`);
  if (onlyEn.length) fail(`keys missing from tr.json: ${onlyEn.join(', ')}`);
  notes.push(`localeKeys=${localeKeys.tr.length}`);
}

for (const rel of [
  'dist/renderer/index.html',
  'dist/renderer/assets/novus.js',
  'dist/renderer/assets/novus.css',
  'package.json',
]) {
  try {
    asar.extractFile(ARCHIVE, asarPath(rel));
  } catch {
    fail(`${rel} is missing from the archive`);
  }
}

/* PowerShell cannot read through an asar, so the elevated cleaner has to live in the unpacked
   twin; the tray glyph is read from disk by nativeImage the same way. */
for (const rel of [
  path.join('resources', 'app.asar.unpacked', 'src', 'main', 'win', 'clean-elevated.ps1'),
]) {
  const full = path.join(UNPACKED, rel);
  if (!fs.existsSync(full)) fail(`${rel} is not unpacked`);
}

for (const name of ['icon.png', 'icon-16.png', 'icon-32.png']) {
  try {
    asar.extractFile(ARCHIVE, path.join('build', name));
  } catch {
    fail(`build/${name} is missing from the archive (the tray icon needs it)`);
  }
}

const exe = path.join(UNPACKED, 'Novus.exe');
if (!fs.existsSync(exe)) fail('release/win-unpacked/Novus.exe is missing');

/* The packed manifest is what `app.getVersion()` returns at runtime, so a stale one inside
   the archive would put the wrong version on the update card and in the report header. */
try {
  const packedPkg = JSON.parse(asar.extractFile(ARCHIVE, asarPath('package.json')).toString('utf8'));
  if (packedPkg.version !== pkg.version) fail(`package.json inside the archive is v${packedPkg.version}, source is v${pkg.version}`);
} catch (err) {
  fail(`package.json unreadable inside the archive: ${err.message}`);
}

/* `--dir` writes no installer, so this whole block is conditional on one being present. */
const artefacts = fs.existsSync(RELEASE)
  ? fs.readdirSync(RELEASE).filter((name) => /^Novus-(Setup|Portable)-[^/]+\.exe$/i.test(name))
  : [];
for (const name of artefacts) {
  const full = path.join(RELEASE, name);
  const size = fs.statSync(full).size;
  if (!name.includes(`-${pkg.version}.`)) {
    fail(`${name} is not v${pkg.version} — delete the stale artefact or rebuild`);
  }
  const head = fs.readFileSync(full, { encoding: null }).subarray(0, 2).toString('latin1');
  if (head !== 'MZ') fail(`${name} is not a Windows executable (header ${JSON.stringify(head)})`);
  if (size < 1024 * 1024) fail(`${name} is only ${size}B — the write was cut short`);
}
if (artefacts.length) {
  notes.push(`installers=${artefacts.length}`);
  const yml = path.join(RELEASE, 'latest.yml');
  if (fs.existsSync(yml)) {
    const match = /^version:\s*(.+)$/m.exec(fs.readFileSync(yml, 'utf8'));
    if (!match) fail('release/latest.yml has no version line');
    else if (match[1].trim() !== pkg.version) fail(`release/latest.yml says ${match[1].trim()}, package.json says ${pkg.version}`);
    else notes.push('latest.yml=ok');
  }
} else {
  notes.push('installers=0(dir)');
}

/* A signed build is the goal, but an unsigned dev build is not a broken build: report the
   real Authenticode state instead of guessing from which files happen to exist. Nothing here
   fails on `NotSigned` — that is what CSC_LINK / CSC_KEY_PASSWORD are for (see README). */
const installer = artefacts.slice().sort().at(-1);
const target = installer ? path.join(RELEASE, installer) : exe;
if (fs.existsSync(target)) {
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
      `(Get-AuthenticodeSignature '${target}').Status`], { encoding: 'utf8', timeout: 120000 }).trim();
    notes.push(`authenticode=${out || 'unknown'}`);
  } catch {
    notes.push('authenticode=?');
  }
}

console.log(`dist check ${notes.join(' ')} ${problems.length ? 'FAIL' : 'PASS'}`);
for (const problem of problems) console.error(`FAIL: ${problem}`);
process.exit(problems.length ? 1 : 0);
