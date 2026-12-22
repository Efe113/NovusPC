'use strict';

/**
 * In-app update flow (0.9.0).
 *
 * Novus already does this for its companion app (src/main/novus-stream.js), so the same
 * shape is used for Novus itself: *check → download → let the user start the installer*.
 * Nothing is ever replaced silently — `install()` refuses unless the artifact was fully
 * downloaded, matched the digest its source declared and the user confirmed.
 *
 * Three sources are supported, tried in this order, because a self-built app has no public
 * release feed on day one:
 *   · `updateUrl`  — a manifest the maintainer publishes (electron-builder `latest.yml` or JSON)
 *   · `updateRepo` — a GitHub repository, read through the public releases API (no token, so the
 *                    repository has to be public; this is the shipped default)
 *   · `updateDir`  — a local/network folder holding the manifest and the installer, which is
 *                    how the feature stays usable (and testable) with no internet at all.
 *
 * Every network failure degrades to a readable `reason` instead of throwing, so the card can
 * say *why* nothing was found rather than showing a spinner that died.
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { app, shell } = require('electron');
const store = require('./store');
const lang = require('./lang');
const { compareVersions } = require('./gpu');

const CHECK_TIMEOUT_MS = 8000;
const DOWNLOAD_TIMEOUT_MS = 120000;
const MANIFEST_NAMES = ['latest.yml', 'latest-mac.yml', 'manifest.json', 'update.json'];
const USER_AGENT = 'Mozilla/5.0 (Novus update check)';
const ARCHIVE_EXT = /\.(exe|msi|zip|dmg|AppImage)$/i;
const PRERELEASE = /-(alpha|beta|rc|preview|dev)\b/i;
/* A release feed names its algorithm, a build manifest does not: GitHub answers
   `sha256:<hex>` on an asset, electron-builder writes a bare sha512 base64 into `latest.yml`.
   The label has to travel with the digest, or the bytes get hashed with the wrong algorithm and
   a perfectly good installer is thrown away as corrupt. */
const DIGEST_LABEL = /^([a-z0-9]+)[-:]([0-9a-f]+)$/i;
const HASH_ALGOS = ['sha256', 'sha384', 'sha512'];

/** Last check, kept so the card can repaint after a route change without another request. */
let last = null;
let cancel = { stopped: false };

function updateSettings() {
  const settings = store.get().settings ?? {};
  return {
    url: String(settings.updateUrl ?? '').trim(),
    repo: String(settings.updateRepo ?? '').trim(),
    dir: String(settings.updateDir ?? '').trim(),
    channel: settings.updateChannel === 'early' ? 'early' : 'stable',
  };
}

/**
 * @returns {{kind:'url'|'repo'|'dir', value:string}|null}
 * Whitespace-only counts as unset here too, so a caller that reads the raw settings object
 * instead of `updateSettings()` cannot make an empty box win over a filled one.
 */
function pickSource(config = updateSettings()) {
  const text = (value) => String(value ?? '').trim();
  if (text(config.url)) return { kind: 'url', value: text(config.url) };
  if (text(config.repo)) return { kind: 'repo', value: text(config.repo) };
  if (text(config.dir)) return { kind: 'dir', value: text(config.dir) };
  return null;
}

