'use strict';

/**
 * İndirme yöneticisi (1.2.0).
 *
 * Paylaşılan oturuma tek bir `will-download` kancası takar; gömülü sekmelerde başlayan her indirme
 * buradan geçer. Dosya adı Windows kurallarına göre temizlenir, hedef klasörde ada çakışma varsa
 * `ad (1).uzantı` biçiminde yeni bir yol üretilir ve indirme doğrudan kaydedilir — tarayıcı gibi
 * "farklı kaydet" penceresi açılmaz, kullanıcı isterse panelden klasörü açar.
 *
 * İlerleme bellek içinde tutulur ve 250 ms'de bir `downloads:changed` ile arayüze akar; biten her
 * indirme geçmişe (en fazla 40 satır) yazılır. `downloads:done` tek seferlik bildirimdir; arayüz
 * ondan toast üretir. `--shot=` koşuları hiçbir şeyi diske yazmaz, `--selftest` kendi geçici
 * profilinde yazar.
 */

const fs = require('node:fs');
const path = require('node:path');
const { app, session, shell } = require('electron');
const store = require('./store');

const HISTORY_LIMIT = 40;
/** İlerleme yayını en fazla bu sıklıkta arayüze gider; `updated` saniyede onlarca kez gelir. */
const EMIT_MS = 250;
/** Hız örneklemesi için iki ölçüm arasındaki en küçük aralık. */
const SPEED_MS = 300;

/** Süren indirmeler: id → `{ item, entry, lastBytes, lastAt }`. */
const active = new Map();
/** Bu çalışta görülen her satır, en yeni üstte. Bitenler de burada kalır; panel diski beklemez. */
const rows = [];

let attached = false;
let onEvent = null;
let emitTimer = null;
/** Test kancası: null iken kullanıcının İndirilenler klasörü. */
let baseDir = null;

function basePath() {
  if (baseDir) return baseDir;
  try {
    return app.getPath('downloads');
  } catch {
    return app.getPath('userData');
  }
}

/** Windows dosya adı kuralları: yasak karakterler, son nokta/boşluk ve uzunluk. */
function cleanName(raw) {
  let name = String(raw ?? '').split(/[\\/]/).pop().trim();
  name = name.replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '');
  if (!name || name === '.' || name === '..') name = 'download';
  if (name.length > 180) {
    const ext = path.extname(name).slice(0, 16);
    name = `${name.slice(0, 180 - ext.length)}${ext}`;
  }
  return name;
}

/** The name the browser suggested may already exist on disk or be claimed by a live download. */
function uniquePath(dir, name) {
  const base = cleanName(name);
  const ext = path.extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  const taken = new Set([...active.values()].map((record) => record.entry.savePath.toLowerCase()));
  let candidate = path.join(dir, base);
  for (let i = 1; fs.existsSync(candidate) || taken.has(candidate.toLowerCase()); i += 1) {
    candidate = path.join(dir, `${stem} (${i})${ext}`);
  }
  return candidate;
}

function publicEntry(row) {
  return {
    id: String(row.id),
    filename: String(row.filename ?? ''),
    url: String(row.url ?? ''),
    savePath: String(row.savePath ?? ''),
    mime: String(row.mime ?? ''),
    totalBytes: Math.max(0, Number(row.totalBytes) || 0),
    receivedBytes: Math.max(0, Number(row.receivedBytes) || 0),
    state: String(row.state ?? 'progressing'),
    paused: Boolean(row.paused),
    canResume: Boolean(row.canResume),
    startedAt: Number(row.startedAt) || 0,
    endedAt: Number(row.endedAt) || 0,
    speed: Math.max(0, Number(row.speed) || 0),
  };
}

function history() {
  const doc = store.get().downloads;
  return Array.isArray(doc) ? doc : [];
}

function list() {
  /* Running downloads first (newest start on top), then the finished rows by end time — a fresh
     completion docks right under what is still moving and never jumps over it. */
  const live = rows.filter((row) => active.has(row.id)).map(publicEntry)
    .sort((a, b) => b.startedAt - a.startedAt);
  const known = new Set(rows.map((row) => row.id));
  const finished = [
    ...rows.filter((row) => !active.has(row.id)).map(publicEntry),
    ...history().filter((row) => row && !known.has(row.id)).map(publicEntry),
  ].sort((a, b) => (b.endedAt || b.startedAt || 0) - (a.endedAt || a.startedAt || 0));
  return { ok: true, dir: basePath(), active: active.size, items: [...live, ...finished].slice(0, HISTORY_LIMIT) };
}

