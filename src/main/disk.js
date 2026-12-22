'use strict';

/**
 * Disk space map (0.6.0, redesigned for 1.1.0). Read-only: lists fixed drives and measures folder
 * sizes so the renderer can draw a treemap. Reparse points (symlinks / junctions) are never
 * followed, which rules out the classic `Application Data` self-loop. Every scan has a time and
 * entry budget; whatever could not be measured is flagged `partial` instead of silently showing
 * 0 bytes.
 *
 * The 1.1.0 pass added the rest of the map (madde 10): a shared budgeted walker, a file-type
 * breakdown, the biggest single files, copy candidates, empty folders, recent writes, the known
 * system space eaters, per-user totals, snapshot diffs and an export. Nothing in this file ever
 * writes to the measured tree — the only thing it persists is its own snapshot history in the
 * profile, and the only file it can create is the report the user explicitly saves.
 */

const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

/* Loaded on call rather than at require time: everything except the snapshot history works without
   Electron, which keeps the analysis functions reachable from a plain `node` scratch run. */
const profileStore = () => require('./store');

const DEFAULT_BUDGET_MS = 9000;
const DEFAULT_MAX_ENTRIES = 200000;
const CONCURRENCY = 6;

/* Snapshot history (feature: "nedir büyüdü?"). Only the top children of one root are kept, so eight
   of them can never bloat the settings file. */
const SNAPSHOT_KEEP = 8;
const SNAPSHOT_CHILDREN = 120;
const SNAPSHOT_MIN_GAP_MS = 60_000;

/* Copy detection bounds. Everything here is measured, never deleted. */
const DUP_MIN_BYTES = 8 * 1024 * 1024;
const DUP_WINDOW = 64 * 1024;
const DUP_FULL_HASH_LIMIT = 512 * 1024 * 1024;

function runPowerShell(script, timeout = 15000) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, encoding: 'utf8', timeout }, (err, stdout) => {
      resolve({ text: (stdout || '').trim(), failed: Boolean(err) });
    });
  });
}

/** Fixed local drives with size usage. Falls back to statfs when CIM is unavailable. */
async function listDrives() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    "$rows=@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { [pscustomobject]@{ letter=$_.DeviceID; label=[string]$_.VolumeName; fs=[string]$_.FileSystem; total=[double]$_.Size; free=[double]$_.FreeSpace } })",
    'ConvertTo-Json -InputObject $rows -Compress',
  ].join('\n');
  const res = await runPowerShell(script);
  let rows = [];
  try {
    const parsed = JSON.parse(res.text || '[]');
    rows = (Array.isArray(parsed) ? parsed : parsed ? [parsed] : [])
      .map((row) => {
        const total = Number(row.total) || 0;
        const free = Number(row.free) || 0;
        return {
          letter: String(row.letter || '').toUpperCase(),
          label: String(row.label || ''),
          fs: String(row.fs || ''),
          total,
          free,
          used: Math.max(0, total - free),
          percent: total ? Math.round(((total - free) / total) * 100) : 0,
        };
      })
      .filter((drive) => /^[A-Z]:$/.test(drive.letter));
  } catch {
    rows = [];
  }
  if (!rows.length) {
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
      try {
        const st = await fsp.statfs(`${letter}:\\`);
        const total = st.blocks * st.bsize;
        const free = st.bavail * st.bsize;
        rows.push({
          letter: `${letter}:`,
          label: '',
          fs: '',
          total,
          free,
          used: Math.max(0, total - free),
          percent: total ? Math.round(((total - free) / total) * 100) : 0,
        });
      } catch { /* not mounted */ }
    }
  }
  return rows;
}

const isReparse = (entry) => entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory());

/** `C:\Users\x\AppData` -> `AppData`; a drive root keeps its letter. */
const baseName = (folder) => path.basename(folder) || folder;

/* ---------------------------------------------------------------- types */

/**
 * File-type buckets for the category heat map. `key` is what the UI translates (`disk.cat.<key>`),
 * so adding a bucket here is enough for the map, the legend and the filter to learn about it.
 */
const CATEGORIES = [
  { key: 'video', exts: ['mp4', 'mkv', 'avi', 'mov', 'webm', 'm4v', 'flv', 'wmv', 'ts', 'mpg', 'mpeg', '3gp', 'vob', 'ogv'] },
  { key: 'audio', exts: ['mp3', 'flac', 'wav', 'ogg', 'm4a', 'aac', 'opus', 'wma', 'aiff', 'alac', 'mid', 'midi', 'amr'] },
  { key: 'image', exts: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'svg', 'ico', 'heic', 'avif', 'psd', 'cr2', 'nef', 'raw'] },
  { key: 'archive', exts: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'zst', 'iso', 'cab', 'wim', 'vhd', 'vhdx', 'img'] },
  { key: 'program', exts: ['exe', 'dll', 'msi', 'appx', 'sys', 'cpl', 'ocx', 'drv', 'tlb', 'jar', 'so', 'node', 'crt'] },
  { key: 'document', exts: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'rtf', 'odt', 'ods', 'odp', 'md', 'csv', 'epub', 'one', 'vsd', 'mpp'] },
  { key: 'code', exts: ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'json', 'py', 'cs', 'cpp', 'cc', 'c', 'h', 'hpp', 'go', 'rs', 'java', 'rb', 'php', 'sh', 'ps1', 'psm1', 'sql', 'html', 'htm', 'css', 'scss', 'vue', 'svelte', 'yml', 'yaml', 'xml', 'ini', 'cfg', 'conf', 'lock', 'diff', 'patch'] },
  { key: 'font', exts: ['ttf', 'otf', 'woff', 'woff2', 'eot', 'ttc'] },
  { key: 'log', exts: ['log', 'etl', 'evtx', 'dmp', 'tmp', 'old', 'bak', 'tlog', 'trace', 'part', 'crdownload'] },
];
const CATEGORY_KEYS = CATEGORIES.map((row) => row.key);
const EXT_CATEGORY = new Map();
for (const row of CATEGORIES) for (const ext of row.exts) EXT_CATEGORY.set(ext, row.key);

