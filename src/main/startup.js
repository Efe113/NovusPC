'use strict';

/**
 * Startup manager (0.5.0). Reads Run / RunOnce keys and the Startup folders, and
 * can disable / re-enable entries without deleting them.
 *
 * Windows stores "disabled" in `Explorer\StartupApproved\<Run|Run32|StartupFolder>`
 * as a 12-byte REG_BINARY: first byte even (0x02) = enabled, odd (0x03) = disabled,
 * the rest a FILETIME (zero here). Every toggle first writes a backup (a .reg export
 * of the approval key plus a JSON record of the prior bytes) under
 * `%APPDATA%\Novus\backups\startup`, so nothing here is a one-way door.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { app } = require('electron');
const { queryTree } = require('./win/registry');

const ROAMING = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const PROGRAM_DATA = process.env.ProgramData || 'C:\\ProgramData';
const APPROVED = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved';

/** Registry-backed entries. `approved` is the StartupApproved value name space. */
const RUN_SOURCES = [
  {
    id: 'hkcu-run',
    hive: 'HKCU',
    slot: 'Run',
    needsAdmin: false,
    key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
    approvedKey: `HKCU\\${APPROVED}\\Run`,
  },
  {
    id: 'hkcu-runonce',
    hive: 'HKCU',
    slot: 'RunOnce',
    needsAdmin: false,
    key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce',
    approvedKey: null,
  },
  {
    id: 'hklm-run',
    hive: 'HKLM',
    slot: 'Run',
    needsAdmin: true,
    key: 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
    approvedKey: `HKLM\\${APPROVED}\\Run`,
  },
  {
    id: 'hklm-runonce',
    hive: 'HKLM',
    slot: 'RunOnce',
    needsAdmin: true,
    key: 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce',
    approvedKey: null,
  },
  {
    id: 'hklm-run32',
    hive: 'HKLM',
    slot: 'Run',
    needsAdmin: true,
    key: 'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run',
    approvedKey: `HKLM\\${APPROVED}\\Run32`,
  },
];

const FOLDER_SOURCES = [
  {
    hive: 'HKCU',
    dir: path.join(ROAMING, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'),
    approvedKey: `HKCU\\${APPROVED}\\StartupFolder`,
    needsAdmin: false,
  },
  {
    hive: 'HKLM',
    dir: path.join(PROGRAM_DATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'),
    approvedKey: `HKLM\\${APPROVED}\\StartupFolder`,
    needsAdmin: true,
  },
];

function runReg(args, timeout = 15000) {
  return new Promise((resolve) => {
    execFile('reg.exe', args, { windowsHide: true, encoding: 'buffer', timeout }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: stdout ? stdout.toString('utf8') : '',
        stderr: stderr ? stderr.toString('utf8') : '',
      });
    });
  });
}

/** StartupApproved binary: even first byte = enabled, odd = disabled. */
function decodeApproval(bytes) {
  if (!bytes || !bytes.length) return true;
  return (bytes[0] & 1) === 0;
}

/** 12-byte StartupApproved payload; disabled keeps a zero FILETIME like Task Manager. */
function approvalHex(enabled) {
  return `${enabled ? '02' : '03'}0000000000000000000000`;
}

/** Read every REG_BINARY value under one key straight from `reg export` (no code-page issues). */
async function readBinaryValues(key) {
  const file = path.join(os.tmpdir(), `novus-appr-${process.pid}-${Math.random().toString(36).slice(2)}.reg`);
  try {
    const res = await runReg(['export', key, file, '/y']);
    if (res.code !== 0 || !fs.existsSync(file)) return new Map();
    const buf = fs.readFileSync(file);
    const text = buf[0] === 0xff && buf[1] === 0xfe ? buf.subarray(2).toString('utf16le') : buf.toString('utf8');
    const out = new Map();
    let buffer = '';
    for (const physical of text.split(/\r?\n/)) {
      const line = physical.trim();
      if (!buffer && (line.startsWith('[') || !line)) continue;
      if (line.endsWith('\\')) {
        buffer += line.slice(0, -1);
        continue;
      }
      buffer += line;
      const match = /^("(?:[^"\\]|\\.)*"|[^=]+)=hex:(.*)$/i.exec(buffer);
      buffer = '';
      if (!match) continue;
      const name = match[1].replace(/^"|"$/g, '').replace(/\\"/g, '"');
      const bytes = Buffer.from(
        match[2].split(',').map((part) => part.trim()).filter((part) => /^[0-9a-f]{1,2}$/i.test(part)).map((part) => Number.parseInt(part, 16)),
      );
      out.set(name, bytes);
    }
    return out;
  } catch {
    return new Map();
  } finally {
    fs.promises.rm(file, { force: true }).catch(() => {});
  }
}

