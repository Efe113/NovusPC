'use strict';

/**
 * Backup export / import (0.7.0): the whole Novus document — settings, links,
 * engines, profiles and the schedule log — plus the .reg startup backups that
 * src/main/schedule.js keeps under userData/backups/scheduled, in a single JSON
 * file the user can carry to another machine. Restored sets are written to their
 * own userData/backups/imported folder so the schedule's pruning never sees them.
 *
 * Import is deliberately conservative: the file must parse, must declare itself as
 * a Novus backup, and the current data is snapshotted to `novus-data.pre-import-*.json`
 * first, so a bad import is always reversible by relaunching with the old file.
 */

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const store = require('./store');
const { reconcileEngines } = require('./engines');

const FORMAT = 'novus-backup';
const MAX_REG_BYTES = 6 * 1024 * 1024; // per .reg file
const MAX_TOTAL_BYTES = 40 * 1024 * 1024; // whole payload
const IMPORT_KEEP = 3; // restored .reg sets kept in backups/imported

function backupRoot() {
  return path.join(app.getPath('userData'), 'backups', 'scheduled');
}

/**
 * Restored sets live in their own folder. They must not be dropped into
 * `backups/scheduled`: schedule.js prunes that root by sorted folder name, and
 * an `imported-*` name sorts *after* the numeric `YYYYMMDD-HHMMSS` stamps, so a
 * handful of imports silently deleted the newest real scheduled snapshot.
 */
function importRoot() {
  return path.join(app.getPath('userData'), 'backups', 'imported');
}

/** Keep the newest `IMPORT_KEEP` restored sets; pruning is best-effort. */
function pruneImported() {
  try {
    const root = importRoot();
    const dirs = fs.readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    for (const old of dirs.slice(0, Math.max(0, dirs.length - IMPORT_KEEP))) {
      fs.rmSync(path.join(root, old), { recursive: true, force: true });
    }
  } catch { /* nothing to prune */ }
}