function find(id) {
  return rows.find((row) => row.id === id) ?? history().find((row) => row && row.id === id) ?? null;
}

/** Uyuyan sekme denetimi (1.3.0): bu webContents üzerinden süren bir indirme var mı? */
function isTabBusy(webContentsId) {
  const id = Number(webContentsId) || 0;
  if (!id) return false;
  for (const record of active.values()) {
    if (record.wcId === id) return true;
  }
  return false;
}

/* Same rule the tab strip follows (`src/main/tabs.js`): a screenshot run reports real numbers but
   never writes to the operator's profile. The self test stays quiet-free on purpose — it runs in
   its own temp profile and proves that history really lands in the store. */
function quiet() {
  return process.argv.some((arg) => arg.startsWith('--shot='));
}

function persist(entry) {
  if (quiet()) return;
  const row = publicEntry(entry);
  store.update((data) => {
    const prior = Array.isArray(data.downloads) ? data.downloads : [];
    data.downloads = [row, ...prior.filter((item) => item && item.id !== row.id)].slice(0, HISTORY_LIMIT);
  });
}

function emit(channel, payload) {
  try {
    if (onEvent) onEvent(channel, payload);
  } catch { /* the window may have gone away mid-download */ }
}

function emitNow() {
  if (emitTimer) {
    clearTimeout(emitTimer);
    emitTimer = null;
  }
  emit('downloads:changed', list());
}

function scheduleEmit() {
  if (emitTimer) return;
  emitTimer = setTimeout(() => {
    emitTimer = null;
    emit('downloads:changed', list());
  }, EMIT_MS);
  if (typeof emitTimer.unref === 'function') emitTimer.unref();
}

/** Read the item's truth into the entry; `state` is what the `updated` event reported. */
function sync(record, state) {
  const { item, entry } = record;
  const now = Date.now();
  entry.receivedBytes = Math.max(0, Number(item.getReceivedBytes()) || 0);
  const total = Number(item.getTotalBytes()) || 0;
  if (total > 0) entry.totalBytes = Math.max(entry.totalBytes, total);
  entry.paused = Boolean(item.isPaused());
  entry.canResume = Boolean(item.canResume());
  entry.state = state === 'interrupted' ? 'interrupted' : entry.paused ? 'paused' : 'progressing';

  const elapsed = now - record.lastAt;
  if (elapsed >= SPEED_MS) {
    const delta = entry.receivedBytes - record.lastBytes;
    if (delta > 0 && entry.state === 'progressing') {
      const instant = (delta * 1000) / elapsed;
      entry.speed = Math.round(entry.speed ? (entry.speed + instant) / 2 : instant);
    } else if (entry.state !== 'progressing') {
      entry.speed = 0;
    } else {
      /* A page that stops sending bytes should not keep claiming yesterday's speed. */
      entry.speed = Math.round(entry.speed * 0.6);
    }
    record.lastBytes = entry.receivedBytes;
    record.lastAt = now;
  }
  scheduleEmit();
}

function finish(record, state) {
  const { item, entry } = record;
  active.delete(entry.id);
  entry.receivedBytes = Math.max(entry.receivedBytes, Number(item.getReceivedBytes()) || 0);
  const total = Number(item.getTotalBytes()) || 0;
  if (total > 0) entry.totalBytes = Math.max(entry.totalBytes, total);
  entry.endedAt = Date.now();
  entry.speed = 0;
  entry.paused = false;
  entry.canResume = false;
  entry.state = state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'interrupted';
  persist(entry);
  emitNow();
  emit('downloads:done', {
    id: entry.id,
    filename: entry.filename,
    state: entry.state,
    savePath: entry.savePath,
  });
}