/** Extension -> bucket, with `other` as the honest fallback. Directories are `dir`. */
function categoryOf(name) {
  const ext = path.extname(String(name ?? '')).slice(1).toLowerCase();
  return EXT_CATEGORY.get(ext) ?? 'other';
}

/* ---------------------------------------------------------------- walking */

/** One budget per operation; the same object is shared by every worker of that operation. */
function makeBudget({ budgetMs = DEFAULT_BUDGET_MS, maxEntries = DEFAULT_MAX_ENTRIES } = {}) {
  const started = Date.now();
  return {
    entries: Math.max(1000, Math.min(Number(maxEntries) || DEFAULT_MAX_ENTRIES, 1000000)),
    deadline: started + Math.max(500, Math.min(Number(budgetMs) || DEFAULT_BUDGET_MS, 60000)),
    started,
    truncated: false,
  };
}

/** Reject anything that is not an existing absolute directory, so a bad path never reaches the walker. */
async function requireFolder(target) {
  if (typeof target !== 'string' || !target.trim()) return { error: 'Klasör yolu gerekli.' };
  if (!path.isAbsolute(target)) return { error: 'Mutlak bir klasör yolu gerekli.' };
  const root = path.resolve(target);
  let stat;
  try {
    stat = await fsp.stat(root);
  } catch {
    return { error: 'Klasör bulunamadı.' };
  }
  if (!stat.isDirectory()) return { error: 'Bu yol bir klasör değil.' };
  return { root, stat };
}

/**
 * Budgeted depth-first walk. `onFile` sees every regular file (size + mtime), `onDir` every directory
 * that was actually read, together with how many real children it had — which is all the empty-folder
 * and recent-file features need. A folder that cannot be read is simply skipped, so `truncated` means
 * "the budget ran out", never "something was wrong with the disk".
 */
async function walk(root, budget, { onFile, onDir } = {}) {
  let files = 0;
  let dirs = 0;
  const stack = [root];
  while (stack.length) {
    if (budget.entries <= 0 || Date.now() > budget.deadline) {
      budget.truncated = true;
      break;
    }
    const dir = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    const real = entries.filter((entry) => !isReparse(entry));
    dirs += 1;
    if (onDir) {
      try {
        await onDir({ path: dir, name: baseName(dir), parent: path.dirname(dir), entries: real.length });
      } catch { /* a collector never breaks the walk */ }
    }
    const pending = [];
    for (const entry of real) {
      if (budget.entries <= 0) {
        budget.truncated = true;
        break;
      }
      budget.entries -= 1;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) pending.push(full);
    }
    // Stat in chunks so one huge folder cannot flood the libuv pool.
    for (let i = 0; i < pending.length; i += 64) {
      const chunk = pending.slice(i, i + 64);
      const stats = await Promise.all(chunk.map((file) => fsp.stat(file).then((st) => st, () => null)));
      for (let index = 0; index < chunk.length; index += 1) {
        const st = stats[index];
        if (!st || !st.isFile()) continue;
        files += 1;
        if (onFile) {
          try {
            await onFile({ path: chunk[index], name: baseName(chunk[index]), dir, size: st.size, mtimeMs: st.mtimeMs });
          } catch { /* same: a collector never breaks the walk */ }
        }
      }
    }
  }
  return { files, dirs };
}

