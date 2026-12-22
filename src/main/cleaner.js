'use strict';

/**
 * Junk cleaner. Version 0.2.0 could only *measure* these folders; 0.3.0 added the
 * delete engine and 0.4.0 the elevated step. Everything here is built around one rule:
 * only a path that came from TARGETS can ever be touched, and only after the
 * renderer confirmed it. Six guards enforce that, in order:
 *
 * 1. id allowlist — the IPC passes ids, never paths, and unknown ids are rejected;
 * 2. root sanity — drive roots, the user profile and Novus' own data folder are refused
 *    outright, so a mangled %TMP% cannot turn into "delete my home";
 * 3. reparse points (junctions, symlinks) are skipped, never followed out of the root;
 * 4. every directory is realpath-checked to stay inside its root;
 * 5. locked files count as *skipped*, not as an error — a running browser keeps its
 *    cache open and Explorer keeps thumbnail locks, and that must not look like a crash;
 * 6. under `--selftest` only the ids the test registered itself may be cleaned, so a
 *    headless verification run can never delete a real user's files.
 *
 * Targets with `needsAdmin` never go through clean(): they are handed to
 * win/clean-elevated.ps1 behind one UAC prompt (`cleanElevated` below), which repeats
 * the same rules on its own id→path table.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { app, shell } = require('electron');
const store = require('./store');
const lang = require('./lang');

/**
 * Catalog copy (1.1.0, roadmap `rd.mainTexts`): the target table below carries Turkish, which is
 * both the shipped default and the fallback. Every label/note a row shows is looked up in the
 * interface dictionary first, so an English profile reads an English catalogue — and a missing key
 * degrades to Turkish instead of to an empty cell.
 */
const txt = (key, fallback, vars) => lang.t(key, vars) ?? fallback;

const LOCAL = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const WINDOWS = process.env.SystemRoot || 'C:\\Windows';
const GB = 1024 ** 3;

/** Entries per target are capped: a pathological tree must not hang the app. */
const VISIT_CAP = 80000;

/**
 * `default: true` = pre-selected in the UI (low risk, regenerates by itself).
 * `needsAdmin` / `requiresRunning` are resolved at scan time into a `blocked` reason.
 */