function start(item, webContents) {
  const folder = basePath();
  try {
    fs.mkdirSync(folder, { recursive: true });
  } catch { /* Electron reports its own failure through the done event */ }
  const savePath = uniquePath(folder, item.getFilename());
  const entry = {
    id: store.nextId('dl'),
    filename: path.basename(savePath),
    url: item.getURL() || '',
    savePath,
    mime: item.getMimeType() || '',
    totalBytes: Math.max(0, Number(item.getTotalBytes()) || 0),
    receivedBytes: Math.max(0, Number(item.getReceivedBytes()) || 0),
    state: 'progressing',
    paused: false,
    canResume: false,
    startedAt: Date.now(),
    endedAt: 0,
    speed: 0,
  };
  item.setSavePath(savePath);
  const record = { item, entry, lastBytes: entry.receivedBytes, lastAt: Date.now(), wcId: Number(webContents?.id) || 0 };
  active.set(entry.id, record);
  rows.unshift(entry);

  item.on('updated', (_event, state) => sync(record, state));
  item.once('done', (_event, state) => finish(record, state));
  sync(record);
  emitNow();
  return entry;
}

/** Arms the one session hook. Called once from src/main/index.js, after the session exists. */
function attach(emitFn) {
  if (typeof emitFn === 'function') onEvent = emitFn;
  if (attached) return { ok: true, already: true };
  session.defaultSession.on('will-download', (_event, item, webContents) => start(item, webContents));
  attached = true;
  return { ok: true };
}

function pause(id) {
  const record = active.get(id);
  if (!record) return { error: 'İndirme bulunamadı.' };
  if (!record.item.isPaused()) record.item.pause();
  record.entry.paused = Boolean(record.item.isPaused());
  record.entry.speed = 0;
  if (record.entry.paused) record.entry.state = 'paused';
  emitNow();
  return list();
}

function resume(id) {
  const record = active.get(id);
  if (!record) return { error: 'İndirme bulunamadı.' };
  if (!record.item.isPaused()) return list();
  if (!record.item.canResume()) return { error: 'Bu indirme kaldığı yerden sürdürülemiyor.' };
  record.item.resume();
  record.entry.paused = Boolean(record.item.isPaused());
  record.entry.state = record.entry.paused ? 'paused' : 'progressing';
  record.entry.speed = 0;
  record.lastAt = Date.now();
  record.lastBytes = record.entry.receivedBytes;
  emitNow();
  return list();
}

function cancel(id) {
  const record = active.get(id);
  if (!record) return { error: 'İndirme bulunamadı.' };
  record.item.cancel();
  return list();
}

function remove(id) {
  if (active.has(id)) return { error: 'Süren indirme listeden kaldırılamaz.' };
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i].id === id) rows.splice(i, 1);
  }
  if (!quiet()) {
    store.update((data) => {
      data.downloads = (Array.isArray(data.downloads) ? data.downloads : []).filter((row) => row && row.id !== id);
    });
  }
  return list();
}

/** Drops every finished row; a download that is still running stays in the panel. */
function clear() {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (!active.has(rows[i].id)) rows.splice(i, 1);
  }
  if (!quiet()) {
    store.update((data) => {
      const live = new Set([...active.values()].map((record) => record.entry.id));
      data.downloads = (Array.isArray(data.downloads) ? data.downloads : []).filter((row) => row && live.has(row.id));
    });
  }
  return list();
}

async function open(id) {
  const row = find(id);
  if (!row) return { error: 'İndirme bulunamadı.' };
  if (row.state !== 'completed') return { error: 'Yalnızca tamamlanan indirme açılabilir.' };
  if (!row.savePath || !fs.existsSync(row.savePath)) return { error: 'Dosya diskte bulunamadı.' };
  const failure = await shell.openPath(row.savePath);
  return failure ? { error: failure } : { ok: true };
}

function reveal(id) {
  const row = find(id);
  if (!row) return { error: 'İndirme bulunamadı.' };
  if (!row.savePath || !fs.existsSync(row.savePath)) return { error: 'Dosya diskte bulunamadı.' };
  shell.showItemInFolder(row.savePath);
  return { ok: true };
}

/** Test hook: redirects saves to a temp folder; null restores the user's Downloads folder. */
function setBaseDir(next) {
  baseDir = next ? String(next) : null;
  return basePath();
}

module.exports = {
  attach,
  list,
  pause,
  resume,
  cancel,
  remove,
  clear,
  open,
  reveal,
  setBaseDir,
  isTabBusy,
  quiet,
  HISTORY_LIMIT,
};
