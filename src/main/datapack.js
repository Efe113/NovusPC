'use strict';

/**
 * Tarayıcı paketi: dışa/içe aktarma (1.4.0).
 *
 * Kişinin "tarayıcı birikimi" sayılan üç bölüm tek JSON dosyasında taşınır: çalışma alanları,
 * sansür listesi (alanlar + günlük süre limitleri) ve notlar. `backup.js`in bütün profili alan
 * yedeğinden farkı bu: dosya arkadaşla paylaşılabilsin diye üretilir, o yüzden hiçbir yerde
 * ayar, bağlantı, oturum, geçmiş ya da PIN bulunmaz.
 *
 * Sansür bölümündeki PIN bilinçli olarak dışa aktarılmaz — `scrypt` özeti başka bir makinede
 * aynı kapıyı açsa da tuz/hash çiftini taşımak, paylaşılacak bir dosyaya gizli bir şey koymak
 * demektir. İçe aktarma sonrası liste korumasız gelir; PIN'i kişi kendi makinesinde kurar.
 *
 * İçe aktarma birleştirmelidir: "yerine koy" iki makinede iki hafta çalışmış birinin listesini
 * sessizce çöpe atardı. Aynı adlı çalışma alanı gelir ve güncellenir, aynı alan zaten sansürlüyse
 * tek satır kalır, aynı metin+alan notu iki kez yazılmaz.
 */

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const store = require('./store');
const lang = require('./lang');
const censor = require('./censor');

const FORMAT = 'novus-browser-pack';
const PACK_VERSION = 1;

/** Dosya adı önerisi: `novus-tarayici-2026-12-24.json`. */
function suggestedName(when = new Date()) {
  const stamp = when.toISOString().slice(0, 10);
  return `novus-tarayici-${stamp}.json`;
}

/** Belgenin üç bölümünü store'dan okur (dışa aktarım ve test aynı kaynağı kullanır). */
function collect() {
  const data = store.get();
  return {
    workspaces: (Array.isArray(data.workspaces) ? data.workspaces : []).map((row) => ({
      name: String(row?.name ?? '').slice(0, 80),
      tabs: (Array.isArray(row?.tabs) ? row.tabs : []).map((tab) => ({
        url: String(tab?.url ?? ''),
        title: String(tab?.title ?? ''),
        pinned: Boolean(tab?.pinned),
      })),
    })).filter((row) => row.name && row.tabs.length),
    censor: censor.publicShape(),
    notes: (Array.isArray(data.notes) ? data.notes : []).map((row) => ({
      text: String(row?.text ?? ''),
      url: String(row?.url ?? ''),
      host: String(row?.host ?? ''),
      title: String(row?.title ?? ''),
      kind: row?.kind === 'link' ? 'link' : 'tab',
    })).filter((row) => row.text.trim()),
  };
}

/** @returns {{ok: true, file: string, bytes: number, counts: object}|{error: string}} */
function exportPack(targetFile) {
  try {
    if (typeof targetFile !== 'string' || !path.isAbsolute(targetFile)) return { error: lang.t('pack.errPath') };
    const data = collect();
    const doc = {
      format: FORMAT,
      version: PACK_VERSION,
      appVersion: app.getVersion(),
      exportedAt: Date.now(),
      data,
    };
    const text = JSON.stringify(doc, null, 1);
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    fs.writeFileSync(targetFile, text, 'utf8');
    return {
      ok: true,
      file: targetFile,
      bytes: Buffer.byteLength(text),
      counts: { workspaces: data.workspaces.length, rules: data.censor.rules.length, notes: data.notes.length },
    };
  } catch (err) {
    return { error: lang.t('pack.errWrite', { error: err.message }) };
  }
}

/** Şekil denetimi: canlı store'a dokanmadan "bu dosya bizim mi?" sorusu. */
function validate(doc) {
  if (!doc || typeof doc !== 'object') return { error: lang.t('pack.errRead') };
  if (doc.format !== FORMAT) return { error: lang.t('pack.errFormat') };
  if (!doc.data || typeof doc.data !== 'object') return { error: lang.t('pack.errEmpty') };
  const { workspaces, censor: section, notes } = doc.data;
  for (const [name, list] of [['workspaces', workspaces], ['notes', notes]]) {
    if (list !== undefined && !Array.isArray(list)) return { error: lang.t('pack.errList', { name }) };
  }
  if (section !== undefined) {
    if (typeof section !== 'object' || section === null) return { error: lang.t('pack.errList', { name: 'censor' }) };
    if (section.rules !== undefined && !Array.isArray(section.rules)) return { error: lang.t('pack.errList', { name: 'rules' }) };
    if (section.budgets !== undefined && (typeof section.budgets !== 'object' || section.budgets === null || Array.isArray(section.budgets))) {
      return { error: lang.t('pack.errList', { name: 'budgets' }) };
    }
  }
  return { ok: true };
}