/** Recursively total one directory without ever crossing a reparse point. */
async function measureDir(root, budget) {
  let bytes = 0;
  let files = 0;
  let done = true;
  const stack = [root];
  while (stack.length) {
    if (budget.entries <= 0 || Date.now() > budget.deadline) {
      budget.truncated = true;
      done = false;
      break;
    }
    const dir = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    const pendingFiles = [];
    for (const entry of entries) {
      if (budget.entries <= 0) {
        budget.truncated = true;
        done = false;
        break;
      }
      budget.entries -= 1;
      if (isReparse(entry)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else pendingFiles.push(full);
    }
    for (let i = 0; i < pendingFiles.length; i += 64) {
      const chunk = pendingFiles.slice(i, i + 64);
      const sizes = await Promise.all(chunk.map((file) => fsp.stat(file).then((st) => st.size, () => -1)));
      for (const size of sizes) {
        if (size >= 0) {
          bytes += size;
          files += 1;
        }
      }
    }
  }
  return { bytes, files, done };
}

/** `true` when a path is only readable elevated, so the card can say so instead of showing 0 B. */
function likelyNeedsAdmin(target) {
  const text = String(target ?? '').toLowerCase();
  return text.includes('system volume information') || text.includes('serviceprofiles') || text.includes('\\$recycle.bin') || text.includes('\\windows\\');
}

/* ---------------------------------------------------------------- the map itself */

/**
 * @param {{ path: string, budgetMs?: number, maxEntries?: number, onProgress?: Function }} options
 * @returns top-level children with recursive sizes, largest first.
 */
async function scanFolder({ path: target, budgetMs = DEFAULT_BUDGET_MS, maxEntries = DEFAULT_MAX_ENTRIES, onProgress } = {}) {
  const check = await requireFolder(target);
  if (check.error) return { error: check.error };
  const root = check.root;

  const started = Date.now();
  const budget = { entries: Math.max(1000, Math.min(Number(maxEntries) || DEFAULT_MAX_ENTRIES, 1000000)), deadline: started + Math.max(500, Math.min(Number(budgetMs) || DEFAULT_BUDGET_MS, 60000)), truncated: false };

  let entries;
  try {
    entries = await fsp.readdir(root, { withFileTypes: true });
  } catch {
    return { error: 'Klasör okunamadı (izin yok).' };
  }

  const items = [];
  const looseFiles = [];
  for (const entry of entries) {
    if (isReparse(entry)) continue;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      items.push({ name: entry.name, path: full, isDir: true, size: 0, files: 0, partial: false, mtimeMs: 0, cat: 'dir' });
    } else if (entry.isFile()) {
      looseFiles.push({ entry, full });
    }
  }

  // Top-level files: size straight from stat.
  for (let i = 0; i < looseFiles.length; i += 64) {
    const chunk = looseFiles.slice(i, i + 64);
    const stats = await Promise.all(chunk.map(({ full }) => fsp.stat(full).then((st) => st, () => null)));
    chunk.forEach(({ entry, full }, index) => {
      const st = stats[index];
      if (!st) return;
      items.push({ name: entry.name, path: full, isDir: false, size: st.size, files: 0, partial: false, mtimeMs: st.mtimeMs, cat: categoryOf(entry.name) });
    });
  }

  // Folder sizes: small worker pool sharing one budget, each finished item reported as it lands.
  let cursor = 0;
  let measured = 0;
  /* Progress counts up from nothing, so the running total can never pass the real one: every item is
     reported exactly once below, files (already measured) and directories (as they finish). */
  let running = 0;
  const report = (item) => {
    if (typeof onProgress !== 'function') return;
    measured += 1;
    running += item ? item.size : 0;
    try {
      onProgress({
        path: root,
        stage: measured >= items.length ? 'done' : 'item',
        name: item?.name ?? '',
        measured,
        total: items.length,
        bytes: running,
        /* The finished row itself, so the map can grow tile by tile while the walk is still running
           instead of appearing all at once at the end. */
        item: item ? { name: item.name, path: item.path, size: item.size, isDir: item.isDir, files: item.files, partial: item.partial, mtimeMs: item.mtimeMs, cat: item.cat } : null,
        elapsedMs: Date.now() - started,
      });
    } catch { /* a listener never breaks a scan */ }
  };
  const workers = Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    for (;;) {
      const item = items[cursor];
      cursor += 1;
      if (!item) return;
      if (!item.isDir) {
        report(item);
        continue;
      }
      if (budget.entries <= 0 || Date.now() > budget.deadline) {
        budget.truncated = true;
        item.partial = true;
        report(item);
        continue;
      }
      const [measuredDir, st] = await Promise.all([
        measureDir(item.path, budget),
        fsp.stat(item.path).then((value) => value, () => null),
      ]);
      item.size = measuredDir.bytes;
      item.files = measuredDir.files;
      item.partial = !measuredDir.done;
      item.mtimeMs = st?.mtimeMs ?? 0;
      report(item);
    }
  });
  await Promise.all(workers);
  if (typeof onProgress === 'function' && measured < items.length) report(null);

  items.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name, 'tr'));
  const total = items.reduce((sum, item) => sum + item.size, 0);
  const files = items.reduce((sum, item) => sum + item.files + (item.isDir ? 0 : 1), 0);
  return {
    path: root,
    name: baseName(root),
    parent: path.dirname(root) === root ? null : path.dirname(root),
    total,
    children: items,
    files,
    dirs: items.filter((item) => item.isDir).length,
    truncated: budget.truncated,
    scannedAt: Date.now(),
    durationMs: Date.now() - started,
    budgetMs: budget.deadline - started,
  };
}

/* ---------------------------------------------------------------- new analyses */

/** Small shared tail for every analysis: the fields the cards show even when nothing was found. */
function outcome(root, budget, extra = {}) {
  return {
    path: root,
    truncated: Boolean(budget.truncated),
    durationMs: Date.now() - budget.started,
    budgetMs: budget.deadline - budget.started,
    at: Date.now(),
    ...extra,
  };
}

