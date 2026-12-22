'use strict';

/**
 * Process manager + game-boost toggles (0.5.0).
 *
 * Everything here is guarded:
 *  - `killProcess` needs an explicit `confirm: true`, refuses Novus's own process,
 *    system PIDs (<= 4) and a list of critical Windows processes, then resolves the
 *    name first so the refusal message is human.
 *  - `setPriority` only accepts a small level whitelist and never touches criticals.
 *  - `setGameToggle` only writes the three HKCU keys listed in TOGGLES (Game Mode,
 *    Game DVR, AppCapture); the read-only HKLM hardware-GPU value stays in boost.js.
 *    Every write first stores the previous values under `userData/backups/boost`.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { app } = require('electron');
const { queryTree } = require('./win/registry');
const lang = require('./lang');

const CRITICAL = new Set([
  'system', 'idle', 'registry', 'memory compression', 'secure system',
  'csrss', 'wininit', 'winlogon', 'services', 'lsass', 'smss', 'svchost',
  'dwm', 'fontdrvhost', 'spoolsv', 'taskhostw', 'sihost', 'ctfmon',
  'msmpeng', 'securityhealthservice', 'audiodg', 'conhost', 'explorer',
  'lsaiso', 'wudfhost', 'dllhost', 'searchindexer', 'sppsvc', 'wmiapsrv',
]);

/** User-selectable priority levels → .NET ProcessPriorityClass names. */
const PRIORITY = {
  idle: 'Idle',
  belownormal: 'BelowNormal',
  normal: 'Normal',
  abovenormal: 'AboveNormal',
  high: 'High',
};

const PRIORITY_LABELS = {
  Idle: 'Düşük',
  BelowNormal: 'Normal altı',
  Normal: 'Normal',
  AboveNormal: 'Normal üstü',
  High: 'Yüksek',
  RealTime: 'Gerçek zamanlı',
};

/**
 * A priority class shown in the process table is catalog data, not chrome (1.1.0, `rd.mainTexts`):
 * the row is built in main, so it has to pick its own language. `.NET class name -> proc.level.*`,
 * with the Turkish table above as the fallback for anything the dictionary has not got.
 */
function priorityLabel(className) {
  const name = String(className || '').trim();
  if (!name) return lang.t('proc.level.unknown') ?? 'bilinmiyor';
  return lang.t(`proc.level.${name.toLowerCase()}`) ?? PRIORITY_LABELS[name] ?? name;
}

const TOGGLES = {
  gameMode: {
    label: 'Windows Oyun Modu',
    writes: [
      { key: 'HKCU\\Software\\Microsoft\\GameBar', name: 'AutoGameModeEnabled' },
      { key: 'HKCU\\Software\\Microsoft\\GameBar', name: 'AllowAutoGameMode' },
    ],
  },
  gameDvr: {
    label: 'Game DVR (klip kaydı)',
    writes: [{ key: 'HKCU\\System\\GameConfigStore', name: 'GameDVR_Enabled' }],
  },
  appCapture: {
    label: 'Uygulama yakalama (AppCapture)',
    writes: [{ key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR', name: 'AppCaptureEnabled' }],
  },
};

/**
 * The write list is what `setGameToggle` needs; the *name* of a toggle belongs to the interface,
 * which already carries `gb.row.<key>`. The backup file keeps this label, so it reads in the
 * language the change was made in rather than always Turkish.
 */
function toggleLabel(key) {
  return lang.t(`gb.row.${key}`) ?? TOGGLES[key]?.label ?? key;
}

function runFile(cmd, args, timeout = 15000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, encoding: 'utf8', timeout }, (err, stdout, stderr) => {
      resolve({
        text: (stdout || '').trim(),
        errText: (stderr || '').trim(),
        failed: Boolean(err),
      });
    });
  });
}

function execPowerShell(script, timeout = 15000) {
  return runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], timeout);
}

function firstLine(text) {
  return String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0] || '';
}

/** Snapshot of the heaviest processes, with priority class where Windows lets us read it. */
async function listProcesses() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    '$all=@(Get-Process)',
    '$rows=@($all | Sort-Object WS -Descending | Select-Object -First 70 | ForEach-Object {',
    "  $p=$_; $pr=''",
    "  try { $pr=$p.PriorityClass.ToString() } catch {}",
    "  $cpu=0; if ($p.CPU -ne $null) { $cpu=[math]::Round($p.CPU,1) }",
    "  [pscustomobject]@{ name=$p.ProcessName; pid=$p.Id; mb=[math]::Round($p.WorkingSet64/1MB,1); cpu=$cpu; priority=$pr }",
    '})',
    'ConvertTo-Json -InputObject $rows -Compress',
  ].join('\n');
  const res = await execPowerShell(script, 20000);
  let rows = [];
  try {
    const parsed = JSON.parse(res.text || '[]');
    rows = (Array.isArray(parsed) ? parsed : parsed ? [parsed] : []).map((row) => {
      const priority = String(row.priority || '');
      const key = Object.entries(PRIORITY).find(([, name]) => name.toLowerCase() === priority.toLowerCase())?.[0] ?? null;
      return {
        name: String(row.name || ''),
        pid: Number(row.pid) || 0,
        mb: Number(row.mb) || 0,
        cpu: Number(row.cpu) || 0,
        priority,
        priorityLabel: priorityLabel(priority),
        level: key,
        own: Number(row.pid) === process.pid,
      };
    });
  } catch { /* PowerShell output changed — keep the empty list */ }
  return { processes: rows, total: rows.length, ownPid: process.pid, critical: [...CRITICAL], takenAt: Date.now() };
}