const TARGETS = [
  {
    id: 'user-temp',
    label: 'Kullanıcı geçici dosyaları',
    roots: [os.tmpdir()],
    risk: 'low',
    default: true,
    note: 'Kullanımda olan dosyalar atlanır, sistem klasörü silinmez.',
  },
  {
    id: 'inet-cache',
    label: 'Eski Internet önbelleği',
    roots: [path.join(LOCAL, 'Microsoft', 'Windows', 'INetCache')],
    risk: 'low',
    default: true,
  },
  {
    id: 'thumbs',
    label: 'Küçük resim (thumbnail) önbelleği',
    roots: [path.join(LOCAL, 'Microsoft', 'Windows', 'Explorer')],
    pattern: /^thumbcache_.*\.db$/i,
    risk: 'low',
    default: true,
    note: 'Explorer çalışırken kilitli olanlar atlanır.',
  },
  {
    id: 'crash-dumps',
    label: 'Uygulama çökme dökümanları',
    roots: [path.join(LOCAL, 'CrashDumps')],
    risk: 'low',
    default: true,
  },
  {
    id: 'd3d-shaders',
    label: 'DirectX shader önbelleği',
    roots: [path.join(LOCAL, 'D3DSCache')],
    risk: 'low',
    default: true,
    note: 'Oyunlar gerektiğinde yeniden üretilir.',
  },
  {
    id: 'chrome-cache',
    label: 'Chrome önbelleği',
    roots: [path.join(LOCAL, 'Google', 'Chrome', 'User Data', 'Default', 'Cache')],
    risk: 'low',
    default: true,
    requiresRunning: 'chrome.exe',
  },
  {
    id: 'edge-cache',
    label: 'Edge önbelleği',
    roots: [path.join(LOCAL, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache')],
    risk: 'low',
    default: true,
    requiresRunning: 'msedge.exe',
  },
  {
    id: 'firefox-cache',
    label: 'Firefox önbelleği',
    risk: 'low',
    default: true,
    requiresRunning: 'firefox.exe',
    // One cache2 folder per profile; profiles are only known at scan time.
    resolve: () => {
      const base = path.join(LOCAL, 'Mozilla', 'Firefox', 'Profiles');
      let profiles = [];
      try {
        profiles = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(base, e.name, 'cache2'));
      } catch {
        profiles = [];
      }
      return profiles;
    },
  },
  {
    id: 'win-temp',
    label: 'Windows Temp',
    roots: [path.join(WINDOWS, 'Temp')],
    risk: 'low',
    default: false,
    needsAdmin: true,
  },
  {
    id: 'minidump',
    label: 'Sistem hata dökümanları (Minidump)',
    roots: [path.join(WINDOWS, 'Minidump')],
    risk: 'low',
    default: false,
    needsAdmin: true,
  },
  {
    id: 'update-cache',
    label: 'Windows Update indirme önbelleği',
    roots: [path.join(WINDOWS, 'SoftwareDistribution', 'Download')],
    risk: 'medium',
    default: false,
    needsAdmin: true,
    note: 'Bekleyen bir güncelleme varsa yeniden indirilir.',
  },
  {
    id: 'recycle-bin',
    label: 'Geri Dönüş Kutusu',
    risk: 'high',
    default: false,
    special: 'recycle',
    note: 'Geri Dönüş Kutusu’ndaki her şey kalıcı silinir.',
  },
];

/** Test-only targets, registered by the self test. Never part of the shipped list. */
const registered = [];

/**
 * The one read point of the catalog, already in the interface language. Everything that shows a
 * target to a person — scan, progress events, result rows, the elevated run — goes through here,
 * so switching `settings.lang` needs no restart and cannot leave half a translated list behind.
 */
function listTargets() {
  return [...TARGETS, ...registered].map((target) => ({
    ...target,
    label: txt(`junk.${target.id}.label`, target.label ?? target.id),
    note: target.note ? txt(`junk.${target.id}.note`, target.note) : '',
  }));
}

function registerTarget(target) {
  if (!target?.id || (!target.roots && !target.resolve)) throw new Error('hedef id ve kök gerekli');
  registered.push({ ...target, risk: target.risk ?? 'low', default: false });
  return target.id;
}

/* ---------------------------------------------------------------- utilities */

function run(cmd, args, timeout = 12000) {
  return new Promise((resolve) => {
    // Lazy require keeps this module loadable in a headless unit test.
    const { execFile } = require('node:child_process');
    execFile(cmd, args, { windowsHide: true, encoding: 'utf8', timeout }, (err, stdout) => {
      resolve({ text: (stdout || '').trim(), failed: Boolean(err) });
    });
  });
}

const samePath = (a, b) => String(a).toLowerCase().replace(/[\\/]+$/, '') === String(b).toLowerCase().replace(/[\\/]+$/, '');

/** Like run(), but keeps the exit code and the stderr for flows that branch on them. */
function runCapture(cmd, args, timeout = 12000) {
  return new Promise((resolve) => {
    const { execFile } = require('node:child_process');
    execFile(cmd, args, { windowsHide: true, encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        timedOut: Boolean(err?.killed),
        stdout: stdout || '',
        stderr: stderr || '',
      });
    });
  });
}

/** Case-insensitive containment, separator-aware (`C:\Temp` must not match `C:\Temporary`). */
function inside(root, target) {
  const base = path.resolve(root).toLowerCase().replace(/[\\/]+$/, '') + path.sep;
  const full = path.resolve(target).toLowerCase().replace(/[\\/]+$/, '');
  return full.startsWith(base);
}

let adminCache = null;

/** `net session` only succeeds elevated — cheaper than a PowerShell round trip. */
async function isAdmin() {
  if (adminCache !== null) return adminCache;
  adminCache = !(await run('net.exe', ['session'], 6000)).failed;
  return adminCache;
}

const processCache = new Map();

async function isRunning(imageName) {
  if (!imageName) return false;
  if (processCache.has(imageName)) return processCache.get(imageName);
  const res = await run('tasklist.exe', ['/FI', `IMAGENAME eq ${imageName}`, '/NH'], 9000);
  const running = res.text.toLowerCase().includes(imageName.toLowerCase());
  processCache.set(imageName, running);
  return running;
}

