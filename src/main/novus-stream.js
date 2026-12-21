'use strict';

/**
 * Novus Stream companion module.
 *
 * Novus Stream is the sibling desktop music player of this app. Novus needs to
 * answer four questions about it without any native dependency:
 *
 *   1. Is it installed?      -> registry uninstall trees, then known folders,
 *                               then the uninstaller icon path.
 *   2. Which version?        -> DisplayVersion, falling back to the exe's own
 *                               PE version resource (ProductVersion/FileVersion).
 *   3. Is it running?        -> process scan by name, with memory usage.
 *   4. Can we start it?      -> detached spawn; a second spawn of a
 *                               single-instance Electron app focuses the window.
 *
 * Everything is read-only except `launch()`. Nothing here writes the registry.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { app, net } = require('electron');
const { queryTree } = require('./win/registry');

const APP_LABEL = 'Novus Stream';
const CACHE_MS = 30000;

/** Canonical product links, mirrored from the Novus Stream release pipeline. */
const CHANNELS = {
  site: 'https://novus-music.vercel.app',
  manifest: 'https://novus-music.vercel.app/update.json',
  github: 'https://github.com/Efe113/novus-music',
  releases: 'https://github.com/Efe113/novus-music/releases',
};

const NAME_RE = /novus[\s._-]*(stream|music)/i;
const EXE_NAMES = ['Novus Stream.exe', 'novus-stream.exe', 'Novus Stream.exe.lnk', 'Novus Music.exe', 'novus-music.exe'];

/** electron-builder NSIS per-user installs land under %LOCALAPPDATA%\Programs. */
const SUBDIRS = [
  ['Novus Music', 'Novus Stream'],
  ['Novus Stream'],
  ['Novus Music'],
  ['NovusMusic'],
  ['novus-music'],
];

/** Where the developer checkout may live (used only to offer "open source"). */
const SOURCE_HINTS = [
  process.env.NOVUS_STREAM_SRC,
  'D:\\Arsiv\\Qoder-2026-10-09\\84ce24f4\\melodi',
].filter(Boolean);

const UNINSTALL_ROOTS = [
  'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
];

let cache = null;
let cacheAt = 0;
let pending = null;

function runPowerShell(script, timeout = 12000) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ code: 1, stdout: '', stderr: 'not win32' });
      return;
    }
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout, encoding: 'utf8', maxBuffer: 8 << 20 },
      (err, stdout, stderr) => {
        resolve({
          code: err ? 1 : 0,
          stdout: String(stdout || '').trim(),
          stderr: String(stderr || '').trim(),
        });
      },
    );
  });
}

/** PowerShell single-quote escaping. */
const psq = (value) => `'${String(value).replace(/'/g, "''")}'`;

/**
 * Statements must be separated by newlines (or `;`); a plain space is a parse
 * error, which is the one thing that silently breaks `-Command` scripts.
 */
const psLines = (lines) => lines.filter((line) => line !== '').join('\n');

function programRoots() {
  const local = (() => {
    try {
      return app.getPath('localAppData');
    } catch {
      return path.join(os.homedir(), 'AppData', 'Local');
    }
  })();
  return [
    path.join(local, 'Programs'),
    local,
    process.env.ProgramFiles || 'C:\\Program Files',
    process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    process.env.ProgramData || 'C:\\ProgramData',
  ].filter(Boolean);
}

/** Read the version resource that Windows caches next to the exe. */
async function fileVersion(exePath) {
  if (!exePath) return null;
  const script = psLines([
    `$p=${psq(exePath)}`,
    'if (Test-Path -LiteralPath $p) {',
    '$v=(Get-Item -LiteralPath $p).VersionInfo',
    "'{0}|{1}|{2}|{3}' -f $v.ProductVersion,$v.FileVersion,$v.CompanyName,$v.FileDescription",
    '}',
  ]);
  const res = await runPowerShell(script);
  if (res.code !== 0 || !res.stdout.includes('|')) return null;
  const [productVersion, fileVersionStr, company, description] = res.stdout.split('|');
  return {
    productVersion: productVersion.trim(),
    fileVersion: fileVersionStr.trim(),
    company: company.trim(),
    description: description.trim(),
  };
}