/**
 * Category totals for one tree. `examples` carries the largest few files of each bucket so the UI can
 * name a culprit instead of only pointing at a colour.
 */
async function typeBreakdown({ path: target, budgetMs = 12000, maxEntries = DEFAULT_MAX_ENTRIES, minBytes = 0 } = {}) {
  const check = await requireFolder(target);
  if (check.error) return { error: check.error };
  const budget = makeBudget({ budgetMs, maxEntries });
  const floor = Number(minBytes) > 0 ? Number(minBytes) : 0;
  const buckets = new Map();
  let total = 0;
  let files = 0;
  await walk(check.root, budget, {
    onFile: (row) => {
      if (row.size < floor) return;
      const key = categoryOf(row.name);
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { key, bytes: 0, files: 0, examples: [] };
        buckets.set(key, bucket);
      }
      bucket.bytes += row.size;
      bucket.files += 1;
      total += row.size;
      files += 1;
      if (bucket.examples.length < 8) bucket.examples.push({ name: row.name, path: row.path, size: row.size, mtimeMs: row.mtimeMs });
    },
  });
  const rows = [...buckets.values()]
    .map((bucket) => ({
      key: bucket.key,
      bytes: bucket.bytes,
      files: bucket.files,
      /* A bucket that is not empty never reads as "0%" in the legend. */
      share: total ? Math.max(0.1, Math.round((bucket.bytes / total) * 1000) / 10) : 0,
      examples: bucket.examples.sort((a, b) => b.size - a.size).slice(0, 4),
    }))
    .sort((a, b) => b.bytes - a.bytes);
  return outcome(check.root, budget, { rows, total, files });
}

/** Keep the `limit` heaviest rows without holding the whole tree in memory. */
function topKeeper(limit, pick) {
  const cap = Math.max(limit * 4, 40);
  const rows = [];
  return {
    add(row) {
      rows.push(row);
      if (rows.length >= cap) {
        rows.sort((a, b) => pick(b) - pick(a));
        rows.length = limit;
      }
    },
    list() {
      return rows.sort((a, b) => pick(b) - pick(a)).slice(0, limit);
    },
  };
}

/** The biggest single files in a tree, not the biggest folders. */
async function largestFiles({ path: target, limit = 25, minBytes = 1, budgetMs = 12000, maxEntries = DEFAULT_MAX_ENTRIES } = {}) {
  const check = await requireFolder(target);
  if (check.error) return { error: check.error };
  const budget = makeBudget({ budgetMs, maxEntries });
  const cap = Math.max(1, Math.min(Number(limit) || 25, 200));
  const floor = Number(minBytes) > 0 ? Number(minBytes) : 1;
  const keeper = topKeeper(cap, (row) => row.size);
  let seen = 0;
  await walk(check.root, budget, {
    onFile: (row) => {
      if (row.size < floor) return;
      seen += 1;
      keeper.add({ ...row, cat: categoryOf(row.name), days: Math.max(0, Math.round((Date.now() - row.mtimeMs) / 86_400_000)) });
    },
  });
  const rows = keeper.list();
  return outcome(check.root, budget, { rows, total: rows.reduce((sum, row) => sum + row.size, 0), seen });
}

/** Head + tail + length fingerprint: cheap, and enough to name a copy candidate. */
async function fingerprint(file, size) {
  let handle;
  try {
    handle = await fsp.open(file, 'r');
    const head = Buffer.alloc(Math.min(DUP_WINDOW, size));
    await handle.read(head, 0, head.length, 0);
    const hash = crypto.createHash('sha256');
    hash.update(head);
    if (size > head.length) {
      const from = Math.max(head.length, size - DUP_WINDOW);
      const tail = Buffer.alloc(size - from);
      await handle.read(tail, 0, tail.length, from);
      hash.update(tail);
    }
    hash.update(String(size));
    return hash.digest('hex');
  } catch {
    return '';
  } finally {
    await handle?.close().catch(() => {});
  }
}

/** Whole-file hash, only for the handful of groups the user is actually shown. */
async function fullHash(file) {
  let handle;
  try {
    handle = await fsp.open(file, 'r');
    const hash = crypto.createHash('sha256');
    const buffer = Buffer.alloc(1024 * 1024);
    let position = 0;
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (!bytesRead) break;
      position += bytesRead;
      hash.update(buffer.subarray(0, bytesRead));
      if (position > DUP_FULL_HASH_LIMIT) return '';
    }
    return hash.digest('hex');
  } catch {
    return '';
  } finally {
    await handle?.close().catch(() => {});
  }
}

/**
 * Copy candidates: files with the same length, then the same head + tail fingerprint, then (when the
 * group is small enough to afford it) the same whole-file hash. Read-only on purpose — the page lists
 * them and hands the deleting over to the person reading it.
 */