/** Refuse anything that could take the user's profile or the app itself with it. */
function rootIsSane(root) {
  if (!root) return txt('junk.root.unnamed', 'kök tanımsız');
  const full = path.resolve(root);
  if (path.parse(full).root === full) return txt('junk.root.drive', 'sürücü kökü temizlenemez');
  const home = path.resolve(os.homedir());
  if (samePath(full, home)) return txt('junk.root.home', 'kullanıcı profili temizlenemez');
  for (const guard of [app.getPath('userData'), app.getPath('sessionData')]) {
    if (guard && (samePath(full, guard) || inside(full, guard))) return txt('junk.root.novus', 'Novus veri klasörü korunur');
  }
  return null;
}

/** Concrete existing roots for a target, after glob/profile resolution. */
function rootsOf(target) {
  const raw = target.resolve ? target.resolve() : target.roots ?? [];
  return raw.filter((dir) => dir && fs.existsSync(dir) && fs.statSync(dir).isDirectory());
}

/* ------------------------------------------------------------------ scan */

/** Sum a tree without following reparse points; also reports whether it is readable. */
async function measure(dir, pattern) {
  let bytes = 0;
  let files = 0;
  let visited = 0;
  let denied = false;
  const stack = [dir];

  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(current, { withFileTypes: true });
    } catch {
      denied = true;
      continue;
    }
    for (const entry of entries) {
      if ((visited += 1) > VISIT_CAP) break;
      const full = path.join(current, entry.name);
      if (isReparse(entry)) continue;
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (pattern && !pattern.test(entry.name)) continue;
      try {
        bytes += (await fsp.stat(full)).size;
        files += 1;
      } catch {
        denied = true;
      }
    }
  }
  return { bytes, files, denied };
}

async function recycleBinInfo() {
  const res = await run('powershell.exe', [
    '-NoProfile',
    '-Command',
    '$s=New-Object -ComObject Shell.Application; $b=$s.Namespace(10); $n=0; $z=0; foreach ($i in $b.Items()) { $n++; $z+=$i.Size }; "$n $z"',
  ], 15000);
  const m = /(\d+)\s+(\d+)/.exec(res.text);
  if (!m) return { count: null, bytes: null, unknown: true };
  return { count: Number(m[1]), bytes: Number(m[2]) };
}

/** What can be cleaned right now, how big it is, and what is blocking the rest. */
async function scanJunk() {
  const elevated = await isAdmin();
  const targets = [];

  for (const target of listTargets()) {
    const row = {
      id: target.id,
      label: target.label,
      risk: target.risk ?? 'low',
      default: Boolean(target.default),
      needsAdmin: Boolean(target.needsAdmin),
      requiresRunning: target.requiresRunning ?? '',
      special: target.special ?? '',
      note: target.note ?? '',
      paths: [],
      bytes: 0,
      files: 0,
      missing: false,
      partial: false,
      blocked: '',
      blockedCode: '',
      gb: 0,
    };

    if (target.special === 'recycle') {
      const info = await recycleBinInfo();
      row.bytes = info.bytes ?? 0;
      row.files = info.count ?? 0;
      row.gb = Number((row.bytes / GB).toFixed(2));
      row.unknownBytes = Boolean(info.unknown);
      row.note = target.note;
      targets.push(row);
      continue;
    }

    const roots = rootsOf(target);
    if (!roots.length) {
      row.missing = true;
      targets.push(row);
      continue;
    }
    row.paths = roots;

    for (const dir of roots) {
      const result = await measure(dir, target.pattern);
      row.bytes += result.bytes;
      row.files += result.files;
      row.partial = row.partial || result.denied;
    }
    row.gb = Number((row.bytes / GB).toFixed(2));

    /* `blockedCode` is what the interface translates (1.0.0); the worded `blocked` stays for
       logs and reports, which are written in one language anyway. */
    if (target.needsAdmin && !elevated) { row.blocked = 'yönetici gerekir'; row.blockedCode = 'admin'; }
    else if (target.requiresRunning && await isRunning(target.requiresRunning)) { row.blocked = 'uygulama açık'; row.blockedCode = 'running'; }

    targets.push(row);
  }

  targets.sort((a, b) => b.bytes - a.bytes);
  return {
    targets,
    totalBytes: targets.reduce((sum, t) => sum + t.bytes, 0),
    selectable: targets.filter((t) => t.default && !t.blocked && !t.missing).map((t) => t.id),
    elevated,
    scannedAt: Date.now(),
  };
}

/* ----------------------------------------------------------------- clean */

const LOCK_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY', 'EBADF']);