function collectRegBackups() {
  const root = backupRoot();
  const out = [];
  let total = 0;
  let dirs = [];
  try {
    dirs = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch {
    return out; // no scheduled runs yet
  }
  /* Prefer the folders schedule.js stamps (`YYYYMMDD-HHMMSS`); older builds dropped
     restored sets here too and those names sort after every stamp, which would push the
     real snapshots out of the newest-three window. Nothing is deleted. */
  const own = dirs.filter((name) => /^\d{8}-\d{6}$/.test(name));
  const picked = (own.length ? own : dirs).slice(-3);
  for (const dir of picked) {
    for (const file of fs.readdirSync(path.join(root, dir)).filter((name) => /\.reg$/i.test(name))) {
      const full = path.join(root, dir, file);
      let buf;
      try {
        buf = fs.readFileSync(full);
      } catch {
        continue;
      }
      if (!buf.length || buf.length > MAX_REG_BYTES || total + buf.length > MAX_TOTAL_BYTES) continue;
      total += buf.length;
      out.push({ dir, name: file, data: buf.toString('base64') });
    }
  }
  return out;
}

/** @returns {{file?: string, bytes?: number, regCount?: number} | {error: string}} */
function exportBackup(targetFile) {
  try {
    if (typeof targetFile !== 'string' || !path.isAbsolute(targetFile)) return { error: 'Geçerli bir dosya yolu seç.' };
    const data = store.get();
    const reg = collectRegBackups();
    const doc = {
      format: FORMAT,
      version: 1,
      appVersion: app.getVersion(),
      exportedAt: Date.now(),
      source: { os: `${process.platform} ${require('node:os').release()}`, user: require('node:os').userInfo().username },
      data: {
        settings: data.settings,
        links: data.links,
        engines: data.engines,
        profiles: data.profiles ?? [],
        profileLog: data.profileLog ?? [],
        scheduleLog: data.scheduleLog ?? [],
        cleanLog: data.cleanLog ?? [],
      },
      reg,
    };
    const text = JSON.stringify(doc, null, 1);
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    fs.writeFileSync(targetFile, text, 'utf8');
    return { file: targetFile, bytes: Buffer.byteLength(text), regCount: reg.length, exportedAt: doc.exportedAt };
  } catch (err) {
    return { error: `Yedek yazılamadı: ${err.message}` };
  }
}

/** Structural validation without touching the live store. */
function validateBackup(doc) {
  if (!doc || typeof doc !== 'object') return { error: 'Dosya okunamadı veya JSON değil.' };
  if (doc.format !== FORMAT) return { error: 'Bu bir Novus yedek dosyası değil.' };
  if (!doc.data || typeof doc.data !== 'object') return { error: 'Yedekte veri bölümü yok.' };
  const { settings, links, engines, profiles } = doc.data;
  if (settings && typeof settings !== 'object') return { error: 'Ayarlar bölümü bozuk.' };
  for (const [name, list] of [['bağlantılar', links], ['motorlar', engines], ['profiller', profiles]]) {
    if (list !== undefined && !Array.isArray(list)) return { error: `${name} bölümü liste değil.` };
  }
  if (doc.reg !== undefined && !Array.isArray(doc.reg)) return { error: '.reg yedekleri bozuk.' };
  return { ok: true };
}

function importBackup(targetFile) {
  try {
    if (typeof targetFile !== 'string' || !path.isAbsolute(targetFile)) return { error: 'Geçerli bir dosya yolu seç.' };
    const raw = fs.readFileSync(targetFile, 'utf8');
    const doc = JSON.parse(raw);
    const check = validateBackup(doc);
    if (check.error) return check;

    // Safety snapshot of what is about to be replaced.
    const safety = `${store.file}.pre-import-${Date.now()}`;
    try {
      if (fs.existsSync(store.file)) fs.copyFileSync(store.file, safety);
    } catch { /* the import itself still proceeds */ }

    const base = store.load();
    const incoming = doc.data;
    store.update((data) => {
      data.settings = { ...base.settings, ...(incoming.settings ?? {}) };
      if (Array.isArray(incoming.links)) data.links = incoming.links;
      /* Eski bir yedek 30 satır getirirse +18 satırları kaybolur; elle silinmiş bir `adult`
         bayrağı ise kapıyı kapatırdı. Liste yeniden katalogla birleştirilir. */
      if (Array.isArray(incoming.engines) && incoming.engines.length) data.engines = reconcileEngines(incoming.engines, base.engines);
      if (Array.isArray(incoming.profiles)) data.profiles = incoming.profiles;
      if (Array.isArray(incoming.profileLog)) data.profileLog = incoming.profileLog;
      if (Array.isArray(incoming.scheduleLog)) data.scheduleLog = incoming.scheduleLog;
      if (Array.isArray(incoming.cleanLog)) data.cleanLog = incoming.cleanLog;
    });

    // Restore the .reg sets under backups/imported, beside (never inside) the
    // folder schedule.js prunes, and keep only the newest few sets.
    let restored = 0;
    let regDir = '';
    const reg = Array.isArray(doc.reg) ? doc.reg : [];
    if (reg.length) {
      const stamp = new Date(doc.exportedAt ?? Date.now()).toISOString().replace(/[:.]/g, '-').slice(0, 19);
      regDir = path.join(importRoot(), stamp);
      fs.mkdirSync(regDir, { recursive: true });
      for (const entry of reg) {
        if (!entry || !/^[A-Za-z0-9._-]+\.reg$/i.test(String(entry.name ?? ''))) continue;
        try {
          const buf = Buffer.from(String(entry.data ?? ''), 'base64');
          if (!buf.length || buf.length > MAX_REG_BYTES) continue;
          fs.writeFileSync(path.join(regDir, entry.name), buf);
          restored += 1;
        } catch { /* skip one broken member */ }
      }
      if (restored) pruneImported();
      else { try { fs.rmSync(regDir, { recursive: true, force: true }); } catch { /* empty folder */ } }
    }

    return {
      ok: true,
      file: targetFile,
      safety,
      counts: {
        links: (store.get().links ?? []).length,
        engines: (store.get().engines ?? []).length,
        profiles: (store.get().profiles ?? []).length,
      },
      regRestored: restored,
      regDir: restored ? regDir : '',
      exportedAt: doc.exportedAt ?? null,
    };
  } catch (err) {
    return { error: `Yedek okunamadı: ${err.message}` };
  }
}

/**
 * Compare two backups (1.1.0, roadmap `rd.backupDiff`).
 *
 * Both sides are optional and mean "the profile that is live right now", so the common question —
 * "what would importing this file actually change?" — is one click and needs no second file.
 * Only the sections a backup carries are looked at; nothing here writes to the store.
 *
 * @param {{a?: string|null, b?: string|null}} [payload] absolute paths, or empty for the live data
 * @returns {{ok: true, sides: object, sections: object[], changed: number, error?: undefined}
 *   | {error: string}}
 */
function diff({ a = null, b = null } = {}) {
  const SECTIONS = [
    ['settings', 'settings'],
    ['links', 'links'],
    ['engines', 'engines'],
    ['profiles', 'profiles'],
    ['profileLog', 'profileLog'],
    ['scheduleLog', 'scheduleLog'],
    ['cleanLog', 'cleanLog'],
  ];

  /** @returns {{doc: object, label: string, bytes: number}|{error: string}} */
  const read = (file, fallbackLabel) => {
    if (!file) {
      const data = store.get();
      return { doc: { data, exportedAt: 0, appVersion: null }, label: fallbackLabel, bytes: 0, live: true };
    }
    if (typeof file !== 'string' || !path.isAbsolute(file)) return { error: 'Geçerli bir dosya yolu seç.' };
    let raw = '';
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (err) {
      return { error: `Yedek okunamadı: ${err.message}` };
    }
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      return { error: `JSON değil: ${err.message}` };
    }
    const check = validateBackup(parsed);
    if (check.error) return check;
    return { doc: parsed, label: path.basename(file), bytes: Buffer.byteLength(raw), exportedAt: parsed.exportedAt ?? null };
  };

  const left = read(a, 'şu anki profil');
  if (left.error) return { error: `Birinci taraf: ${left.error}` };
  const right = read(b, 'şu anki profil');
  if (right.error) return { error: `İkinci taraf: ${right.error}` };
  if (!a && !b) return { error: 'Karşılaştırılacak en az bir yedek dosyası gerekli.' };

  const idOf = (row, index) => String(row?.id ?? row?.title ?? row?.name ?? `#${index + 1}`);
  const fingerprint = (row) => JSON.stringify(row?.updatedAt ?? row?.at ?? row?.url ?? row?.query ?? row ?? '');

  const sections = SECTIONS.map(([key, label]) => {
    const one = left.doc.data?.[key];
    const two = right.doc.data?.[key];
    if (one === undefined && two === undefined) return null;

    if (key === 'settings') {
      const first = one ?? {};
      const second = two ?? {};
      const keys = [...new Set([...Object.keys(first), ...Object.keys(second)])];
      const added = keys.filter((k) => !(k in first));
      const removed = keys.filter((k) => !(k in second));
      const changed = keys.filter((k) => k in first && k in second && JSON.stringify(first[k]) !== JSON.stringify(second[k]));
      return {
        id: key, label, kind: 'object',
        aCount: Object.keys(first).length, bCount: Object.keys(second).length,
        added, removed, changed,
        detail: changed.slice(0, 12),
      };
    }

    const firstList = Array.isArray(one) ? one : [];
    const secondList = Array.isArray(two) ? two : [];
    const firstIds = new Map(firstList.map((row, index) => [idOf(row, index), fingerprint(row)]));
    const secondIds = new Map(secondList.map((row, index) => [idOf(row, index), fingerprint(row)]));
    const added = [...secondIds.keys()].filter((id) => !firstIds.has(id));
    const removed = [...firstIds.keys()].filter((id) => !secondIds.has(id));
    const changed = [...firstIds.keys()].filter((id) => secondIds.has(id) && firstIds.get(id) !== secondIds.get(id));
    return {
      id: key, label, kind: 'list',
      aCount: firstList.length, bCount: secondList.length,
      added, removed, changed,
      detail: [...added.slice(0, 6), ...removed.slice(0, 6).map((id) => `-${id}`)],
    };
  }).filter(Boolean);

  const changed = sections.reduce((sum, row) => sum + row.added.length + row.removed.length + row.changed.length, 0);
  return {
    ok: true,
    sides: {
      a: { label: left.label, live: Boolean(left.live), bytes: left.bytes, exportedAt: left.exportedAt ?? null },
      b: { label: right.label, live: Boolean(right.live), bytes: right.bytes, exportedAt: right.exportedAt ?? null },
    },
    sections,
    changed,
    identical: changed === 0,
    at: Date.now(),
  };
}

module.exports = { FORMAT, IMPORT_KEEP, backupRoot, importRoot, collectRegBackups, exportBackup, validateBackup, importBackup, diff };