async function findDuplicates({ path: target, minBytes = DUP_MIN_BYTES, limit = 10, budgetMs = 15000, maxEntries = DEFAULT_MAX_ENTRIES } = {}) {
  const check = await requireFolder(target);
  if (check.error) return { error: check.error };
  const budget = makeBudget({ budgetMs, maxEntries });
  const floor = Number(minBytes) > 0 ? Number(minBytes) : DUP_MIN_BYTES;
  const bySize = new Map();
  const perSizeCap = 24;
  await walk(check.root, budget, {
    onFile: (row) => {
      if (row.size < floor) return;
      const list = bySize.get(row.size);
      if (!list) bySize.set(row.size, [row]);
      else if (list.length < perSizeCap) list.push(row);
      else list.overflow = true;
    },
  });

  const candidates = [...bySize.entries()].filter(([size, list]) => list.length >= 2 && size >= floor).sort((a, b) => b[0] - a[0]).slice(0, 400);
  const groups = [];
  for (const [size, list] of candidates) {
    if (Date.now() > budget.deadline) {
      budget.truncated = true;
      break;
    }
    const prints = new Map();
    for (const row of list) {
      const print = await fingerprint(row.path, size);
      if (!print) continue;
      const bucket = prints.get(print);
      if (bucket) bucket.push(row);
      else prints.set(print, [row]);
    }
    for (const bucket of prints.values()) {
      if (bucket.length < 2) continue;
      let exact = false;
      if (size <= DUP_FULL_HASH_LIMIT && bucket.length <= 8 && Date.now() < budget.deadline - 400) {
        const hashes = await Promise.all(bucket.map((row) => fullHash(row.path)));
        exact = hashes.every((value) => value) && new Set(hashes).size === 1;
      }
      groups.push({
        size,
        count: bucket.length,
        wasted: size * (bucket.length - 1),
        exact,
        state: exact ? 'exact' : 'probable',
        cat: categoryOf(bucket[0].name),
        files: bucket.map((row) => ({ name: row.name, path: row.path, dir: row.dir, mtimeMs: row.mtimeMs })),
      });
    }
  }
  groups.sort((a, b) => b.wasted - a.wasted);
  const shown = groups.slice(0, Math.max(1, Math.min(Number(limit) || 10, 60)));
  return outcome(check.root, budget, {
    rows: shown,
    groups: groups.length,
    wasted: groups.reduce((sum, group) => sum + group.wasted, 0),
    scannedFiles: [...bySize.values()].reduce((sum, list) => sum + list.length, 0),
  });
}

/** Folders that hold nothing at all — the clutter a tree map can never show. */
async function emptyFolders({ path: target, limit = 80, budgetMs = 10000, maxEntries = DEFAULT_MAX_ENTRIES } = {}) {
  const check = await requireFolder(target);
  if (check.error) return { error: check.error };
  const budget = makeBudget({ budgetMs, maxEntries });
  const cap = Math.max(1, Math.min(Number(limit) || 80, 500));
  const rows = [];
  let extra = 0;
  await walk(check.root, budget, {
    onDir: (row) => {
      if (row.path === check.root || row.entries > 0) return;
      if (rows.length < cap) rows.push({ name: row.name, path: row.path, parent: row.parent });
      else extra += 1;
    },
  });
  return outcome(check.root, budget, { rows, count: rows.length, extra });
}

/** Recently written files, newest first: "what has been eating my disk this week?" */
async function recentFiles({ path: target, days = 14, limit = 40, budgetMs = 12000, maxEntries = DEFAULT_MAX_ENTRIES } = {}) {
  const check = await requireFolder(target);
  if (check.error) return { error: check.error };
  const window = Math.max(1, Math.min(Number(days) || 14, 365));
  const budget = makeBudget({ budgetMs, maxEntries });
  const cap = Math.max(1, Math.min(Number(limit) || 40, 300));
  const since = Date.now() - window * 86_400_000;
  const keeper = topKeeper(cap, (row) => row.mtimeMs);
  let touched = 0;
  await walk(check.root, budget, {
    onFile: (row) => {
      if (!row.mtimeMs || row.mtimeMs < since) return;
      touched += 1;
      keeper.add({ ...row, cat: categoryOf(row.name), hours: Math.max(0, Math.round((Date.now() - row.mtimeMs) / 3_600_000)) });
    },
  });
  const rows = keeper.list();
  return outcome(check.root, budget, { rows, days: window, since, touched, total: rows.reduce((sum, row) => sum + row.size, 0) });
}

/* ---------------------------------------------------------------- system eaters */