/**
 * Anything that points out of the root. Symlinks report as such; the classic Windows
 * junctions (`AppData\Local\Application Data` and friends) come back with every type
 * method false — Node has no `isUnknown()` — and following one into a delete is the
 * infinite-recursion trap. Both are left alone and reported as skipped.
 */
const isReparse = (entry) => entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory());

/** Delete a tree bottom-up, keeping any directory that still holds a locked file. */
async function removeTree(dir, budget, mode) {
  const out = { bytes: 0, deleted: 0, skipped: 0, denied: 0 };
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    out.denied += 1;
    return out;
  }

  for (const entry of entries) {
    if (budget.left <= 0) {
      out.skipped += 1;
      break;
    }
    budget.left -= 1;
    const full = path.join(dir, entry.name);

    // A reparse point would take the delete outside the root: leave it, leave the tree.
    if (isReparse(entry)) {
      out.skipped += 1;
      continue;
    }

    if (entry.isDirectory()) {
      let real = full;
      try {
        real = await fsp.realpath(full);
      } catch {
        out.denied += 1;
        continue;
      }
      if (!inside(budget.root, real)) {
        out.skipped += 1;
        continue;
      }
      const sub = await removeTree(full, budget, mode);
      out.bytes += sub.bytes;
      out.deleted += sub.deleted;
      out.skipped += sub.skipped;
      out.denied += sub.denied;
      try {
        await fsp.rmdir(full);
      } catch {
        // Still holds something locked: not an error, the leftovers are reported.
        out.skipped += 1;
      }
      continue;
    }

    let size = 0;
    try {
      size = (await fsp.stat(full)).size;
    } catch {
      out.denied += 1;
    }
    try {
      if (mode === 'recycle') await shell.trashItem(full);
      else await fsp.rm(full, { force: true });
      out.bytes += size;
      out.deleted += 1;
    } catch (err) {
      if (LOCK_CODES.has(err?.code)) out.skipped += 1;
      else out.denied += 1;
    }
  }
  return out;
}

async function cleanTarget(target, mode) {
  const row = { id: target.id, label: target.label, bytes: 0, deleted: 0, skipped: 0, denied: 0, note: target.note ?? '' };

  if (target.special === 'recycle') {
    const res = await run('powershell.exe', ['-NoProfile', '-Command', 'Clear-RecycleBin -Force -ErrorAction SilentlyContinue'], 60000);
    if (res.failed) {
      row.skipped = 1;
      row.note = txt('junk.recycle.refused', 'Geri Dönüş Kutusu boşaltılamadı (Windows engelledi).');
      return row;
    }
    row.deleted = 1;
    row.bytes = null; // Windows reports the freed space itself; we only know it emptied.
    return row;
  }

  for (const root of rootsOf(target)) {
    const reason = rootIsSane(root);
    if (reason) {
      row.note = reason;
      row.denied += 1;
      continue;
    }
    let entries;
    try {
      entries = await fsp.readdir(root, { withFileTypes: true });
    } catch {
      row.denied += 1;
      continue;
    }
    const budget = { left: VISIT_CAP, root };

    for (const entry of entries) {
      if (budget.left <= 0) break;
      budget.left -= 1;
      const full = path.join(root, entry.name);
      if (target.pattern && !target.pattern.test(entry.name)) continue;
      if (isReparse(entry)) {
        row.skipped += 1;
        continue;
      }
      if (entry.isDirectory()) {
        const sub = await removeTree(full, budget, mode);
        row.bytes += sub.bytes;
        row.deleted += sub.deleted;
        row.skipped += sub.skipped;
        row.denied += sub.denied;
        // Empty the top-level folder too, but only if nothing is left inside it.
        try {
          await fsp.rmdir(full);
        } catch { /* kept: still has locked files */ }
        continue;
      }
      let size = 0;
      try {
        size = (await fsp.stat(full)).size;
      } catch {
        row.denied += 1;
      }
      try {
        if (mode === 'recycle') await shell.trashItem(full);
        else await fsp.rm(full, { force: true });
        row.bytes += size;
        row.deleted += 1;
      } catch (err) {
        if (LOCK_CODES.has(err?.code)) row.skipped += 1;
        else row.denied += 1;
      }
    }
  }
  return row;
}

/**
 * @param {{ ids: string[], mode?: 'permanent'|'recycle', confirm?: boolean, onProgress?: fn }} payload
 */