async function scanRegistry() {
  const hits = [];
  for (const root of UNINSTALL_ROOTS) {
    const tree = await queryTree(root);
    for (const [key, values] of tree) {
      const displayName = String(values.DisplayName ?? '');
      const icon = String(values.DisplayIcon ?? '');
      const location = String(values.InstallLocation ?? '');
      const quiet = String(values.QuietUninstallString ?? values.UninstallString ?? '');
      const blob = `${displayName} ${icon} ${location} ${quiet}`;
      if (!NAME_RE.test(blob)) continue;
      if (/uninstall/i.test(displayName) && !values.DisplayIcon) continue;
      hits.push({
        hive: root.split('\\')[0],
        key,
        name: displayName || APP_LABEL,
        version: String(values.DisplayVersion ?? '').trim(),
        installLocation: location.trim(),
        displayIcon: icon.trim(),
        publisher: String(values.Publisher ?? '').trim(),
        installDate: String(values.InstallDate ?? '').trim(),
        uninstallString: String(values.UninstallString ?? '').trim(),
        regKey: key,
      });
    }
  }
  // Prefer the newest declared version, then per-user installs over machine-wide.
  hits.sort((a, b) => compareSemver(b.version, a.version) || (a.hive === 'HKCU' ? -1 : 1));
  return hits;
}

function scanFolders() {
  const found = [];
  for (const root of programRoots()) {
    for (const sub of SUBDIRS) {
      const dir = path.join(root, ...sub);
      for (const exe of EXE_NAMES) {
        const candidate = path.join(dir, exe);
        if (!/\.exe$/i.test(candidate)) continue;
        try {
          const st = fs.statSync(candidate);
          if (st.isFile()) found.push({ exePath: candidate, dir, sizeMb: Math.round((st.size / 1024 / 1024) * 10) / 10 });
        } catch { /* not here */ }
      }
    }
  }
  return found;
}

async function scanProcesses() {
  const script = psLines([
    '$out=@()',
    "Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match 'Novus' } | ForEach-Object {",
    "$pp=''",
    'try { $pp=$_.Path } catch { $pp=\'\' }',
    "$out += ('{0}|{1}|{2}|{3}' -f $_.Id, $_.ProcessName, [math]::Round($_.WorkingSet64/1MB,1), $pp)",
    '}',
    '$out -join [Environment]::NewLine',
  ]);
  const res = await runPowerShell(script, 10000);
  const rows = res.stdout.split(/\r?\n/).filter((line) => line.includes('|')).map((line) => {
    const [pid, name, ws, exePath] = line.split('|');
    return { pid: Number(pid) || 0, name: name.trim(), memoryMb: Number(ws) || 0, path: exePath.trim() };
  });
  const mine = rows.filter((row) => NAME_RE.test(row.name) || NAME_RE.test(row.path));
  return {
    running: mine.length > 0,
    count: mine.length,
    totalMemoryMb: Math.round(mine.reduce((sum, row) => sum + row.memoryMb, 0)),
    pids: mine.map((row) => row.pid),
    mainPid: mine.length ? Math.min(...mine.map((row) => row.pid)) : 0,
    rows: mine.slice(0, 8),
  };
}

function findSource(extraDirs = []) {
  for (const dir of [...extraDirs, ...SOURCE_HINTS]) {
    if (!dir) continue;
    const pkg = path.join(dir, 'package.json');
    try {
      const raw = JSON.parse(fs.readFileSync(pkg, 'utf8'));
      if (!NAME_RE.test(`${raw.productName ?? ''} ${raw.name ?? ''}`)) continue;
      return {
        found: true,
        path: dir,
        name: raw.productName || raw.name,
        version: String(raw.version ?? ''),
        appId: raw.build?.appId ?? '',
        scripts: Object.keys(raw.scripts ?? {}).slice(0, 12),
      };
    } catch { /* no package.json there */ }
  }
  return { found: false, path: '', version: '' };
}