const HOGS = [
  { key: 'hiberfil', kind: 'file', path: '%SystemDrive%\\hiberfil.sys', repairId: '', admin: true, tipKey: 'tip.hiberfil' },
  { key: 'pagefile', kind: 'file', path: '%SystemDrive%\\pagefile.sys', repairId: '', admin: true, tipKey: 'tip.pagefile' },
  { key: 'swapfile', kind: 'file', path: '%SystemDrive%\\swapfile.sys', repairId: '', admin: true, tipKey: 'tip.swapfile' },
  { key: 'memorydump', kind: 'file', path: '%SystemRoot%\\MEMORY.DMP', repairId: 'recycle-force', admin: true, tipKey: 'tip.memorydump' },
  { key: 'winsxs', kind: 'dir', path: '%SystemRoot%\\WinSxS', repairId: 'component-store', admin: true, tipKey: 'tip.winsxs' },
  { key: 'installer', kind: 'dir', path: '%SystemRoot%\\Installer', repairId: 'driver-store', admin: true, tipKey: 'tip.installer' },
  { key: 'wu-download', kind: 'dir', path: '%SystemRoot%\\SoftwareDistribution\\Download', repairId: 'wu-cache', admin: true, tipKey: 'tip.wu' },
  { key: 'wu-datastore', kind: 'dir', path: '%SystemRoot%\\SoftwareDistribution\\DataStore', repairId: 'wu-components', admin: true, tipKey: 'tip.wuds' },
  { key: 'delivery', kind: 'dir', path: '%SystemRoot%\\ServiceProfiles\\NetworkService\\AppData\\Local\\Microsoft\\Windows\\DeliveryOptimization\\Cache', repairId: 'bits-clean', admin: true, tipKey: 'tip.delivery' },
  { key: 'temp', kind: 'dir', path: '%TEMP%', repairId: 'temp-clean', admin: false, tipKey: 'tip.temp' },
  { key: 'prefetch', kind: 'dir', path: '%SystemRoot%\\Prefetch', repairId: 'prefetch-clean', admin: true, tipKey: 'tip.prefetch' },
  { key: 'recycle', kind: 'dir', path: '%SystemDrive%\\$Recycle.Bin', repairId: 'recycle-force', admin: true, tipKey: 'tip.recycle' },
  { key: 'thumbnails', kind: 'dir', path: '%LOCALAPPDATA%\\Microsoft\\Windows\\Explorer', repairId: 'thumbnail-cache', admin: false, tipKey: 'tip.thumbs' },
  { key: 'crashdumps', kind: 'dir', path: '%LOCALAPPDATA%\\CrashDumps', repairId: 'temp-clean', admin: false, tipKey: 'tip.crash' },
  { key: 'minidump', kind: 'dir', path: '%SystemRoot%\\Minidump', repairId: 'recycle-force', admin: true, tipKey: 'tip.minidump' },
  { key: 'windowsold', kind: 'dir', path: '%SystemDrive%\\Windows.old', repairId: 'disk-space-report', admin: true, tipKey: 'tip.windowsold' },
  { key: 'chrome-cache', kind: 'dir', path: '%LOCALAPPDATA%\\Google\\Chrome\\User Data\\Default\\Cache', repairId: '', admin: false, tipKey: 'tip.chrome' },
  { key: 'edge-cache', kind: 'dir', path: '%LOCALAPPDATA%\\Microsoft\\Edge\\User Data\\Default\\Cache', repairId: '', admin: false, tipKey: 'tip.edge' },
  { key: 'discord-cache', kind: 'dir', path: '%APPDATA%\\Discord\\Cache', repairId: '', admin: false, tipKey: 'tip.discord' },
  { key: 'svi', kind: 'dir', path: '%SystemDrive%\\System Volume Information', repairId: 'chkdsk-scan', admin: true, tipKey: 'tip.svi' },
];

const expandEnv = (value) => String(value).replace(/%([A-Za-z0-9_.]+)%/g, (match, name) => process.env[name] ?? match);

/* Entries one system eater may cost before it is reported `partial`. */
const HOG_ENTRY_SLICE = 60000;

/**
 * The places Windows is known to grow without anyone asking. Every row says whether it exists, how big
 * it is, whether reading it needed admin, and which Onar repair knows how to shrink it.
 *
 * The budget is shared, but never *consumed* in list order. One WinSxS walk can eat twelve seconds on a
 * real machine, and when that happens the honest answer for the fifteen rows behind it is `skipped` — not
 * the `0 B / yok` a plain loop would print. So files are stat'd first (they cost nothing), then every
 * directory gets an equal slice of whatever time is left, and a row that ran out of slice reports `partial`.
 */