async function clean({ ids, mode = 'permanent', confirm = false, onProgress } = {}) {
  if (!confirm) return { error: 'Onay olmadan hiçbir şey silinmez.' };
  if (!Array.isArray(ids) || !ids.length) return { error: 'Seçili hedef yok.' };
  if (!['permanent', 'recycle'].includes(mode)) return { error: 'Bilinmeyen temizlik biçimi.' };

  const all = listTargets();
  const unknown = ids.filter((id) => !all.some((t) => t.id === id));
  if (unknown.length) return { error: `Tanınmayan hedef: ${unknown.join(', ')}` };

  // A headless verification run must never reach the real user's folders.
  if (process.argv.includes('--selftest') && ids.some((id) => !id.startsWith('selftest-'))) {
    return { error: 'selftest yalnızca kendi hedefini temizleyebilir.' };
  }

  const elevated = await isAdmin();
  const started = Date.now();
  const chosen = all.filter((t) => ids.includes(t.id));
  const rows = [];
  let index = 0;

  for (const target of chosen) {
    index += 1;
    onProgress?.({ id: target.id, label: target.label, step: index, total: chosen.length });
    if (target.needsAdmin && !elevated) {
      rows.push({ id: target.id, label: target.label, bytes: 0, deleted: 0, skipped: 0, denied: 1, note: txt('junk.row.admin', 'yönetici gerekir') });
      continue;
    }
    if (target.requiresRunning && await isRunning(target.requiresRunning)) {
      rows.push({ id: target.id, label: target.label, bytes: 0, deleted: 0, skipped: 1, denied: 0, note: txt('junk.row.running', 'uygulama açık — dokunulmadı') });
      continue;
    }
    rows.push(await cleanTarget(target, mode));
  }

  const freed = rows.reduce((sum, r) => sum + (r.bytes || 0), 0);
  const result = {
    ok: true,
    mode,
    freed,
    deleted: rows.reduce((sum, r) => sum + r.deleted, 0),
    skipped: rows.reduce((sum, r) => sum + r.skipped, 0),
    denied: rows.reduce((sum, r) => sum + r.denied, 0),
    targets: rows,
    durationMs: Date.now() - started,
    at: Date.now(),
  };

  // Keep a short history: "did this actually help?" is the only useful question here.
  store.update((data) => {
    data.cleanLog = [{ at: result.at, freed: result.freed, deleted: result.deleted, skipped: result.skipped, mode, ids }, ...(data.cleanLog ?? [])].slice(0, 8);
  });

  return result;
}

/* ------------------------------------------------------------ elevated step */

/* Packaged builds live inside `app.asar`, and PowerShell cannot read a script out of that archive.
   `asarUnpack` (package.json) keeps this folder on disk, so point at the unpacked twin; in a
   source run the replace finds no `app.asar` segment and the path stays as it is. */
const ELEVATED_SCRIPT = path.join(__dirname, 'win', 'clean-elevated.ps1').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
const ELEVATED_ERRORS = {
  'no-ids': 'Seçili hedef yok.',
  selftest: 'selftest yalnızca kendi hedefini temizleyebilir.',
  'not-elevated': 'Yönetici izni olmadan bu adım çalıştırılamaz.',
};

/**
 * Elevated step (0.4.0). Targets with `needsAdmin` are cleaned behind one UAC prompt
 * by `win/clean-elevated.ps1`. The boundary is id-only in both directions: the
 * renderer sends ids, the script owns the id→path table and validates them again
 * before it asks for elevation, so an edited request can never name a path. Under
 * `--selftest` the script runs without UAC and real ids are dropped before anything
 * is spawned.
 */
