'use strict';

/**
 * Scheduled cleaning (0.6.0). Registers a weekly Windows Task Scheduler entry
 * (`NovusHaftalikTemizlik`) that runs Novus with `--scheduled-clean`. That headless
 * run exports the startup-related registry keys into `userData/backups/scheduled/`
 * and cleans only low-risk, non-admin junk targets — never the recycle bin, never
 * anything that needs UAC. The same routine is available on demand ("Şimdi çalıştır").
 *
 * 0.8.0 adds the second half of the job: every run also writes a Markdown system report
 * into `userData/reports/` (`weeklyReport` setting), so a week of untouched use still
 * leaves a dated hardware/cleanup record behind.
 *
 * The task is created from Task Scheduler XML (locale-independent) instead of the
 * localized `/SC WEEKLY /D …` switches, so it works on Turkish Windows too.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { app } = require('electron');
const store = require('./store');
const cleaner = require('./cleaner');
const disk = require('./disk');
const lang = require('./lang');

const TASK_NAME = 'NovusHaftalikTemizlik';
const BACKUP_KEEP = 6;
const LOG_KEEP = 10;
/* 1.2.0: the weekly job's security pulse. Three fast layers only — the disk walk stays on demand. */
const SCHEDULE_SCAN_LAYERS = ['posture', 'startup', 'hosts'];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY_LABELS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const REG_KEYS = [
  { name: 'hkcu-run', key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' },
  { name: 'hkcu-runonce', key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce' },
  { name: 'hkcu-startupapproved', key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved' },
  { name: 'hklm-run', key: 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' },
  { name: 'hklm-runonce', key: 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce' },
  { name: 'hklm-run32', key: 'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run' },
  { name: 'hklm-startupapproved', key: 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved' },
];

function isSelftest() {
  return process.argv.includes('--selftest');
}

function runFile(cmd, args, timeout = 15000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, encoding: 'utf8', timeout }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: String(stdout || '').trim(),
        stderr: String(stderr || '').trim(),
      });
    });
  });
}

function backupRoot() {
  return path.join(app.getPath('userData'), 'backups', 'scheduled');
}

/* Pruning only ever touches folders this module created (`stampOf` output). Other
   things may legitimately live in the same root — backup.js used to drop restored
   sets there, and their `imported-…` names sorted after every numeric stamp, which
   made the "oldest" folder the one that was just written. */
const STAMP_RE = /^\d{8}-\d{6}$/;

function two(n) {
  return String(n).padStart(2, '0');
}

function stampOf(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

/* ----------------------------------------------------------- schedule model */

/** day: 0 = Monday … 6 = Sunday (matches the UI's Pzt…Paz order). */
function validateSchedule({ day, hour, minute = 0 } = {}) {
  const d = Number(day);
  const h = Number(hour);
  const m = Number(minute);
  if (!Number.isInteger(d) || d < 0 || d > 6) return { error: 'Gün seçimi geçersiz.' };
  if (!Number.isInteger(h) || h < 0 || h > 23) return { error: 'Saat 0–23 arasında olmalı.' };
  if (!Number.isInteger(m) || m < 0 || m > 59) return { error: 'Dakika 0–59 arasında olmalı.' };
  return { day: d, hour: h, minute: m };
}

/** Next local timestamp for a weekday/time. JS weeks start on Sunday; ours on Monday. */
function nextRunFor(day, hour, minute, now = new Date()) {
  const current = (now.getDay() + 6) % 7;
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0);
  target.setDate(target.getDate() + ((day - current + 7) % 7));
  if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 7);
  return target;
}

function startBoundaryFor(day, hour, minute, now = new Date()) {
  const target = nextRunFor(day, hour, minute, now);
  return `${target.getFullYear()}-${two(target.getMonth() + 1)}-${two(target.getDate())}T${two(target.getHours())}:${two(target.getMinutes())}:00`;
}

