'use strict';

/**
 * Disk space map (0.6.0). Read-only: lists fixed drives and measures folder sizes so
 * the renderer can draw a treemap. Reparse points (symlinks / junctions) are never
 * followed, which rules out the classic `Application Data` self-loop. Every scan has
 * a time and entry budget; whatever could not be measured is flagged `partial`
 * instead of silently showing 0 bytes.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');

const DEFAULT_BUDGET_MS = 9000;
const DEFAULT_MAX_ENTRIES = 200000;
const CONCURRENCY = 6;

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
    // Stat files in chunks so one huge folder cannot flood the libuv pool.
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

/**
 * @param {{ path: string, budgetMs?: number, maxEntries?: number }} options
 * @returns top-level children with recursive sizes, largest first.
 */
async function scanFolder({ path: target, budgetMs = DEFAULT_BUDGET_MS, maxEntries = DEFAULT_MAX_ENTRIES } = {}) {
  if (typeof target !== 'string' || !target.trim()) return { error: 'Klasör yolu gerekli.' };
  if (!path.isAbsolute(target)) return { error: 'Mutlak bir klasör yolu gerekli.' };
  const root = path.resolve(target);
  let rootStat;
  try {
    rootStat = await fsp.stat(root);
  } catch {
    return { error: 'Klasör bulunamadı.' };
  }
  if (!rootStat.isDirectory()) return { error: 'Bu yol bir klasör değil.' };

  const started = Date.now();
  const budget = {
    entries: Math.max(1000, Math.min(Number(maxEntries) || DEFAULT_MAX_ENTRIES, 1000000)),
    deadline: started + Math.max(500, Math.min(Number(budgetMs) || DEFAULT_BUDGET_MS, 60000)),
    truncated: false,
  };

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
      items.push({ name: entry.name, path: full, isDir: true, size: 0, files: 0, partial: false });
    } else if (entry.isFile()) {
      looseFiles.push({ entry, full });
    }
  }

  // Top-level files: size straight from stat.
  for (let i = 0; i < looseFiles.length; i += 64) {
    const chunk = looseFiles.slice(i, i + 64);
    const sizes = await Promise.all(chunk.map(({ full }) => fsp.stat(full).then((st) => st.size, () => -1)));
    chunk.forEach(({ entry, full }, index) => {
      if (sizes[index] >= 0) items.push({ name: entry.name, path: full, isDir: false, size: sizes[index], files: 0, partial: false });
    });
  }

  // Folder sizes: small worker pool sharing one budget.
  let cursor = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, items.filter((item) => item.isDir).length) }, async () => {
    for (;;) {
      const item = items[cursor];
      cursor += 1;
      if (!item) return;
      if (!item.isDir) continue;
      if (budget.entries <= 0 || Date.now() > budget.deadline) {
        budget.truncated = true;
        item.partial = true;
        continue;
      }
      const measured = await measureDir(item.path, budget);
      item.size = measured.bytes;
      item.files = measured.files;
      item.partial = !measured.done;
    }
  });
  await Promise.all(workers);

  items.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name, 'tr'));
  const total = items.reduce((sum, item) => sum + item.size, 0);
  const files = items.reduce((sum, item) => sum + item.files + (item.isDir ? 0 : 1), 0);
  return {
    path: root,
    name: path.basename(root) || root,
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

module.exports = { listDrives, scanFolder, DEFAULT_BUDGET_MS };