async function cleanElevated({ ids, confirm = false, onProgress } = {}) {
  if (!confirm) return { error: 'Onay olmadan hiçbir şey silinmez.' };
  if (!Array.isArray(ids) || !ids.length) return { error: 'Seçili hedef yok.' };

  const all = listTargets();
  const unknown = ids.filter((id) => !all.some((t) => t.id === id));
  if (unknown.length) return { error: `Tanınmayan hedef: ${unknown.join(', ')}` };

  const selftest = process.argv.includes('--selftest');
  let wanted = ids;
  if (selftest) {
    // Same rule as clean(): a headless run may only reach its own sandbox targets.
    wanted = ids.filter((id) => id.startsWith('selftest-'));
    if (!wanted.length) return { error: ELEVATED_ERRORS.selftest };
  } else if (ids.some((id) => !all.find((t) => t.id === id)?.needsAdmin)) {
    return { error: 'Bu hedef yönetici adımı gerektirmiyor.' };
  }

  const targets = all.filter((t) => wanted.includes(t.id));
  const total = targets.length;
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'novus-uac-'));
  const resultFile = path.join(work, 'result.json');
  const progressFile = path.join(work, 'progress.txt');
  const args = [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ELEVATED_SCRIPT,
    '-Ids', wanted.join(','), '-Result', resultFile, '-Progress', progressFile,
  ];
  if (selftest) args.push('-SelfTest');

  const started = Date.now();
  onProgress?.({ step: 0, total, label: selftest ? txt('junk.elev.pool', 'yönetici adımı (kum havuzu)') : txt('junk.elev.asking', 'yönetici izni isteniyor (UAC)') });

  // The elevated helper appends the id it starts on; relay each new line once. A final
  // flush after the helper exits makes sure the last target is never lost to timing.
  let seen = 0;
  const flushProgress = () => {
    let lines;
    try {
      lines = fs.readFileSync(progressFile, 'utf8').split(/\r?\n/).filter(Boolean);
    } catch {
      return;
    }
    while (seen < lines.length) {
      const id = lines[seen];
      seen += 1;
      onProgress?.({ id, label: targets.find((t) => t.id === id)?.label ?? id, step: seen, total });
    }
  };
  const poll = setInterval(flushProgress, 200);

  let res;
  try {
    res = await runCapture('powershell.exe', args, 15 * 60 * 1000);
  } finally {
    clearInterval(poll);
    flushProgress();
  }

  let payload = null;
  try {
    payload = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  } catch {
    payload = null;
  }
  await fsp.rm(work, { recursive: true, force: true }).catch(() => {});

  // 1223 = ERROR_CANCELLED: the UAC prompt was dismissed, nothing was touched.
  if (res.code === 1223) return { error: 'Yönetici izni verilmedi — hiçbir şey silinmedi.' };
  if (res.timedOut) return { error: 'Yönetici adımı zaman aşımına uğradı.' };
  if (!payload?.ok) {
    const detail = payload?.detail ? `: ${payload.detail}` : '';
    if (payload?.code === 'unknown') return { error: `Tanınmayan hedef: ${payload.detail}` };
    if (payload?.code === 'elevate') return { error: `Yönetici penceresi açılamadı${detail}` };
    if (payload?.code && ELEVATED_ERRORS[payload.code]) return { error: ELEVATED_ERRORS[payload.code] };
    return { error: `Yönetici adımı başarısız oldu${detail}` };
  }

  const labels = new Map(all.map((t) => [t.id, t.label]));
  const notes = {
    missing: txt('junk.elev.missing', 'klasör yok'),
    refused: txt('junk.elev.refused', 'kök reddedildi'),
  };
  const raw = Array.isArray(payload.targets) ? payload.targets : payload.targets ? [payload.targets] : [];
  const rows = raw.map((row) => ({
    id: row.id,
    label: labels.get(row.id) ?? row.id,
    bytes: Number(row.bytes) || 0,
    deleted: Number(row.deleted) || 0,
    skipped: Number(row.skipped) || 0,
    denied: Number(row.denied) || 0,
    note: notes[row.note] ?? row.note ?? '',
  }));
  const result = {
    ok: true,
    elevated: true,
    mode: 'permanent',
    freed: rows.reduce((sum, r) => sum + r.bytes, 0),
    deleted: rows.reduce((sum, r) => sum + r.deleted, 0),
    skipped: rows.reduce((sum, r) => sum + r.skipped, 0),
    denied: rows.reduce((sum, r) => sum + r.denied, 0),
    targets: rows,
    durationMs: Number(payload.durationMs) || Date.now() - started,
    at: Date.now(),
  };

  store.update((data) => {
    data.cleanLog = [
      { at: result.at, freed: result.freed, deleted: result.deleted, skipped: result.skipped, mode: 'permanent', ids: wanted, elevated: true },
      ...(data.cleanLog ?? []),
    ].slice(0, 8);
  });

  return result;
}

function history() {
  return store.get().cleanLog ?? [];
}

module.exports = { scanJunk, clean, cleanElevated, history, listTargets, registerTarget, recycleBinInfo, isAdmin, inside, rootIsSane, measure, TARGETS, GB };