function downloadsDir() {
  const dir = path.join(app.getPath('userData'), 'downloads');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function stripQuotes(text) {
  return String(text ?? '').trim().replace(/^["']|["']$/g, '');
}

/**
 * The tiny YAML subset electron-builder writes: scalars, one `files:` list and an optional
 * `notes: |` block. A real YAML library would be overkill for three keys.
 */
function parseYamlish(text) {
  const out = { files: [] };
  let section = '';
  let item = null;
  let blockKey = null;
  let blockIndent = 0;

  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();

    /* 1.2.0: a `|` block is free text (release notes), so Markdown headings and blank lines
       stay inside it — the comment/blank skip only applies to the YAML skeleton around it. */
    if (blockKey) {
      if (!line) { out[blockKey] = `${out[blockKey]}\n`; continue; }
      if (indent >= blockIndent) { out[blockKey] = `${out[blockKey]}${line}\n`; continue; }
      blockKey = null;
    }
    if (!line || /^\s*#/.test(raw)) continue;

    if (/^files:$/.test(line)) { section = 'files'; continue; }
    if (indent === 0) section = '';

    const pair = /^([^:]+):\s*(.*)$/.exec(line);
    if (!pair) continue;
    const key = stripQuotes(pair[1].replace(/^-\s*/, ''));
    const value = stripQuotes(pair[2]);

    if (section === 'files') {
      if (!item || /^-/.test(line)) { item = {}; out.files.push(item); }
      if (key === 'sha512') item.sha512 = value;
      else if (key === 'size') item.size = Number(value) || 0;
      else if (key === 'url') item.url = value;
      continue;
    }
    if (/^[|>][-+]?$/.test(pair[2].trim())) {
      blockKey = key;
      blockIndent = indent + 1;
      out[key] = '';
      continue;
    }
    out[key] = value;
  }
  return out;
}

/**
 * Split a declared digest from its algorithm label. GitHub writes `sha256:<hex>` on an asset,
 * electron-builder writes a bare sha512 base64 in `latest.yml`; an unlabelled digest is sha512,
 * because that is the only thing either of them has ever declared bare.
 */
function readDigest(raw) {
  const text = String(raw ?? '').trim();
  const labelled = DIGEST_LABEL.exec(text);
  return {
    value: labelled ? labelled[2] : text,
    algo: (labelled ? labelled[1] : 'sha512').toLowerCase(),
  };
}

/** Carry the algorithm on every declared file, whichever manifest shape it came from. */
function withDigestAlgo(files = []) {
  return files.map((file) => {
    const digest = readDigest(file?.sha512);
    return { ...file, sha512: digest.value, algo: digest.algo };
  });
}

/** Accepts both `latest.yml` and a JSON manifest and returns one flat shape. */
function parseManifestText(text, { json = false } = {}) {
  if (json) {
    const raw = JSON.parse(String(text ?? '{}'));
    return {
      version: String(raw.version ?? raw.tag_name ?? '').replace(/^v/i, ''),
      notes: String(raw.notes ?? raw.body ?? ''),
      files: withDigestAlgo(Array.isArray(raw.files) ? raw.files : (raw.path ? [{ url: raw.path, sha512: raw.sha512, size: Number(raw.size) || 0 }] : [])),
      releaseDate: raw.releaseDate ?? raw.published_at ?? '',
    };
  }
  const y = parseYamlish(text);
  return {
    version: String(y.version ?? '').replace(/^v/i, ''),
    notes: String(y.notes ?? y.releaseNotes ?? '').trim(),
    files: withDigestAlgo(y.files),
    releaseDate: y.releaseDate ?? '',
  };
}

/** The artifact we would actually hand to the user: prefer a Windows installer. */
function pickArtifact(files = []) {
  const usable = files.filter((file) => file?.url && ARCHIVE_EXT.test(file.url));
  if (!usable.length) return null;
  return usable.find((file) => /\.exe$/i.test(file.url)) ?? usable[0];
}

/** GitHub answers `/repos/<r>/releases/latest`; prereleases are only used on the early channel. */
function fromGitHubRelease(release, { channel = 'stable' } = {}) {
  if (!release || typeof release !== 'object') return null;
  if (channel === 'stable' && release.prerelease) return null;
  const version = String(release.tag_name ?? release.name ?? '').replace(/^v/i, '').trim();
  if (!version) return null;
  const files = withDigestAlgo((release.assets ?? []).map((asset) => {
    const raw = String(asset.digest ?? '').trim();
    return {
      url: asset.browser_download_url ?? asset.download_url ?? '',
      name: asset.name ?? '',
      size: Number(asset.size) || 0,
      // GitHub prefixes the digest with the algorithm; electron-builder ships bare base64.
      sha512: raw,
      hex: /^[0-9a-f]+$/i.test(readDigest(raw).value),
    };
  }));
  return { version, notes: String(release.body ?? '').trim(), files, releaseDate: release.published_at ?? '' };
}

/** A folder with only installers in it still works: the version comes from the file name. */
function fromLocalFolder(dir) {
  let entries = [];
  try { entries = fs.readdirSync(dir); } catch { return null; }
  const installers = entries
    .filter((name) => ARCHIVE_EXT.test(name))
    .map((name) => {
      const match = /(\d+\.\d+(?:\.\d+)?(?:-[.\w-]+)?)/.exec(name);
      return match ? { url: name, name, localPath: path.join(dir, name), size: safeSize(path.join(dir, name)), sha512: '', version: match[1] } : null;
    })
    .filter(Boolean)
    .sort((a, b) => compareVersions(b.version, a.version));
  return installers[0] ?? null;
}

function safeSize(file) {
  try { return fs.statSync(file).size; } catch { return 0; }
}

function getStream(url, { timeout = CHECK_TIMEOUT_MS, headers = {} } = {}, depth = 0) {
  return new Promise((resolve, reject) => {
    if (!/^https?:\/\//i.test(String(url))) { reject(new Error('bad-url')); return; }
    if (depth > 4) { reject(new Error('redirects')); return; }
    const lib = String(url).startsWith('http://') ? http : https;
    const req = lib.get(url, { timeout, headers: { 'User-Agent': USER_AGENT, Accept: '*/*', ...headers } }, (res) => {
      const status = Number(res.statusCode ?? 0);
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        getStream(new URL(res.headers.location, url).toString(), { timeout, headers }, depth + 1).then(resolve, reject);
        return;
      }
      resolve({ res, status, req });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function reasonKey(err) {
  const text = String(err?.message ?? err ?? '');
  if (/timeout|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(text)) return 'timeout';
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|network|offline/i.test(text)) return 'network';
  return 'network';
}

/** @returns {{text?:string, status?:number, error?:string, reason?:string}} */
async function fetchText(url, { timeout = CHECK_TIMEOUT_MS, headers = {} } = {}) {
  let opened;
  try {
    opened = await getStream(url, { timeout, headers });
  } catch (err) {
    return { error: 'fetch', reason: reasonKey(err) };
  }
  const { res } = opened;
  if (res.statusCode !== 200) {
    res.resume();
    return { error: 'http', reason: 'http', status: res.statusCode };
  }
  return new Promise((resolve) => {
    let body = '';
    res.setEncoding('utf8');
    res.on('data', (chunk) => { body += chunk; if (body.length > 4_000_000) res.destroy(); });
    res.on('end', () => resolve({ text: body }));
    res.on('error', () => resolve({ error: 'fetch', reason: 'network' }));
  });
}

function describe(reason, extra = {}) {
  const key = `update.reason.${reason}`;
  const text = lang.t(key, extra);
  return text ?? reason;
}

/** Shared tail: turn a parsed manifest into the card's result record. */
function evaluate(manifest, { kind, value, current, base = '' }) {
  const version = String(manifest?.version ?? '').trim();
  if (!version) return { ok: false, reason: 'bad', error: describe('bad'), current, source: kind, checkedAt: Date.now() };

  const raw = manifest.files ?? [];
  const files = kind === 'dir' && !raw.length && manifest.localPath ? [manifest] : raw;
  const chosen = pickArtifact(files);
  const artifact = chosen ? {
    name: chosen.name || chosen.url,
    url: chosen.url ? (base ? new URL(chosen.url, base).toString() : chosen.url) : '',
    localPath: chosen.localPath ?? (kind === 'dir' ? path.join(value, chosen.url ?? '') : ''),
    size: Number(chosen.size) || 0,
    sha512: chosen.sha512 || '',
    /* Folder and manifest sources never name an algorithm, and `undefined` means exactly that:
       sha512, the one electron-builder writes. */
    algo: chosen.algo || 'sha512',
    hex: Boolean(chosen.hex),
  } : null;

  const isNewer = compareVersions(version, current) > 0;
  return {
    ok: true,
    available: isNewer,
    upToDate: !isNewer,
    current,
    version,
    notes: String(manifest.notes ?? '').trim(),
    releaseDate: manifest.releaseDate ?? '',
    source: kind,
    sourceValue: value,
    artifact: isNewer ? artifact : null,
    checkedAt: Date.now(),
  };
}

/**
 * @returns {Promise<object>} one record the card can render; `available` is the only flag that
 * should ever offer a download.
 */
async function check() {
  const config = updateSettings();
  const source = pickSource(config);
  const current = app.getVersion();

  if (!source) {
    last = { ok: false, reason: 'not-configured', current, checkedAt: Date.now() };
    return last;
  }

  let result = null;
  if (source.kind === 'dir') {
    const manifestFile = MANIFEST_NAMES.map((name) => path.join(source.value, name)).find((file) => fs.existsSync(file));
    if (manifestFile) {
      try {
        const parsed = parseManifestText(fs.readFileSync(manifestFile, 'utf8'), { json: /\.json$/i.test(manifestFile) });
        parsed.files = (parsed.files ?? []).map((file) => ({ ...file, localPath: path.join(source.value, file.url ?? '') }));
        result = evaluate(parsed, { kind: 'dir', value: source.value, current });
      } catch {
        result = null;
      }
    }
    if (!result) {
      const bare = fromLocalFolder(source.value);
      if (bare) result = evaluate({ version: bare.version, files: [bare], notes: '' }, { kind: 'dir', value: source.value, current });
    }
    if (!result) {
      last = { ok: false, reason: 'bad', error: describe('bad'), current, source: 'dir', sourceValue: source.value, checkedAt: Date.now() };
      return last;
    }
  } else {
    const url = source.kind === 'url'
      ? source.value
      : `https://api.github.com/repos/${source.value.replace(/^\/+|\/+$/g, '')}/releases/latest`;
    const res = await fetchText(url, { headers: source.kind === 'repo' ? { Accept: 'application/vnd.github+json' } : {} });
    if (res.error) {
      last = {
        ok: false,
        reason: res.reason ?? 'network',
        error: res.reason === 'http' ? describe('http', { status: res.status }) : describe(res.reason ?? 'network'),
        status: res.status,
        current,
        source: source.kind,
        sourceValue: source.value,
        checkedAt: Date.now(),
      };
      return last;
    }
    let manifest = null;
    try {
      manifest = source.kind === 'repo'
        ? fromGitHubRelease(JSON.parse(res.text), { channel: config.channel })
        : parseManifestText(res.text, { json: /\.json($|\?)/i.test(url) || trimStartLooksJson(res.text) });
    } catch {
      manifest = null;
    }
    if (!manifest) {
      last = { ok: false, reason: 'bad', error: describe('bad'), current, source: source.kind, sourceValue: source.value, checkedAt: Date.now() };
      return last;
    }
    result = evaluate(manifest, { kind: source.kind, value: source.value, current, base: url });
  }

  if (result.available && !result.artifact) {
    result.available = false;
    result.upToDate = false;
    result.reason = 'bad';
    result.error = lang.t('update.noArtifact') ?? lang.t('update.reason.bad');
  }
  last = result;
  return last;
}

function trimStartLooksJson(text) {
  return String(text ?? '').trimStart().startsWith('{');
}

function status() {
  // The active source is reported even before the first denetim, so the card can name the source
  // it will use instead of only showing one after a check has already happened.
  const source = pickSource(updateSettings());
  return {
    ...(last ?? {}),
    current: last?.current ?? app.getVersion(),
    source: source?.kind ?? 'none',
    sourceValue: source?.value ?? '',
    settings: updateSettings(),
    /* 1.0.0: the install may have been queued in an earlier run and still be waiting, so this is
       read from the store rather than from the in-memory check. */
    packaged: app.isPackaged,
    pending: pendingInstall(),
  };
}

/**
 * Which algorithm the declared digest has to be checked against. A name we do not hash (an
 * algorithm GitHub starts publishing tomorrow, or a labelled `md5`) falls back to sha512, which
 * cannot match — an unverifiable package is refused instead of being waved through.
 */
function hashAlgo(algo) {
  const name = String(algo || 'sha512').toLowerCase();
  return HASH_ALGOS.includes(name) ? name : 'sha512';
}

function digestOf(file, algo = 'sha512') {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash(algo);
    const stream = fs.createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest()));
  });
}

/** A declared digest is hex or base64, of whatever algorithm named it — accept either. */
function digestMatches(declared, hash) {
  if (!declared) return true;
  const bare = String(declared).trim();
  return bare.toLowerCase() === hash.toString('hex') || bare === hash.toString('base64') || bare.replace(/=+$/, '') === hash.toString('base64').replace(/=+$/, '');
}

/**
 * Pull the announced artifact into `userData/downloads` and verify it. Progress rides the
 * `update:progress` channel, so the card can show a real byte counter instead of a guess.
 */
async function download({ onProgress } = {}) {
  const state = last;
  if (!state?.available || !state.artifact) {
    return { ok: false, reason: 'no-artifact', error: lang.t('update.downloadFailed') };
  }
  const art = state.artifact;

  // A folder source already has the bytes on disk: verify in place, nothing to transfer.
  if (art.localPath && fs.existsSync(art.localPath)) {
    const hash = await digestOf(art.localPath, hashAlgo(art.algo));
    const verified = digestMatches(art.sha512, hash);
    const record = { file: art.localPath, name: path.basename(art.localPath), size: safeSize(art.localPath), verified, local: true, at: Date.now() };
    if (!verified) return { ok: false, reason: 'checksum', error: lang.t('update.checksumFail'), downloaded: record };
    last = { ...state, downloaded: record };
    onProgress?.({ phase: 'done', file: record.file, verified: true, percent: 100 });
    return { ok: true, ...record };
  }
  if (!/^https?:\/\//i.test(art.url ?? '')) {
    return { ok: false, reason: 'no-url', error: lang.t('update.downloadFailed') };
  }

  const target = path.join(downloadsDir(), String(art.name || path.basename(new URL(art.url).pathname)) || 'novus-update.bin');
  if (!path.resolve(target).startsWith(path.resolve(downloadsDir()))) {
    return { ok: false, reason: 'bad-name', error: lang.t('update.downloadFailed') };
  }

  cancel = { stopped: false };
  const token = cancel;
  let opened;
  try {
    opened = await getStream(art.url, { timeout: DOWNLOAD_TIMEOUT_MS });
  } catch (err) {
    return { ok: false, reason: reasonKey(err), error: lang.t('update.downloadFailed') };
  }
  const { res } = opened;
  if (res.statusCode !== 200) {
    res.resume();
    return { ok: false, reason: 'http', status: res.statusCode, error: describe('http', { status: res.statusCode }) };
  }

  const total = Number(res.headers['content-length'] ?? art.size ?? 0);
  /* Both hashes run over the same bytes: sha512 because the record the card shows is always
     sha512, the declared one because that is what the feed promised. */
  const algo = hashAlgo(art.algo);
  const hashes = new Map([['sha512', crypto.createHash('sha512')]]);
  if (algo !== 'sha512') hashes.set(algo, crypto.createHash(algo));
  const out = fs.createWriteStream(target);
  let received = 0;
  onProgress?.({ phase: 'start', file: target, name: path.basename(target), total });

  try {
    await new Promise((resolve, reject) => {
      res.on('data', (chunk) => {
        if (token.stopped) { res.destroy(); reject(new Error('cancelled')); return; }
        received += chunk.length;
        for (const running of hashes.values()) running.update(chunk);
        out.write(chunk);
        onProgress?.({ phase: 'progress', received, total, percent: total ? Math.min(99, Math.round((received / total) * 100)) : 0 });
      });
      res.on('end', resolve);
      res.on('error', reject);
      opened.req.on('timeout', () => opened.req.destroy(new Error('timeout')));
      opened.req.on('error', reject);
    });
  } catch (err) {
    out.end();
    if (token.stopped) { try { fs.rmSync(target, { force: true }); } catch { /* half-written */ } }
    return { ok: false, reason: token.stopped ? 'cancelled' : reasonKey(err), error: lang.t('update.downloadFailed') };
  }

  await new Promise((resolve) => out.end(resolve));
  const digest = hashes.get('sha512').digest();
  /* One `digest()` call per hash: when the feed declared sha512 the two are the same object. */
  const verified = digestMatches(art.sha512, algo === 'sha512' ? digest : hashes.get(algo).digest());
  const record = { file: target, name: path.basename(target), size: received, verified, hex: digest.toString('hex'), base64: digest.toString('base64'), at: Date.now() };
  last = { ...last, downloaded: record };
  if (!verified) {
    onProgress?.({ phase: 'checksum', file: target, verified: false });
    return { ok: false, reason: 'checksum', error: lang.t('update.checksumFail'), downloaded: record };
  }
  onProgress?.({ phase: 'done', file: target, verified: true, percent: 100 });
  return { ok: true, ...record };
}

/** The card's "stop" button; a cancelled run leaves no partial file behind. */
function stop() {
  cancel.stopped = true;
  return { ok: true };
}

/** One spawn path for both install modes, so the early-error grace window cannot drift apart. */
async function launchInstaller(file) {
  try {
    const child = spawn(file, [], { detached: true, stdio: 'ignore' });
    /* A corrupt or non-executable artifact surfaces as an asynchronous 'error' event, and an
       unlistened child error takes the whole app down. A short grace window catches the
       immediate rejections (ENOENT / ENOEXEC) so the card can report a failure instead. */
    const early = await new Promise((resolve) => {
      const timer = setTimeout(() => { clearTimeout(timer); child.removeListener('error', fail); resolve(null); }, 700);
      const fail = (err) => { clearTimeout(timer); resolve(err); };
      child.once('error', fail);
    });
    if (early) return { ok: false, reason: 'spawn', error: lang.t('update.installFailed') };
    child.unref();
  } catch {
    return { ok: false, reason: 'spawn', error: lang.t('update.installFailed') };
  }
  return { ok: true, file };
}

/** The four gates, shared by "run now" and "run on quit": a missing answer fails closed. */
function installGate({ confirm, record }) {
  if (confirm !== true) return { ok: false, reason: 'unconfirmed', error: lang.t('update.confirmRequired') };
  if (!record?.file) return { ok: false, reason: 'not-downloaded', error: lang.t('update.download') };
  if (!record.verified) return { ok: false, reason: 'unverified', error: lang.t('update.unverified') };
  if (!/\.exe$/i.test(record.file)) return { ok: false, reason: 'not-executable', error: lang.t('update.installFailed') };
  if (!fs.existsSync(record.file)) return { ok: false, reason: 'missing', error: lang.t('update.installFailed') };
  return null;
}

/**
 * Start the installer. Four independent gates: the user confirmed, the artifact finished
 * downloading, its declared digest matched, and the file is an .exe inside a folder we control or the
 * configured source directory. Novus does not quit itself — the installer handles the swap and
 * the user reopens the app, which keeps this reversible if the install is cancelled.
 */
async function install({ confirm } = {}) {
  const record = last?.downloaded;
  const gate = installGate({ confirm, record });
  if (gate) return gate;
  const res = await launchInstaller(record.file);
  if (!res.ok) return res;
  last = { ...last, installedAt: Date.now() };
  return { ok: true, file: record.file };
}

/* ------------------------------------------------- install on quit (1.0.0) */

/**
 * What is waiting to be run. Read from the store, so a queue survives the very restart that is
 * supposed to consume it — and a stale entry (file deleted by a cleaner) is reported as such
 * instead of being launched.
 */
function pendingInstall() {
  const saved = store.get().pendingInstall ?? {};
  const file = String(saved.file ?? '');
  if (!file) return { queued: false, file: '', version: '', at: 0, missing: false };
  return {
    queued: true,
    file,
    name: path.basename(file),
    version: String(saved.version ?? ''),
    at: Number(saved.at) || 0,
    missing: !fs.existsSync(file),
  };
}

function writePending(value) {
  store.update((data) => {
    data.pendingInstall = { file: '', version: '', at: 0, ...(value ?? {}) };
  });
}

/** Park a verified installer until Novus closes, instead of running it over a live app. */
function queue({ confirm } = {}) {
  const record = last?.downloaded;
  const gate = installGate({ confirm, record });
  if (gate) return gate;
  const version = String(last?.version ?? '');
  writePending({ file: record.file, version, at: Date.now() });
  return { ok: true, queued: true, file: record.file, version, ...pendingInstall() };
}

/** "Vazgeç": the queued installer stays on disk, it is simply not run any more. */
function cancelQueue() {
  writePending(null);
  return { ok: true, ...pendingInstall() };
}

/**
 * Quit path. With the window gone the installer can finally replace the files Novus is running
 * from, which is the whole reason for queueing it. The record is cleared *before* the spawn: the
 * process may be gone before the child settles, and an installer that runs twice on the next boot
 * is worse than one that has to be queued again. `launch: false` validates without spawning, which
 * is how the self test proves the wiring without ever starting a program.
 */
async function runPending({ launch = true } = {}) {
  const saved = store.get().pendingInstall ?? {};
  const file = String(saved.file ?? '');
  const version = String(saved.version ?? '');
  if (!file) return { ok: false, reason: 'none' };
  if (!/\.exe$/i.test(file) || !fs.existsSync(file)) {
    writePending(null);
    return { ok: false, reason: 'missing' };
  }
  if (!launch) return { ok: true, dryRun: true, file, version };
  writePending(null);
  const res = await launchInstaller(file);
  if (!res.ok) writePending({ file, version, at: Date.now() });
  return res;
}

function revealFile() {
  const file = last?.downloaded?.file;
  if (!file || !fs.existsSync(file)) return { ok: false, error: lang.t('update.downloadFailed') };
  try { shell.showItemInFolder(file); } catch { /* Explorer refused */ }
  return { ok: true, file };
}

module.exports = {
  ARCHIVE_EXT,
  CHECK_TIMEOUT_MS,
  MANIFEST_NAMES,
  cancelQueue,
  check,
  compareVersions,
  describe,
  digestMatches,
  download,
  fromGitHubRelease,
  hashAlgo,
  install,
  parseManifestText,
  parseYamlish,
  pendingInstall,
  pickArtifact,
  pickSource,
  queue,
  revealFile,
  runPending,
  downloadsDir,
  status,
  stop,
  updateSettings,
};