/** Change one process's priority class. PID is validated as an integer before interpolation. */
async function setPriority({ pid, level } = {}) {
  const id = Number(pid);
  const wanted = String(level ?? '').toLowerCase();
  const target = PRIORITY[wanted];
  if (!Number.isInteger(id) || id <= 0) return { error: 'Geçersiz süreç kimliği.' };
  if (!target) return { error: 'Geçersiz öncelik düzeyi.' };
  if (id === process.pid) return { error: 'Novus kendi önceliğini değiştiremez.' };
  if (id <= 4) return { error: 'Sistem süreçlerinin önceliği değiştirilemez.' };

  const script = [
    'try {',
    `  $p=[System.Diagnostics.Process]::GetProcessById(${id});`,
    `  $p.PriorityClass=[System.Diagnostics.ProcessPriorityClass]::${target};`,
    "  Write-Output 'ok'",
    "} catch { Write-Output ('ERR:' + $_.Exception.Message) }",
  ].join('\n');
  const res = await execPowerShell(script);
  if (!res.text.startsWith('ok')) {
    return { error: firstLine(res.text.replace(/^ERR:/, '')) || 'Öncelik değiştirilemedi (yönetici izni gerekebilir).' };
  }
  return { ok: true, pid: id, level: wanted };
}

/**
 * Terminate one process. Confirmation is required at the module boundary so a bug
 * in the renderer can never kill anything by accident.
 */
async function killProcess({ pid, confirm } = {}) {
  const id = Number(pid);
  if (!Number.isInteger(id) || id <= 0) return { error: 'Geçersiz süreç kimliği.' };
  if (confirm !== true) return { error: 'Süreç kapatma onayı gerekli.' };
  if (id === process.pid || id === process.ppid) return { error: 'Novus kendi sürecini kapatamaz.' };
  if (id <= 4) return { error: 'Sistem süreçleri kapatılamaz.' };

  const lookup = await execPowerShell(`try { (Get-Process -Id ${id}).ProcessName } catch { '' }`, 10000);
  const name = lookup.text.split(/\r?\n/)[0]?.trim() ?? '';
  if (!name) return { error: 'Süreç bulunamadı ya da zaten kapanmış.' };
  if (CRITICAL.has(name.toLowerCase())) {
    return { error: `${name} kritik bir Windows süreci; Novus bunu sonlandırmaz.` };
  }

  const res = await runFile('taskkill.exe', ['/PID', String(id), '/F']);
  if (res.failed) {
    return { error: firstLine(res.errText || res.text) || 'Süreç kapatılamadı (yönetici izni gerekebilir).' };
  }
  return { ok: true, pid: id, name };
}

function writeDword(key, name, value) {
  return new Promise((resolve) => {
    execFile(
      'reg.exe',
      ['add', key, '/v', name, '/t', 'REG_DWORD', '/d', value ? '1' : '0', '/f'],
      { windowsHide: true, encoding: 'utf8', timeout: 12000 },
      (err, stdout, stderr) => {
        resolve({ ok: !err, message: firstLine(stderr || stdout || '') });
      },
    );
  });
}

function boostBackupDir() {
  const dir = path.join(app.getPath('userData'), 'backups', 'boost');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Flip one of the HKCU game-boost toggles. Writes the previous values to a JSON
 * backup first, then sets every value in the toggle's write list.
 */
async function setGameToggle({ key, value, confirm } = {}) {
  const toggle = TOGGLES[key];
  if (!toggle) return { error: 'Bilinmeyen hızlı ayar.' };
  if (typeof value !== 'boolean') return { error: 'Hedef değer belirtilmedi.' };
  if (confirm !== true) return { error: 'Ayar değişikliği onayı gerekli.' };

  const keys = [...new Set(toggle.writes.map((item) => item.key))];
  const trees = await Promise.all(keys.map((regKey) => queryTree(regKey)));
  const previous = {};
  toggle.writes.forEach((item) => {
    const values = trees[keys.indexOf(item.key)]?.get(item.key.toUpperCase());
    previous[`${item.key}|${item.name}`] = values?.[item.name] ?? null;
  });

  const dir = boostBackupDir();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(dir, `${stamp}-${key}.json`);
  fs.writeFileSync(
    backup,
    JSON.stringify({ at: Date.now(), key, label: toggleLabel(key), value, previous }, null, 2),
    'utf8',
  );

  for (const item of toggle.writes) {
    const res = await writeDword(item.key, item.name, value);
    if (!res.ok) return { error: `Kayıt defteri yazılamadı: ${res.message || 'reg add başarısız'}` };
  }
  return { ok: true, key, value, backup };
}

module.exports = {
  listProcesses,
  setPriority,
  killProcess,
  setGameToggle,
  PRIORITY,
  PRIORITY_LABELS,
  priorityLabel,
  toggleLabel,
  TOGGLES,
  CRITICAL,
  // Exported for the selftest's sandbox-key roundtrip; never exposed over IPC.
  _writeDword: writeDword,
};