/** Everything Windows would start at sign-in, with its disabled state. */
async function list() {
  const approvals = new Map();
  const approvalKeys = [...new Set([
    ...RUN_SOURCES.map((s) => s.approvedKey).filter(Boolean),
    ...FOLDER_SOURCES.map((s) => s.approvedKey),
  ])];
  await Promise.all(approvalKeys.map(async (key) => {
    approvals.set(key.toUpperCase(), await readBinaryValues(key));
  }));

  const trees = await Promise.all(RUN_SOURCES.map((source) => queryTree(source.key)));
  const entries = [];
  trees.forEach((tree, index) => {
    const source = RUN_SOURCES[index];
    const values = tree.get(source.key.toUpperCase());
    if (!values) return;
    const map = source.approvedKey ? approvals.get(source.approvedKey.toUpperCase()) ?? new Map() : new Map();
    for (const [name, command] of Object.entries(values)) {
      if (name === '@' || typeof command !== 'string') continue;
      const approval = map.get(name);
      entries.push({
        id: `${source.hive}\\${source.slot}\\${source.key.includes('WOW6432Node') ? '32:' : ''}${name}`,
        name,
        command,
        hive: source.hive,
        slot: source.slot,
        rank: source.id,
        source: 'registry',
        needsAdmin: source.needsAdmin,
        toggleable: Boolean(source.approvedKey),
        enabled: decodeApproval(approval),
        hasApproval: Boolean(approval),
        repairKey: source.approvedKey,
      });
    }
  });

  for (const source of FOLDER_SOURCES) {
    if (!source.dir || !fs.existsSync(source.dir)) continue;
    let names = [];
    try {
      names = fs.readdirSync(source.dir);
    } catch {
      continue;
    }
    const map = approvals.get(source.approvedKey.toUpperCase()) ?? new Map();
    for (const name of names) {
      if (name.toLowerCase() === 'desktop.ini') continue;
      const full = path.join(source.dir, name);
      const approval = map.get(name);
      entries.push({
        id: `file:${full}`,
        name: name.replace(/\.(lnk|exe|bat|cmd|vbs|url)$/i, ''),
        command: full,
        hive: source.hive,
        slot: 'StartupFolder',
        rank: source.needsAdmin ? 'hklm-folder' : 'hkcu-folder',
        source: 'folder',
        needsAdmin: source.needsAdmin,
        toggleable: true,
        enabled: decodeApproval(approval),
        hasApproval: Boolean(approval),
        repairKey: source.approvedKey,
      });
    }
  }

  entries.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name, 'tr'));
  return { entries, total: entries.length, disabled: entries.filter((entry) => !entry.enabled).length };
}

function backupDir() {
  const dir = path.join(app.getPath('userData'), 'backups', 'startup');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Flip one entry's enabled state. Only writes the StartupApproved value of a
 * user-writable source; the Run value itself is never removed.
 */
async function setEnabled({ id, enabled }) {
  if (typeof enabled !== 'boolean') return { error: 'Hedef durum belirtilmedi.' };
  const scan = await list();
  const entry = scan.entries.find((item) => item.id === id);
  if (!entry) return { error: 'Başlangıç girdisi bulunamadı.' };
  if (!entry.toggleable) return { error: 'RunOnce girdileri tek seferliktir, devre dışı bırakılamaz.' };
  if (entry.needsAdmin) return { error: 'Bu girdi yönetici izni ister (HKLM).' };
  if (entry.enabled === enabled) return { ok: true, entry: { ...entry }, changed: false };

  const dir = backupDir();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const slug = entry.name.replace(/[^\w.-]+/g, '_').slice(0, 40);
  const regBackup = path.join(dir, `${stamp}-${slug}.reg`);
  const jsonBackup = path.join(dir, `${stamp}-${slug}.json`);

  // Full key export is the real undo file; the JSON keeps the exact prior bytes.
  await runReg(['export', entry.repairKey, regBackup, '/y']).catch(() => {});
  const approvalMap = await readBinaryValues(entry.repairKey);
  const previous = approvalMap.get(entry.name);
  fs.writeFileSync(
    jsonBackup,
    JSON.stringify({
      at: Date.now(),
      id: entry.id,
      name: entry.name,
      key: entry.repairKey,
      command: entry.command,
      wasEnabled: entry.enabled,
      previous: previous ? previous.toString('hex') : null,
    }, null, 2),
    'utf8',
  );

  const res = await runReg(['add', entry.repairKey, '/v', entry.name, '/t', 'REG_BINARY', '/d', approvalHex(enabled), '/f']);
  if (res.code !== 0) return { error: `Kayıt defteri yazılamadı: ${(res.stderr || res.stdout || '').trim().split('\n')[0] || 'reg add başarısız'}` };

  return {
    ok: true,
    changed: true,
    backup: regBackup,
    record: jsonBackup,
    entry: { ...entry, enabled, hasApproval: true },
  };
}

module.exports = { list, setEnabled, decodeApproval, approvalHex, RUN_SOURCES, FOLDER_SOURCES };