async function systemHogs({ budgetMs = 12000, driveRoots = [] } = {}) {
  const budget = makeBudget({ budgetMs, maxEntries: DEFAULT_MAX_ENTRIES });
  const row = (hog) => ({
    key: hog.key,
    kind: hog.kind,
    path: expandEnv(hog.path),
    admin: Boolean(hog.admin),
    repairId: hog.repairId || '',
    tipKey: hog.tipKey,
    bytes: 0,
    files: 0,
    exists: false,
    unreadable: false,
    partial: false,
    /* ok | partial | missing | locked | skipped — `skipped` means "we never got to it", which the card
       must never render as "this folder is empty". */
    state: 'skipped',
  });
  const rows = HOGS.map(row);
  for (const letter of driveRoots.slice(0, 4)) {
    const target = path.join(`${letter}\\`, '$Recycle.Bin');
    if (rows.some((existing) => existing.path.toLowerCase() === target.toLowerCase())) continue;
    rows.push(row({ key: `recycle-${String(letter).replace(':', '')}`, kind: 'dir', path: target, repairId: 'recycle-force', admin: true, tipKey: 'tip.recycle' }));
  }

  for (const item of rows) {
    if (item.kind !== 'file') continue;
    if (item.path.includes('%')) continue; // the variable this Windows build does not define
    budget.entries -= 1;
    try {
      const st = await fsp.stat(item.path);
      item.exists = st.isFile();
      item.bytes = st.isFile() ? st.size : 0;
      item.files = st.isFile() ? 1 : 0;
      item.state = 'ok';
    } catch (err) {
      const locked = err?.code === 'EACCES' || err?.code === 'EPERM';
      item.exists = false;
      item.unreadable = locked;
      item.state = locked ? 'locked' : 'missing';
    }
  }

  const dirs = rows.filter((item) => item.kind === 'dir');
  for (let index = 0; index < dirs.length; index += 1) {
    const item = dirs[index];
    if (item.path.includes('%')) continue;
    const leftMs = budget.deadline - Date.now();
    if (leftMs <= 0) {
      budget.truncated = true;
      continue;
    }
    const remaining = dirs.length - index;
    /* The wall clock is what this pass shares; each row only carries its own entry cap. A tree like
       WinSxS has more children in its root alone than a fair split of a global allowance, and walking
       to that limit reports 0 bytes for a folder everyone knows is huge. */
    const slice = { entries: HOG_ENTRY_SLICE, deadline: Date.now() + Math.max(500, Math.floor(leftMs / remaining)), truncated: false };
    try {
      const st = await fsp.stat(item.path);
      item.exists = st.isDirectory();
      if (!item.exists) {
        item.state = 'missing';
        continue;
      }
      /* measureDir treats "cannot read" and "nothing inside" the same way on purpose; probing once here is
         what lets the card say "elevated needed" instead of "0 B". */
      try {
        await fsp.readdir(item.path);
      } catch {
        item.unreadable = true;
        item.state = 'locked';
        continue;
      }
      const measured = await measureDir(item.path, slice);
      item.bytes = measured.bytes;
      item.files = measured.files;
      item.partial = !measured.done;
      item.state = measured.done ? 'ok' : 'partial';
    } catch (err) {
      /* System Volume Information answers ACCESS_DENIED to a stat, which is "locked", not "absent". */
      const denied = err?.code === 'EACCES' || err?.code === 'EPERM';
      item.exists = denied;
      item.unreadable = denied;
      item.state = denied ? 'locked' : 'missing';
    } finally {
      if (slice.truncated) budget.truncated = true;
    }
  }

  rows.sort((a, b) => b.bytes - a.bytes);
  return outcome('', budget, {
    rows,
    total: rows.reduce((sum, item) => sum + item.bytes, 0),
    present: rows.filter((item) => item.exists && item.bytes > 0).length,
    skipped: rows.filter((item) => item.state === 'skipped').length,
    keys: HOGS.map((hog) => hog.key),
  });
}

/** Per-user totals on the system drive, so a shared machine shows who is holding the space. */
async function userProfiles({ budgetMs = 12000 } = {}) {
  const root = path.join(process.env.SystemDrive || 'C:', 'Users');
  const scan = await scanFolder({ path: root, budgetMs });
  if (scan.error) return scan;
  const rows = scan.children
    .filter((item) => item.isDir && !/^(default|public|all apps)/i.test(item.name))
    .map((item) => ({ name: item.name, path: item.path, bytes: item.size, files: item.files, partial: item.partial }));
  return {
    path: root,
    rows,
    total: rows.reduce((sum, row) => sum + row.bytes, 0),
    truncated: scan.truncated,
    durationMs: scan.durationMs,
    at: scan.scannedAt,
  };
}

/* ---------------------------------------------------------------- snapshots */

const rootKey = (value) => String(value ?? '').toLowerCase().replace(/[\\/]+$/, '');

function snapshotRow(scan) {
  return {
    root: String(scan.path ?? ''),
    at: Number(scan.scannedAt) || Date.now(),
    total: Number(scan.total) || 0,
    truncated: Boolean(scan.truncated),
    children: (scan.children ?? [])
      .slice(0, SNAPSHOT_CHILDREN)
      .map((item) => ({ name: String(item.name ?? ''), bytes: Number(item.size) || 0, isDir: Boolean(item.isDir) })),
  };
}

/** The list the UI shows, newest first, always plain JSON the settings file can hold. */
function snapshots() {
  const doc = profileStore().get();
  return (Array.isArray(doc.diskSnapshots) ? doc.diskSnapshots : [])
    .filter((row) => row && typeof row.root === 'string')
    .map((row) => ({
      root: row.root,
      at: Number(row.at) || 0,
      total: Number(row.total) || 0,
      truncated: Boolean(row.truncated),
      children: (Array.isArray(row.children) ? row.children : []).slice(0, SNAPSHOT_CHILDREN),
    }));
}

/**
 * Remember a finished scan so the next one can be compared with it. Throttled per root: clicking
 * through a tree must not turn every folder visit into a profile write.
 */
function recordScan(scan) {
  if (!scan || scan.error || !scan.path) return { saved: false, reason: 'scan' };
  const key = rootKey(scan.path);
  const list = snapshots();
  const last = list.find((row) => rootKey(row.root) === key);
  if (last && Date.now() - (Number(last.at) || 0) < SNAPSHOT_MIN_GAP_MS) return { saved: false, reason: 'recent', at: last.at };
  const row = snapshotRow(scan);
  profileStore().update((doc) => {
    doc.diskSnapshots = [row, ...list.filter((item) => rootKey(item.root) !== key)].slice(0, SNAPSHOT_KEEP);
  });
  return { saved: true, at: row.at, kept: Math.min(SNAPSHOT_KEEP, list.length + 1) };
}

