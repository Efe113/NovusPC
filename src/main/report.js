'use strict';

/**
 * System report export (0.7.0): one Markdown file that answers "send me the state of
 * this machine" without screenshots — hardware summary, drives, GPUs + drivers,
 * scheduled-clean state, game profiles, junk history and the Novus data location.
 *
 * Everything is read from the existing modules; nothing new is probed, so the report
 * costs one pass of each already-tested collector. Written only to a path the main
 * process chose via the save dialog (or the self test passes explicitly).
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { app } = require('electron');
const store = require('./store');
const boost = require('./boost');
const gpu = require('./gpu');
const disk = require('./disk');
const health = require('./health');
const schedule = require('./schedule');
const lang = require('./lang');

/* How many auto-generated reports survive in userData/reports (0.8.0). The weekly job and
   the tray shortcut both write silently, so the folder has to stay bounded. */
const REPORT_KEEP = 6;
const REPORT_RE = /^novus-rapor-\d{8}-\d{4}\.md$/i;

const fmtBytes = (value) => {
  const n = Number(value) || 0;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
};

const fmtDate = (ms) => (ms ? new Date(ms).toLocaleString(localeTag()) : '–');

/** 1.0.0: the report follows the interface language, including its date format. */
function localeTag() {
  return lang.currentLang() === 'en' ? 'en-GB' : 'tr-TR';
}

/** `lang.t` gives back null for an unknown key; a report line must never be built from that. */
const tr = (key, vars) => lang.t(key, vars) ?? key;

function buildMarkdown({ info, stats, gpus, drives, healthDoc, scheduleDoc, profileDoc }) {
  const data = store.get();
  const lines = [];
  lines.push(`# ${tr('rpt.title')}`, '');
  lines.push(`- ${tr('rpt.created')}: ${fmtDate(Date.now())}`);
  lines.push(`- Novus v${info.version} · Electron ${info.electron} · Chromium ${info.chrome} · Node ${info.node}`);
  lines.push(`- Windows: ${info.platform} ${info.release} (${info.arch})`);
  lines.push(`- ${tr('rpt.user')}: ${os.userInfo().username} · ${tr('rpt.machine')}: ${os.hostname()}`);
  lines.push('');

  lines.push(`## ${tr('rpt.section.hardware')}`);
  lines.push(`- CPU: ${stats?.cpu?.model || '–'} (${tr('rpt.cores', { count: stats?.cpu?.cores ?? '–' })})`);
  if (stats?.memory) lines.push(`- ${tr('rpt.ram')}: ${fmtBytes(stats.memory.used)} / ${fmtBytes(stats.memory.total)} (%${stats.memory.percent})`);
  if (stats?.uptimeSeconds) lines.push(`- ${tr('rpt.uptime')}: ${tr('rpt.duration', { hours: Math.floor(stats.uptimeSeconds / 3600), minutes: Math.round((stats.uptimeSeconds % 3600) / 60) })}`);
  lines.push(`- ${tr('rpt.powerPlan')}: ${stats?.powerPlan ?? '–'}`);
  if (healthDoc?.hasBattery) {
    lines.push(`- ${tr('rpt.battery')}: ${healthDoc.statusLabel}${healthDoc.wear !== null ? ` · ${tr('rpt.wear', { wear: healthDoc.wear, grade: healthDoc.grade })}` : ''}`);
  } else {
    lines.push(`- ${tr('rpt.battery')}: ${tr('rpt.batteryNone')}`);
  }
  lines.push('');

  lines.push(`## ${tr('rpt.section.gpus')}`);
  for (const card of gpus?.gpus ?? []) {
    lines.push(`- ${card.name} (${card.vendorName}) · ${tr('rpt.driver')} ${card.driverLabel} · ${fmtDate(card.driverDate)} → **${card.statusLabel}**`);
  }
  if (!(gpus?.gpus ?? []).length) lines.push(`- ${tr('rpt.noGpus')}`);
  lines.push('');

  lines.push(`## ${tr('rpt.section.disks')}`);
  for (const drive of Array.isArray(drives) ? drives : []) {
    lines.push(`- ${drive.label ?? drive.letter} · ${fmtBytes(drive.used)} / ${fmtBytes(drive.total)} (%${drive.percent})`);
  }
  if (healthDoc?.trim !== null && healthDoc?.trim !== undefined) lines.push(`- TRIM (DeleteNotify): ${healthDoc.trim ? tr('rpt.on') : tr('rpt.off')}`);
  for (const physical of healthDoc?.disks ?? []) {
    lines.push(`- ${physical.model} · ${physical.media} · ${fmtBytes(physical.size)} · ${tr('rpt.state')} ${physical.health}`);
  }
  lines.push('');

  lines.push(`## ${tr('rpt.section.records')}`);
  lines.push(`- ${tr('rpt.records', { links: (data.links ?? []).length, engines: (data.engines ?? []).length, profiles: (data.profiles ?? []).length })}`);
  const sched = scheduleDoc ?? {};
  lines.push(`- ${tr('rpt.schedule')}: ${sched.installed ? tr('rpt.scheduleInstalled', { day: sched.dayLabel ?? '?', time: sched.time ?? '?', next: fmtDate(sched.nextRun) }) : tr('rpt.scheduleNone')}`);
  for (const entry of (sched.log ?? []).slice(0, 5)) {
    lines.push(`  - ${fmtDate(entry.at)} · ${entry.ok ? tr('rpt.cleaned', { size: fmtBytes(entry.freed) }) : `${tr('rpt.errorLabel')}: ${entry.error ?? '?'}`}`);
  }
  for (const entry of (profileDoc?.log ?? []).slice(0, 5)) {
    lines.push(`  - ${tr('rpt.profile')} ${fmtDate(entry.at)} · ${entry.type} · ${entry.name ?? entry.profileId ?? ''}`);
  }
  const cleanLog = data.cleanLog ?? [];
  if (cleanLog.length) {
    lines.push(`- ${tr('rpt.lastClean')}: ${fmtDate(cleanLog[0]?.at)} · ${fmtBytes(cleanLog[0]?.freed ?? cleanLog[0]?.totalBytes ?? 0)}`);
  }
  lines.push(`- ${tr('rpt.dataFile')}: ${store.file}`);
  lines.push('');
  lines.push(`_${tr('rpt.footer')}_`);
  return `${lines.join('\n')}\n`;
}

