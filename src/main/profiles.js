'use strict';

/**
 * Game profiles (0.6.0): while a chosen executable is running, Novus raises its
 * priority and — when the profile asks for it — turns Game DVR off for the session,
 * restoring the previous DVR value once every profiled process has exited.
 *
 * Rules live in novus-data.json (`profiles`). The watcher polls every 5 s and only
 * spawns PowerShell when at least one enabled profile exists. Every activation and
 * exit lands in `profileLog` (max 12) so the UI can show what happened.
 *
 * 0.7.0 adds `detectRunning()`: a one-shot pass over visible, windowed processes that
 * proposes game candidates (known titles first, then heuristics) so the UI can offer
 * "tek tıkla profil" without the user hunting for a process name.
 */

const { execFile } = require('node:child_process');
const store = require('./store');
const procs = require('./procs');
const boost = require('./boost');

const LEVELS = ['normal', 'abovenormal', 'high'];
const LEVEL_LABELS = { normal: 'Normal', abovenormal: 'Normal üstü', high: 'Yüksek' };
const MAX_PROFILES = 20;
const TICK_MS = 5000;
const LOG_KEEP = 12;
const PROCESS_RE = /^[a-z0-9][a-z0-9 ._\-]{0,59}$/;

let timer = null;
let ticking = false;
/** `${profileId}:${pid}` → { profileId, pid, at, error? } */
const applied = new Map();
let dvrChanged = false;
let lastEvent = null;

function queryProcesses(names) {
  const list = names.map((name) => `'${String(name).replace(/'/g, "''")}'`).join(',');
  const script = `$rows=@(Get-Process -Name ${list} -ErrorAction SilentlyContinue | Select-Object Id,ProcessName); ConvertTo-Json -InputObject $rows -Compress`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, encoding: 'utf8', timeout: 12000 }, (err, stdout) => {
      if (err) return resolve([]);
      try {
        const parsed = JSON.parse(String(stdout || '').trim() || '[]');
        const rows = (Array.isArray(parsed) ? parsed : parsed ? [parsed] : [])
          .map((row) => ({ pid: Number(row.Id) || 0, name: String(row.ProcessName || '') }))
          .filter((row) => row.pid > 4 && row.name);
        resolve(rows);
      } catch {
        resolve([]);
      }
    });
  });
}