/** What changed in this folder since the previous visit: the growth question the map could not answer. */
function diffScan(scan) {
  if (!scan || scan.error || !scan.path) return { error: 'Önce bir klasör taranmalı.' };
  const key = rootKey(scan.path);
  const here = Number(scan.scannedAt) || Date.now();
  const previous = snapshots().filter((row) => rootKey(row.root) === key && Number(row.at) < here).sort((a, b) => b.at - a.at)[0];
  if (!previous) return { root: scan.path, rows: [], baseline: null, first: true };
  const before = new Map((previous.children ?? []).map((row) => [String(row.name).toLowerCase(), Number(row.bytes) || 0]));
  const after = new Map((scan.children ?? []).map((item) => [String(item.name).toLowerCase(), Number(item.size) || 0]));
  const names = new Set([...before.keys(), ...after.keys()]);
  const rows = [...names].map((name) => {
    const oldBytes = before.get(name) ?? 0;
    const newBytes = after.get(name) ?? 0;
    const delta = newBytes - oldBytes;
    return {
      name,
      before: oldBytes,
      after: newBytes,
      delta,
      pct: oldBytes ? Math.round((delta / oldBytes) * 1000) / 10 : (newBytes ? 100 : 0),
      gone: newBytes === 0,
      fresh: oldBytes === 0,
    };
  }).filter((row) => row.delta !== 0).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 60);
  return {
    root: scan.path,
    baseline: { at: previous.at, total: previous.total, truncated: previous.truncated },
    rows,
    totalBefore: Number(previous.total) || 0,
    totalAfter: Number(scan.total) || 0,
    delta: (Number(scan.total) || 0) - (Number(previous.total) || 0),
    first: false,
  };
}

function clearSnapshots() {
  profileStore().update((doc) => {
    doc.diskSnapshots = [];
  });
  return { cleared: true };
}

/* ---------------------------------------------------------------- export */

const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",;\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * The current map as a file the user can keep. `csv` opens in Excel, `json` is the raw scan, which is
 * also what a bug report needs. Nothing here touches the measured tree; the target is chosen by the
 * save dialog in src/main/ipc.js.
 */
function buildExport(scan, format = 'csv') {
  const kind = format === 'json' ? 'json' : 'csv';
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const safe = baseName(scan?.path ?? 'disk').replace(/[^\w.\-]+/g, '_').slice(0, 40) || 'disk';
  if (kind === 'json') {
    return { format: kind, name: `novus-disk-${safe}-${stamp}.json`, text: JSON.stringify(scan, null, 2) };
  }
  const lines = [['name', 'kind', 'bytes', 'mib', 'share_percent', 'files', 'partial', 'category', 'modified', 'path'].join(',')];
  const total = Number(scan?.total) || 0;
  for (const item of scan?.children ?? []) {
    lines.push([
      csvCell(item.name),
      item.isDir ? 'dir' : 'file',
      Number(item.size) || 0,
      ((Number(item.size) || 0) / 1048576).toFixed(1),
      total ? (((Number(item.size) || 0) / total) * 100).toFixed(1) : '0',
      Number(item.files) || 0,
      item.partial ? 'partial' : '',
      item.cat || (item.isDir ? 'dir' : 'other'),
      new Date(Number(item.mtimeMs) || 0).toISOString(),
      csvCell(item.path),
    ].join(','));
  }
  lines.push('');
  lines.push(csvCell('total') + ',' + csvCell('') + ',' + total + ',');
  lines.push(csvCell('scanned') + ',' + csvCell(scan?.path ?? '') + ',' + csvCell(new Date(scan?.scannedAt ?? Date.now()).toISOString()));
  return { format: kind, name: `novus-disk-${safe}-${stamp}.${kind}`, text: lines.join('\r\n') + '\r\n' };
}

/**
 * Put an export on disk. This is the only file the disk map ever creates, and only for a path the save
 * dialog handed back; the measured tree is never the target of anything in this module.
 */
async function writeExport(target, scan, format = 'csv') {
  const built = buildExport(scan, format);
  if (!built?.text) return { error: 'Dışa aktarılacak bir tarama yok.' };
  if (typeof target !== 'string' || !target.trim()) return { error: 'Hedef dosya yolu gerekli.' };
  try {
    await fsp.writeFile(target, built.text, 'utf8');
    return { saved: true, path: target, format: built.format, name: path.basename(target), bytes: Buffer.byteLength(built.text) };
  } catch (err) {
    return { error: `Dosya yazılamadı: ${err?.message ?? err}` };
  }
}

module.exports = {
  listDrives,
  scanFolder,
  categoryOf,
  CATEGORY_KEYS,
  typeBreakdown,
  largestFiles,
  findDuplicates,
  emptyFolders,
  recentFiles,
  systemHogs,
  userProfiles,
  recordScan,
  snapshots,
  diffScan,
  clearSnapshots,
  buildExport,
  writeExport,
  likelyNeedsAdmin,
  DEFAULT_BUDGET_MS,
};