/** `1.2.3` <-> `1.10.0` aware comparison; returns >0 when a is newer. */
function compareSemver(a, b) {
  const parts = (v) => String(v || '').replace(/^v/i, '').split(/[.\-+]/).slice(0, 4)
    .map((seg) => (/^\d+$/.test(seg) ? Number(seg) : 0));
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve({ timedOut: true }), ms)),
  ]);
}

/** Best-effort read of the published update manifest (offline-safe). */
async function checkUpdate(installedVersion) {
  const ready = typeof app?.isReady === 'function' ? app.isReady() : true;
  if (!ready) return { ok: false, reason: 'not-ready' };
  if (typeof net?.fetch !== 'function') return { ok: false, reason: 'no-fetch' };
  let res;
  try {
    res = await withTimeout(net.fetch(CHANNELS.manifest), 7000);
  } catch (err) {
    return { ok: false, reason: 'network', detail: err.message };
  }
  if (!res || res.timedOut) return { ok: false, reason: 'timeout' };
  if (!res.ok) return { ok: false, reason: 'http', status: res.status };
  let json;
  try {
    json = await res.json();
  } catch {
    return { ok: false, reason: 'bad-json' };
  }
  const stable = String(json.version ?? '').trim();
  const early = String(json.early?.version ?? '').trim();
  const best = compareSemver(early, stable) > 0 ? early : stable;
  const block = compareSemver(early, stable) > 0 ? (json.early ?? {}) : json;
  return {
    ok: true,
    stable,
    early,
    latest: best,
    ahead: Boolean(installedVersion) && compareSemver(best, installedVersion) > 0,
    channel: compareSemver(early, stable) > 0 ? 'early' : 'stable',
    minVersion: String(json.minVersion ?? '').trim(),
    downloadUrl: String(block.downloadUrl ?? json.downloadUrl ?? CHANNELS.releases),
    sizeBytes: Number(block.sizeBytes ?? json.sizeBytes ?? 0) || 0,
    notes: String(block.notes ?? json.notes ?? '').slice(0, 400),
    generatedAt: String(json.generatedAt ?? ''),
  };
}

/**
 * Full picture of the Novus Stream install on this machine.
 * @param {{force?: boolean, sourceDirs?: string[]}} options
 */