function normalizeProfile(input, existing = null) {
  if (!input || typeof input !== 'object') return { error: 'Profil verisi eksik.' };
  const name = String(input.name ?? '').trim();
  if (!name || name.length > 50) return { error: 'Profil adı 1–50 karakter olmalı.' };
  const rawProcess = String(input.process ?? '').trim().replace(/^["']|["']$/g, '');
  if (/[\\/]/.test(rawProcess) || rawProcess.includes('..')) return { error: 'Süreç adı yalnızca dosya adı olmalı (yol değil).' };
  const processName = rawProcess.replace(/\.exe$/i, '').toLowerCase();
  if (!processName) return { error: 'Süreç adı zorunlu (ör. cs2).' };
  if (!PROCESS_RE.test(processName)) return { error: 'Süreç adı geçersiz karakter içeriyor.' };
  const level = LEVELS.includes(input.level) ? input.level : null;
  if (!level) return { error: 'Öncelik düzeyi geçersiz.' };
  return {
    profile: {
      id: existing?.id ?? store.nextId('prof'),
      name,
      process: processName,
      level,
      boostDvr: Boolean(input.boostDvr),
      enabled: input.enabled === undefined ? true : Boolean(input.enabled),
      createdAt: existing?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    },
  };
}

function saveProfile(input) {
  if (!input || typeof input !== 'object') return { error: 'Profil verisi eksik.' };
  const data = store.get();
  data.profiles = data.profiles ?? [];
  const existing = input.id ? data.profiles.find((profile) => profile.id === input.id) : null;
  if (!existing && data.profiles.length >= MAX_PROFILES) return { error: `En fazla ${MAX_PROFILES} profil kaydedilebilir.` };
  const check = normalizeProfile(input, existing);
  if (check.error) return check;
  store.update((doc) => {
    doc.profiles = doc.profiles ?? [];
    const index = doc.profiles.findIndex((profile) => profile.id === check.profile.id);
    if (index === -1) doc.profiles.push(check.profile);
    else doc.profiles[index] = check.profile;
  });
  return { ok: true, profile: check.profile, profiles: store.get().profiles };
}

function removeProfile(id) {
  const data = store.get();
  const profile = (data.profiles ?? []).find((item) => item.id === id);
  if (!profile) return { error: 'Profil bulunamadı.' };
  let dropped = false;
  for (const [key, entry] of applied.entries()) {
    if (entry.profileId === id) {
      applied.delete(key);
      dropped = true;
    }
  }
  store.update((doc) => {
    doc.profiles = (doc.profiles ?? []).filter((item) => item.id !== id);
  });
  if (dropped) pushLog({ type: 'removed', profileId: id, name: profile.name, process: profile.process });
  return { ok: true, profiles: store.get().profiles };
}

function pushLog(entry) {
  lastEvent = { at: Date.now(), ...entry };
  store.update((doc) => {
    doc.profileLog = [lastEvent, ...(doc.profileLog ?? [])].slice(0, LOG_KEEP);
  });
}

function activeState() {
  const byProfile = new Map();
  for (const entry of applied.values()) {
    if (!byProfile.has(entry.profileId)) byProfile.set(entry.profileId, []);
    byProfile.get(entry.profileId).push(entry.pid);
  }
  const active = [...byProfile.entries()].map(([profileId, pids]) => ({ profileId, pids }));
  return { active, dvrChanged, lastEvent, log: store.get().profileLog ?? [] };
}

function listProfiles() {
  const data = store.get();
  return { profiles: data.profiles ?? [], ...activeState(), levels: LEVELS.map((id) => ({ id, label: LEVEL_LABELS[id] })) };
}

async function ensureDvrOff() {
  if (dvrChanged) return { changed: false };
  const readout = await boost.boostReadout();
  const current = Number(readout?.gameDvr?.value ?? readout?.gameDvr ?? 0);
  if (!current) return { changed: false };
  const res = await procs.setGameToggle({ key: 'gameDvr', value: false, confirm: true });
  if (res?.error) return { changed: false, error: res.error };
  dvrChanged = true;
  return { changed: true };
}

async function restoreDvr() {
  if (!dvrChanged) return false;
  dvrChanged = false;
  const res = await procs.setGameToggle({ key: 'gameDvr', value: true, confirm: true });
  return !res?.error;
}

/**
 * One watcher pass. Exported separately so the self test can drive it without a timer.
 */
async function tick({ now = Date.now() } = {}) {
  if (ticking) return activeState();
  ticking = true;
  try {
    const profiles = (store.get().profiles ?? []).filter((profile) => profile.enabled);
    const names = [...new Set(profiles.map((profile) => profile.process))];
    const running = names.length ? await queryProcesses(names) : [];
    const byProcess = new Map();
    for (const profile of profiles) {
      if (!byProcess.has(profile.process)) byProcess.set(profile.process, []);
      byProcess.get(profile.process).push(profile);
    }

    const runningKeys = new Set();
    for (const proc of running) {
      const list = byProcess.get(proc.name.toLowerCase()) ?? [];
      for (const profile of list) {
        const key = `${profile.id}:${proc.pid}`;
        runningKeys.add(key);
        if (applied.has(key)) continue;
        const res = await procs.setPriority({ pid: proc.pid, level: profile.level });
        if (res?.error) {
          applied.set(key, { profileId: profile.id, pid: proc.pid, at: now, error: res.error });
          pushLog({ type: 'error', profileId: profile.id, name: profile.name, process: proc.name, pid: proc.pid, level: profile.level, message: res.error });
          continue;
        }
        applied.set(key, { profileId: profile.id, pid: proc.pid, at: now });
        let dvr = null;
        if (profile.boostDvr) {
          const dvrRes = await ensureDvrOff();
          if (dvrRes.changed) dvr = 'off';
          else if (dvrRes.error) dvr = `hata: ${dvrRes.error}`;
        }
        pushLog({ type: 'activate', profileId: profile.id, name: profile.name, process: proc.name, pid: proc.pid, level: profile.level, levelLabel: LEVEL_LABELS[profile.level], dvr });
      }
    }

    const allProfiles = store.get().profiles ?? [];
    for (const [key, entry] of [...applied.entries()]) {
      if (runningKeys.has(key) && profiles.some((profile) => profile.id === entry.profileId)) continue;
      applied.delete(key);
      if (entry.error) continue;
      const profile = allProfiles.find((item) => item.id === entry.profileId);
      const stillActive = [...applied.values()].some((item) => item.profileId === entry.profileId);
      if (!stillActive) {
        pushLog({ type: 'exit', profileId: entry.profileId, name: profile?.name ?? entry.profileId, process: profile?.process ?? '', pid: entry.pid });
      }
    }

    if (applied.size === 0 && dvrChanged) {
      const restored = await restoreDvr();
      if (restored) pushLog({ type: 'restore', message: 'Game DVR önceki değerine döndürüldü.' });
    }
  } finally {
    ticking = false;
  }
  return activeState();
}

/** "Şimdi uygula": raise the priority of the running process(es) right away. */
async function applyNow({ id, confirm } = {}) {
  if (confirm !== true) return { error: 'Uygulama onayı gerekli.' };
  const profile = (store.get().profiles ?? []).find((item) => item.id === id);
  if (!profile) return { error: 'Profil bulunamadı.' };
  if (!profile.enabled) return { error: 'Profil devre dışı.' };
  const running = await queryProcesses([profile.process]);
  if (!running.length) return { error: `${profile.name} için çalışan süreç yok (${profile.process}).` };

  const results = [];
  let dvr = null;
  for (const proc of running) {
    const res = await procs.setPriority({ pid: proc.pid, level: profile.level });
    if (res?.error) {
      results.push({ pid: proc.pid, ok: false, error: res.error });
      continue;
    }
    applied.set(`${profile.id}:${proc.pid}`, { profileId: profile.id, pid: proc.pid, at: Date.now() });
    results.push({ pid: proc.pid, ok: true, name: proc.name });
    if (profile.boostDvr) {
      const dvrRes = await ensureDvrOff();
      if (dvrRes.changed) dvr = 'off';
    }
  }
  const okRows = results.filter((row) => row.ok);
  if (!okRows.length) return { error: results[0]?.error || 'Öncelik uygulanamadı.' };
  pushLog({
    type: 'manual',
    profileId: profile.id,
    name: profile.name,
    process: profile.process,
    pid: okRows[0].pid,
    level: profile.level,
    levelLabel: LEVEL_LABELS[profile.level],
    dvr,
  });
  return { ok: true, applied: okRows.length, pids: okRows.map((row) => row.pid), dvr, status: activeState() };
}

function startWatcher() {
  if (timer) return;
  timer = setInterval(() => {
    const doc = store.get();
    const hasEnabled = (doc.profiles ?? []).some((profile) => profile.enabled);
    if (!hasEnabled && applied.size === 0 && !dvrChanged) return;
    tick().catch(() => {});
  }, TICK_MS);
  timer.unref?.();
}

function stopWatcher() {
  if (timer) clearInterval(timer);
  timer = null;
}

/* ---------------------------------------------------- auto-detect (0.7.0) */

/** Processes that always have a window but are never the game the user means. */
const NON_GAME = new Set([
  'explorer', 'searchui', 'taskmgr', 'code', 'cursor', 'chrome', 'msedge', 'firefox', 'opera', 'brave', 'vivaldi',
  'discord', 'telegram', 'whatsapp', 'teams', 'deepspace', 'novus', 'electron', 'steam', 'steamwebhelper',
  'epicgameslauncher', 'egs', 'battle.net', 'agent', 'systemsettings', 'settings', 'widgets', 'winword', 'excel',
  'powerpnt', 'outlook', 'onedrive', 'spotify', 'obs64', 'obs', 'zoom', 'wps', 'notepad', 'applicationframehost',
]);

/** Well-known titles: detection confidence 100 so they always surface first. */
const KNOWN_GAMES = {
  cs2: 'Counter-Strike 2', 'csgo': 'CS:GO', dota2: 'Dota 2', valheim: 'Valheim',
  fortniteclient: 'Fortnite', 'valorant-win64-shipping': 'Valorant', gta5: 'GTA V',
  'gta5-enhanced': 'GTA V Enhanced', rdr2: 'Red Dead Redemption 2', 'minecraft.windows': 'Minecraft',
  tlauncher: 'TLauncher', epicgames: 'Epic Games', rust: 'Rust', apex: 'Apex Legends',
  warzone: 'Call of Duty: Warzone', cod: 'Call of Duty',eldenring: 'Elden Ring',
  cyberpunk2077: 'Cyberpunk 2077', witcher3: 'The Witcher 3', leagueclient: 'League of Legends',
  palworld: 'Palworld', helldivers2: 'Helldivers 2', baldursgate3: 'Baldur\'s Gate 3',
};

/** "GTA V (2015)" style product names are a strong signal for unknown titles. */
const YEAR_RE = /\((19|20)\d{2}\)/;

/** Pure classifier: rows are { name, description, windowTitle, path }. */
function classifyGameCandidates(rows = [], existing = []) {
  const taken = new Set(existing.map((profile) => String(profile.process).toLowerCase()));
  const out = [];
  for (const row of rows) {
    const name = String(row.name || '').toLowerCase();
    if (!name || NON_GAME.has(name) || name.includes('novus') || taken.has(name)) continue;
    if (!String(row.windowTitle || '').trim()) continue; // headless helper, tray app…
    const description = String(row.description || '').trim();
    if (/driver|service|runtime|redistributable|sdk|utility|helper|setup|installer|web install/i.test(description) && !KNOWN_GAMES[name]) continue;
    if (KNOWN_GAMES[name]) {
      out.push({ process: name, title: KNOWN_GAMES[name], confidence: 100, suggestedName: KNOWN_GAMES[name], description });
      continue;
    }
    if (YEAR_RE.test(description)) {
      out.push({ process: name, title: description, confidence: 80, suggestedName: description.slice(0, 50), description });
      continue;
    }
    if (description && /[\[\]()]/.test(description)) {
      out.push({ process: name, title: description, confidence: 60, suggestedName: description.replace(/[\[\(].*$/, '').trim().slice(0, 50) || name, description });
    }
  }
  out.sort((a, b) => b.confidence - a.confidence || a.process.localeCompare(b.process));
  return out.slice(0, 8);
}

/** One PowerShell pass over windowed user processes; never throws. */
async function detectRunning() {
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8',
    "$rows=@(Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Trim().Length -gt 0 } | ForEach-Object { $d=''; $p=''; try { $d=[string]$_.MainModule.FileVersionInfo.FileDescription } catch {}; try { $p=[string]$_.MainModule.FileName } catch {}; [pscustomobject]@{ name=[string]$_.ProcessName; description=$d; windowTitle=[string]$_.MainWindowTitle; path=$p } })",
    'ConvertTo-Json -InputObject $rows -Compress',
  ].join('\n');
  const res = await new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, encoding: 'utf8', timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      resolve(err ? '' : String(stdout || ''));
    });
  });
  let rows = [];
  try {
    const parsed = JSON.parse(res.trim() || '[]');
    rows = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  } catch {
    rows = [];
  }
  const candidates = classifyGameCandidates(rows, store.get().profiles ?? []);
  return { candidates, total: candidates.length, scannedAt: Date.now() };
}

module.exports = {
  LEVELS,
  LEVEL_LABELS,
  MAX_PROFILES,
  TICK_MS,
  KNOWN_GAMES,
  normalizeProfile,
  saveProfile,
  removeProfile,
  listProfiles,
  activeState,
  tick,
  applyNow,
  startWatcher,
  stopWatcher,
  classifyGameCandidates,
  detectRunning,
};