/** Dosyayı oku ve doğrula; `{error}` ya da doğrulanmış `data` bölümleri döner. */
function read(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return { error: lang.t('pack.errPath') };
  let doc = null;
  try {
    doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return { error: lang.t('pack.errParse', { error: err.message }) };
  }
  const check = validate(doc);
  if (check.error) return check;
  return { ok: true, data: doc.data, exportedAt: Number(doc.exportedAt) || 0 };
}

/**
 * Paketi mevcut profilin üstüne işler.
 * @param {string} file kesin dosya yolu
 * @returns {{ok?: boolean, counts?: object, added?: object, error?: string}}
 */
function importPack(file) {
  const parsed = read(file);
  if (parsed.error) return parsed;
  const incoming = parsed.data;

  /* ---- çalışma alanları: aynı ad (büyük/küçük harf duyarsız) yerinde güncellenir. */
  const wsRows = (Array.isArray(incoming.workspaces) ? incoming.workspaces : [])
    .map((row) => ({
      name: String(row?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
      tabs: (Array.isArray(row?.tabs) ? row.tabs : [])
        .map((tab) => ({ url: String(tab?.url ?? '').trim(), title: String(tab?.title ?? '').trim().slice(0, 300), pinned: Boolean(tab?.pinned) }))
        .filter((tab) => /^(https?:\/\/|about:blank$)/i.test(tab.url))
        .slice(0, 12),
    }))
    .filter((row) => row.name && row.tabs.length)
    .slice(0, 20);

  /* ---- sansür: yalnızca geçerli alan satırları ve seçimdeki dakikalar. */
  const section = incoming.censor && typeof incoming.censor === 'object' ? incoming.censor : {};
  const hosts = (Array.isArray(section.rules) ? section.rules : [])
    .map((row) => censor.hostOf(row?.host ?? row ?? ''))
    .filter(Boolean);
  const budgetRows = section.budgets && typeof section.budgets === 'object' ? section.budgets : {};
  const budgetPairs = Object.entries(budgetRows)
    .map(([host, minutes]) => [censor.hostOf(host), Number(minutes)])
    .filter(([host, minutes]) => host && censor.BUDGET_CHOICES.includes(minutes) && minutes > 0);

  const noteRows = (Array.isArray(incoming.notes) ? incoming.notes : [])
    .map((row) => ({
      text: String(row?.text ?? '').trim().slice(0, 2000),
      url: String(row?.url ?? '').trim().slice(0, 500),
      host: censor.hostOf(row?.url ?? row?.host ?? ''),
      title: String(row?.title ?? '').trim().slice(0, 300),
      kind: row?.kind === 'link' ? 'link' : 'tab',
    }))
    .filter((row) => row.text);

  const counts = { workspaces: 0, rules: 0, budgets: budgetPairs.length, notes: 0 };
  store.update((data) => {
    const wsBefore = Array.isArray(data.workspaces) ? data.workspaces : [];
    const nextWs = [...wsBefore];
    for (const row of wsRows) {
      const at = nextWs.findIndex((x) => String(x?.name ?? '').toLocaleLowerCase() === row.name.toLocaleLowerCase());
      if (at >= 0) nextWs[at] = { ...nextWs[at], ...row, tabs: row.tabs, at: Date.now() };
      else {
        nextWs.unshift({ id: store.nextId('ws'), name: row.name, tabs: row.tabs, at: Date.now() });
        counts.workspaces += 1;
      }
    }
    data.workspaces = nextWs.slice(0, 20);

    const rulesBefore = Array.isArray(data.censor?.rules) ? data.censor.rules : [];
    const seen = new Set(rulesBefore.map((row) => row?.host).filter(Boolean));
    const fresh = [];
    for (const host of hosts) {
      if (seen.has(host) || fresh.some((row) => host.endsWith(`.${row.host}`) || row.host.endsWith(`.${host}`))) continue;
      seen.add(host);
      fresh.push({ id: store.nextId('cn'), host, at: Date.now() });
      counts.rules += 1;
    }
    data.censor.rules = [...fresh, ...rulesBefore].slice(0, censor.MAX_RULES);

    const budgets = data.censor.budgets && typeof data.censor.budgets === 'object' ? data.censor.budgets : {};
    for (const [host, minutes] of budgetPairs) budgets[host] = minutes;
    data.censor.budgets = budgets;

    const notesBefore = Array.isArray(data.notes) ? data.notes : [];
    const fingerprint = (row) => `${row.host}|${row.text.toLocaleLowerCase()}`;
    const known = new Set(notesBefore.map(fingerprint));
    const freshNotes = [];
    for (const row of noteRows) {
      if (known.has(fingerprint(row))) continue;
      known.add(fingerprint(row));
      freshNotes.push({ ...row, id: store.nextId('n'), at: Date.now() });
      counts.notes += 1;
    }
    data.notes = [...freshNotes, ...notesBefore].slice(0, 200);
  });

  return { ok: true, counts, added: counts, exportedAt: parsed.exportedAt, file };
}

module.exports = { FORMAT, PACK_VERSION, suggestedName, collect, validate, read, exportPack, importPack };