async function detectNovusStream(options = {}) {
  const { force = false, sourceDirs = [] } = options;
  if (!force && cache && Date.now() - cacheAt < CACHE_MS) return cache;
  if (!force && pending) return pending;

  pending = (async () => {
    const evidence = [];
    const [registry, folders, processes] = await Promise.all([
      scanRegistry().catch(() => []),
      Promise.resolve().then(scanFolders).catch(() => []),
      scanProcesses().catch(() => ({ running: false, count: 0, totalMemoryMb: 0, pids: [], mainPid: 0, rows: [] })),
    ]);

    const entry = registry[0] ?? null;
    if (entry) evidence.push(`registry:${entry.hive}\\${entry.key.split('\\').slice(-1)[0]}`);

    // Resolve the executable: registry hints first, then the folder sweep.
    let exePath = '';
    let installDir = '';
    const fromIcon = entry?.displayIcon
      ? entry.displayIcon.replace(/",?\s*\d+\s*$/, '').replace(/^"|"$/g, '').trim()
      : '';
    const iconDir = fromIcon && path.isAbsolute(fromIcon) ? path.dirname(fromIcon) : '';
    if (iconDir && fs.existsSync(iconDir)) {
      installDir = iconDir;
      const pick = EXE_NAMES.find((exe) => fs.existsSync(path.join(iconDir, exe)));
      if (pick) exePath = path.join(iconDir, pick);
      else {
        try {
          const any = fs.readdirSync(iconDir).find((file) => /\.exe$/i.test(file) && !/uninstall/i.test(file));
          if (any) exePath = path.join(iconDir, any);
        } catch { /* ignore */ }
      }
    }
    if (!exePath && entry?.installLocation && fs.existsSync(entry.installLocation)) {
      installDir = entry.installLocation;
      const pick = EXE_NAMES.find((exe) => fs.existsSync(path.join(installDir, exe)));
      if (pick) exePath = path.join(installDir, pick);
    }
    if (!exePath && folders.length) {
      exePath = folders[0].exePath;
      installDir = folders[0].dir;
    }
    if (!exePath && processes.rows.some((row) => row.path && NAME_RE.test(row.path))) {
      exePath = processes.rows.find((row) => row.path && NAME_RE.test(row.path)).path;
      installDir = path.dirname(exePath);
    }
    if (exePath) evidence.push(`file:${exePath}`);
    if (processes.running) evidence.push(`process:${processes.count}`);

    let version = String(entry?.version ?? '').trim();
    let versionSource = version ? 'registry' : '';
    let file = null;
    if (exePath) {
      file = await fileVersion(exePath);
      if (file?.productVersion && !version) {
        version = file.productVersion;
        versionSource = 'file';
      } else if (file?.productVersion && version && version !== file.productVersion) {
        versionSource = 'registry';
        evidence.push(`file-version:${file.productVersion}`);
      } else if (file?.productVersion && !versionSource) {
        versionSource = 'file';
      }
    }

    let sizeMb = folders.find((row) => row.exePath === exePath)?.sizeMb ?? 0;
    if (!sizeMb && exePath) {
      try {
        sizeMb = Math.round((fs.statSync(exePath).size / 1024 / 1024) * 10) / 10;
      } catch { /* ignore */ }
    }

    const source = findSource(sourceDirs);
    if (source.found) evidence.push(`source:${source.version}`);

    const result = {
      label: APP_LABEL,
      installed: Boolean(exePath) || Boolean(entry),
      runnable: Boolean(exePath) && fs.existsSync(exePath),
      version,
      versionSource,
      fileVersion: file?.fileVersion ?? '',
      publisher: entry?.publisher || file?.company || 'Novus',
      installDir,
      exePath,
      sizeMb,
      uninstallString: entry?.uninstallString ?? '',
      regKey: entry?.regKey ?? '',
      installDate: entry?.installDate ?? '',
      running: processes.running,
      processes: processes,
      source,
      channels: { ...CHANNELS },
      update: null,
      evidence,
      detectedAt: Date.now(),
    };
    cache = result;
    cacheAt = Date.now();
    return result;
  })().finally(() => { pending = null; });

  return pending;
}

/** Start Novus Stream, or focus it through the app's own single-instance lock. */
async function launch(args = []) {
  const info = await detectNovusStream();
  if (!info.runnable) return { ok: false, error: 'exe-not-found', info };
  try {
    const child = spawn(info.exePath, Array.isArray(args) ? args : [], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    cache = null;
    return { ok: true, pid: child.pid };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** Bring an existing window to the front (best effort, no native module). */
async function focus() {
  const info = await detectNovusStream();
  const pids = info.processes?.pids ?? [];
  if (!pids.length) return { ok: false, reason: 'not-running' };
  for (const pid of pids) {
    const script = [
      'Add-Type -AssemblyName Microsoft.VisualBasic',
      `try { [Microsoft.VisualBasic.Interaction]::AppActivate(${Number(pid)}); 'OK' } catch { 'NO' }`,
    ].join('; ');
    const res = await runPowerShell(script, 6000);
    if (res.stdout.includes('OK')) return { ok: true, pid };
  }
  return { ok: false, reason: 'no-window' };
}

/** Restart = close politely, then start again. Only the app's own process. */
async function restart() {
  const info = await detectNovusStream();
  const pids = (info.processes?.pids ?? []).join(',');
  if (pids) await runPowerShell(`Stop-Process -Id ${pids} -Force -ErrorAction SilentlyContinue`, 8000);
  cache = null;
  return launch();
}

function resetCache() {
  cache = null;
  cacheAt = 0;
}

module.exports = {
  APP_LABEL,
  CHANNELS,
  detectNovusStream,
  launch,
  focus,
  restart,
  checkUpdate,
  compareSemver,
  resetCache,
};