function xmlEscape(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlUnescape(text) {
  return String(text ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Locale-independent Task Scheduler XML for a weekly run. */
function buildTaskXml({ day, hour, minute = 0, command, args = '', now = new Date() } = {}) {
  const check = validateSchedule({ day, hour, minute });
  if (check.error) return check;
  if (!command || typeof command !== 'string') return { error: 'Görev komutu gerekli.' };
  const start = startBoundaryFor(check.day, check.hour, check.minute, now);
  const xml = `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Author>Novus</Author>
    <Description>Novus haftalık güvenli çöp temizliği ve başlangıç .reg yedekleri</Description>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>${start}</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByWeek>
        <DaysOfWeek><${DAYS[check.day]} /></DaysOfWeek>
        <WeeksInterval>1</WeeksInterval>
      </ScheduleByWeek>
    </CalendarTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <ExecutionTimeLimit>PT1H</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xmlEscape(command)}</Command>
      <Arguments>${xmlEscape(args)}</Arguments>
    </Exec>
  </Actions>
</Task>`;
  return { xml, start, day: check.day, hour: check.hour, minute: check.minute };
}

function taskCommand() {
  return {
    command: process.execPath,
    args: app.isPackaged ? '--scheduled-clean' : `"${app.getAppPath()}" --scheduled-clean`,
  };
}

/** Parse `schtasks /Query /XML` output back into a readable status object. */
function parseTaskXml(xml, now = new Date()) {
  const pick = (re) => {
    const match = re.exec(xml);
    return match ? match[1].trim() : '';
  };
  const triggers = pick(/<Triggers>([\s\S]*?)<\/Triggers>/i);
  const actions = pick(/<Actions[^>]*>([\s\S]*?)<\/Actions>/i);
  const start = pick(/<StartBoundary>([^<]+)<\/StartBoundary>/i);
  const day = DAYS.findIndex((name) => new RegExp(`<${name}\\s*/>`, 'i').test(triggers));
  const time = /T(\d{2}):(\d{2})/.exec(start);
  const hour = time ? Number(time[1]) : 0;
  const minute = time ? Number(time[2]) : 0;
  const enabled = /<Enabled>true<\/Enabled>/i.test(triggers);
  const next = day >= 0 ? nextRunFor(day, hour, minute, now).getTime() : null;
  const command = xmlUnescape(pick(/<Command>([\s\S]*?)<\/Command>/i));
  const args = xmlUnescape(pick(/<Arguments>([\s\S]*?)<\/Arguments>/i));
  return {
    installed: true,
    taskName: TASK_NAME,
    enabled,
    day,
    dayLabel: DAY_LABELS[day] ?? '',
    hour,
    minute,
    startBoundary: start,
    nextRun: next,
    command,
    args,
  };
}

async function queryTask() {
  const res = await runFile('schtasks.exe', ['/Query', '/TN', TASK_NAME, '/XML'], 12000);
  if (res.code !== 0 || !res.stdout) {
    return { installed: false, taskName: TASK_NAME, enabled: false, day: 0, dayLabel: '', hour: 3, minute: 0, nextRun: null, command: '', args: '' };
  }
  try {
    return parseTaskXml(res.stdout);
  } catch {
    return { installed: false, taskName: TASK_NAME, enabled: false, day: 0, dayLabel: '', hour: 3, minute: 0, nextRun: null, command: '', args: '' };
  }
}

async function installTask({ day, hour, minute = 0 } = {}) {
  if (isSelftest()) return { error: 'selftest modunda Windows görevi oluşturulmaz.' };
  const { command, args } = taskCommand();
  const built = buildTaskXml({ day, hour, minute, command, args });
  if (built.error) return built;
  const tmp = path.join(os.tmpdir(), `novus-task-${process.pid}.xml`);
  const body = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(built.xml, 'utf16le')]);
  try {
    await fsp.writeFile(tmp, body);
    const res = await runFile('schtasks.exe', ['/Create', '/TN', TASK_NAME, '/XML', tmp, '/F'], 15000);
    if (res.code !== 0) return { error: (res.stderr || res.stdout || 'schtasks görevi oluşturamadı.').slice(0, 300) };
  } finally {
    fsp.rm(tmp, { force: true }).catch(() => {});
  }
  return { ok: true, task: await queryTask() };
}

async function removeTask() {
  if (isSelftest()) return { error: 'selftest modunda Windows görevi kaldırılmaz.' };
  const res = await runFile('schtasks.exe', ['/Delete', '/TN', TASK_NAME, '/F'], 12000);
  if (res.code !== 0) return { error: (res.stderr || res.stdout || 'Görev kaldırılamadı.').slice(0, 300) };
  return { ok: true };
}

/* ------------------------------------------------------------ registry kit */

async function exportRegKey(key, file) {
  const res = await runFile('reg.exe', ['export', key, file, '/y'], 15000);
  if (res.code !== 0) return false;
  try {
    return (await fsp.stat(file)).size > 0;
  } catch {
    return false;
  }
}

/** Fresh .reg snapshot of the startup keys; keeps the newest `keep` sets. */
async function exportRegBackups({ now = Date.now(), keep = BACKUP_KEEP } = {}) {
  const root = backupRoot();
  const dir = path.join(root, stampOf(now));
  await fsp.mkdir(dir, { recursive: true });
  const files = [];
  for (const item of REG_KEYS) {
    const file = path.join(dir, `${item.name}.reg`);
    if (await exportRegKey(item.key, file)) files.push(path.basename(file));
  }
  try {
    const dirs = (await fsp.readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && STAMP_RE.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    for (const old of dirs.slice(0, Math.max(0, dirs.length - keep))) {
      await fsp.rm(path.join(root, old), { recursive: true, force: true });
    }
  } catch { /* pruning is best-effort */ }
  if (!files.length) return { ok: false, dir, files, count: 0, error: '.reg yedeği oluşturulamadı.' };
  return { ok: true, dir, files, count: files.length };
}

/* --------------------------------------------------------------- cleaning */

/**
 * Weekly system report (0.8.0). `report.js` reads `schedule.status()` for its own content,
 * so requiring it at the top of this file would be a require cycle — resolved lazily here
 * and nowhere else. A disabled switch or a failed write never fails the cleaning run.
 *
 * @returns {Promise<{file?: string, skipped?: boolean, error?: string}>}
 */
async function exportWeeklyReport({ now = Date.now() } = {}) {
  if (store.get().settings.weeklyReport === false) return { skipped: true };
  const report = require('./report');
  return report.autoExport({ now });
}

/**
 * Which scanned targets the scheduler may touch on its own: low risk, user scope,
 * no UAC, no recycle bin, no running-app requirement. Under `--selftest` only the
 * test's own sandbox targets qualify, mirroring cleaner.clean's guard.
 */
function safeTargets(scan) {
  const selftest = isSelftest();
  return (scan?.targets ?? [])
    .filter((target) => target.risk === 'low' && !target.needsAdmin && !target.special && !target.missing && !target.blocked)
    .map((target) => target.id)
    .filter((id) => (selftest ? id.startsWith('selftest-') : true));
}

/**
 * 1.2.0: the weekly job's disk pulse — how full each fixed drive is. One CIM query (no folder
 * walk), stored on the log row so the card can show a week-by-week trend. The switch gates it.
 */
async function captureDiskSnapshot() {
  if (store.get().settings.diskSnapshot === false) return { skipped: true };
  try {
    const drives = await disk.listDrives();
    const rows = (drives ?? []).slice(0, 4).map((drive) => ({
      letter: drive.letter,
      total: drive.total,
      free: drive.free,
      used: drive.used,
      percent: drive.percent,
    }));
    if (!rows.length) return { ok: false, at: Date.now(), drives: [], total: 0, free: 0, error: 'Sabit disk bulunamadı.' };
    return {
      ok: true,
      at: Date.now(),
      drives: rows,
      total: rows.reduce((sum, row) => sum + row.total, 0),
      free: rows.reduce((sum, row) => sum + row.free, 0),
      error: '',
    };
  } catch (err) {
    return { ok: false, at: Date.now(), drives: [], total: 0, free: 0, error: String(err?.message || err).slice(0, 200) };
  }
}

/** The weekly job: .reg backups first, then a cautious cleanup. Logged to scheduleLog. */
async function runScheduled({ now = Date.now(), source = 'manual' } = {}) {
  let backups = { ok: false, dir: backupRoot(), files: [], count: 0, error: '' };
  try {
    backups = await exportRegBackups({ now });
  } catch (err) {
    backups = { ok: false, dir: backupRoot(), files: [], count: 0, error: String(err?.message || err) };
  }

  let clean = { ok: false, freed: 0, deleted: 0, skipped: 0, ids: [], error: '' };
  try {
    const scan = await cleaner.scanJunk();
    const ids = safeTargets(scan);
    if (!ids.length) {
      clean.error = 'Güvenli hedef bulunamadı.';
    } else {
      const res = await cleaner.clean({ ids, mode: 'permanent', confirm: true });
      if (res?.error) clean.error = res.error;
      else clean = { ok: true, freed: res.freed || 0, deleted: res.deleted || 0, skipped: res.skipped || 0, ids, error: '' };
    }
  } catch (err) {
    clean.error = String(err?.message || err);
  }

  let weekly = { file: '', bytes: 0, error: '' };
  try {
    const res = await exportWeeklyReport({ now });
    if (res?.skipped) weekly = { file: '', bytes: 0, error: '' };
    else if (res?.error) weekly = { file: '', bytes: 0, error: res.error };
    else weekly = { file: res.file ?? '', bytes: res.bytes ?? 0, error: '' };
  } catch (err) {
    weekly = { file: '', bytes: 0, error: String(err?.message || err) };
  }

  /* 1.2.0: every scheduled run also takes a quick security pulse — protection status, persistence
     points and the hosts file. The deep disk walk stays a button on the Onar page, so the job keeps
     its feet, and a failed scan is recorded without flipping `ok`. */
  let scan = { ok: false, at: now, id: '', verdict: '', score: 0, total: 0, high: 0, medium: 0, low: 0, info: 0, added: 0, resolved: 0, comparable: false, layers: [], alerted: false, error: '' };
  try {
    const security = require('./security');
    const res = await security.scan({ ids: SCHEDULE_SCAN_LAYERS });
    if (res?.report) {
      const diff = res.status?.diff ?? {};
      const report = res.report;
      scan = {
        ok: true,
        at: report.at ?? now,
        id: report.id ?? '',
        verdict: report.verdict ?? 'clean',
        score: report.score ?? 0,
        total: report.total ?? 0,
        high: report.high ?? 0,
        medium: report.medium ?? 0,
        low: report.low ?? 0,
        info: report.info ?? 0,
        added: Number(diff.added) || 0,
        resolved: Number(diff.resolved) || 0,
        comparable: Boolean(diff.comparable),
        layers: (report.layers ?? []).map((row) => row.id),
        alerted: false,
        error: '',
      };
      /* `info` rows are probes that could not answer; only real findings raise a notification. */
      const real = scan.high + scan.medium + scan.low;
      scan.alerted = real > 0;
      if (scan.alerted && !isSelftest()) {
        try {
          require('./tray').notify(lang.t('sched.scan.notifyTitle'), lang.t('sched.scan.notifyBody', { count: real }));
        } catch { /* a machine without a notification surface must never fail the job */ }
      }
    } else if (res?.error) {
      scan.error = String(res.error).slice(0, 200);
    }
  } catch (err) {
    scan.error = String(err?.message || err).slice(0, 200);
  }

  /* 1.2.0: a light disk pulse rides the same run — fixed-drive fullness, no folder walk. */
  let diskPulse = { ok: false, at: now, drives: [], total: 0, free: 0, error: '' };
  try {
    const res = await captureDiskSnapshot();
    if (res?.skipped) diskPulse = { ...diskPulse, skipped: true };
    else if (res) diskPulse = res;
  } catch (err) {
    diskPulse.error = String(err?.message || err).slice(0, 200);
  }

  const entry = {
    at: now,
    source,
    ok: clean.ok && backups.ok,
    freed: clean.freed || 0,
    deleted: clean.deleted || 0,
    skipped: clean.skipped || 0,
    ids: clean.ids || [],
    backupCount: backups.count || 0,
    backupDir: backups.dir || '',
    // 0.8.0: the report is a bonus, so its failure is reported but does not flip `ok`.
    reportFile: weekly.file,
    reportError: weekly.error,
    scan,
    disk: diskPulse,
    error: clean.error || backups.error || '',
  };
  store.update((doc) => {
    doc.scheduleLog = [entry, ...(doc.scheduleLog ?? [])].slice(0, LOG_KEEP);
  });
  return { ...entry, backupFiles: backups.files || [] };
}

async function status() {
  const task = await queryTask();
  return {
    ...task,
    taskName: TASK_NAME,
    dayLabels: DAY_LABELS,
    log: store.get().scheduleLog ?? [],
    backupDir: backupRoot(),
    weeklyReport: store.get().settings.weeklyReport !== false,
    diskSnapshot: store.get().settings.diskSnapshot !== false,
    reportDir: reportDir(),
  };
}

/** Same lazy-require rule as `exportWeeklyReport` (report.js depends on this module). */
function reportDir() {
  try {
    return require('./report').reportRoot();
  } catch {
    return '';
  }
}

module.exports = {
  TASK_NAME,
  DAYS,
  DAY_LABELS,
  REG_KEYS,
  SCHEDULE_SCAN_LAYERS,
  backupRoot,
  validateSchedule,
  nextRunFor,
  startBoundaryFor,
  buildTaskXml,
  parseTaskXml,
  queryTask,
  installTask,
  removeTask,
  exportRegBackups,
  exportWeeklyReport,
  captureDiskSnapshot,
  reportDir,
  safeTargets,
  runScheduled,
  status,
  taskCommand,
};