/** @returns {{file: string, bytes: number} | {error: string}} */
async function writeReport(targetFile) {
  try {
    if (typeof targetFile !== 'string' || !path.isAbsolute(targetFile)) return { error: tr('rpt.badPath') };
    const info = {
      version: app.getVersion(),
      platform: process.platform,
      release: os.release(),
      arch: process.arch,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
    };
    const [stats, gpus, drives, healthDoc, scheduleDoc, profileDoc] = await Promise.all([
      boost.systemStats().catch(() => null),
      gpu.detectGpus().catch(() => ({ gpus: [] })),
      disk.listDrives().catch(() => []),
      health.healthScan().catch(() => null),
      schedule.status().catch(() => ({})),
      Promise.resolve(profilesSafe()),
    ]);
    const md = buildMarkdown({ info, stats, gpus, drives, healthDoc, scheduleDoc, profileDoc });
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    fs.writeFileSync(targetFile, md, 'utf8');
    return { file: targetFile, bytes: Buffer.byteLength(md) };
  } catch (err) {
    return { error: `${tr('rpt.writeFailed')}: ${err.message}` };
  }
}

function profilesSafe() {
  try {
    return { log: store.get().profileLog ?? [] };
  } catch {
    return { log: [] };
  }
}

function suggestedFileName(now = new Date()) {
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
  return `novus-rapor-${stamp}.md`;
}

function reportRoot() {
  return path.join(app.getPath('userData'), 'reports');
}

/**
 * Silent export with no dialog — used by the tray shortcut and by the scheduled weekly
 * run. Names are fixed-width stamps, so a lexicographic sort is also a chronological one
 * and pruning the oldest is safe (the same trick src/main/schedule.js had to learn the
 * hard way: only files this function creates may ever be deleted).
 *
 * @returns {Promise<{file: string, bytes: number, dir: string}|{error: string}>}
 */
async function autoExport({ now = Date.now(), keep = REPORT_KEEP } = {}) {
  const dir = reportRoot();
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    return { error: `${tr('rpt.dirFailed')}: ${err.message}` };
  }
  const file = path.join(dir, suggestedFileName(new Date(now)));
  const res = await writeReport(file);
  if (res.error) return res;
  let pruned = 0;
  let kept = 0;
  try {
    const names = fs.readdirSync(dir).filter((name) => REPORT_RE.test(name)).sort();
    for (const stale of names.slice(0, Math.max(0, names.length - keep))) {
      fs.rmSync(path.join(dir, stale), { force: true });
      pruned += 1;
    }
    kept = names.length - pruned;
  } catch { /* pruning is best-effort */ }
  return { ...res, dir, pruned, kept };
}

module.exports = { buildMarkdown, writeReport, suggestedFileName, autoExport, reportRoot, REPORT_KEEP, REPORT_RE };
