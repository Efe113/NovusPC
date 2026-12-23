'use strict';

/**
 * Çalışma alanları (1.3.0).
 *
 * Adlandırılmış sekme kümeleri: her küme bir ad, sekme listesi (adres, başlık, sabit) ve son kayıt
 * zamanı taşır. Kümeler `novus-data.json` içindeki `workspaces` dizisinde durur; şekil doğrulaması
 * `store.load()` içinde yapılır (yalnızca açılabilir adresler, en fazla 12 sekme, 20 küme).
 *
 * Bu modül yalnızca kaydı yönetir: sekme açmak/kapatmak `TabManager.applyWorkspace` işidir, çünkü
 * asıl sahip açık sekmelerdir. Aynı adla ikinci kayıt (büyük/küçük harf duyarsız) yeni satır açmaz,
 * mevcut kümeyi günceller — düzeni değiştirdikten sonra "Kaydet" aynı zamanda yenileme demektir.
 */

const store = require('./store');
const lang = require('./lang');

const MAX_WORKSPACES = 20;
const MAX_TABS = 12;
const MAX_NAME = 80;
const MAX_TITLE = 300;
const RESTORABLE = /^(https?:\/\/|about:blank$)/i;

function cleanName(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
}

function cleanTabs(tabs) {
  return (Array.isArray(tabs) ? tabs : [])
    .map((tab) => ({
      url: String(tab?.url ?? '').trim(),
      title: String(tab?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE),
      pinned: Boolean(tab?.pinned),
    }))
    .filter((tab) => RESTORABLE.test(tab.url))
    .slice(0, MAX_TABS);
}

function rows() {
  return Array.isArray(store.get().workspaces) ? store.get().workspaces : [];
}

/** Kayıtlı kümeler (en yeni üstte). */
function list() {
  const items = rows();
  return { ok: true, items, total: items.length };
}

function get(id) {
  return rows().find((row) => row?.id === id) ?? null;
}

/**
 * Açık sekmeleri bir adla kaydet. Aynı ad (büyük/küçük harf duyarsız) varsa yerinde güncellenir;
 * yoksa en üste yeni küme eklenir. Dolu ad, boş sekme listesi ve küme sınırı hata döndürür.
 * @param {string} name
 * @param {Array<{url:string, title?:string, pinned?:boolean}>} tabs
 * @returns {{ok?: boolean, updated?: boolean, item?: object, items?: object[], error?: string}}
 */
function save(name, tabs) {
  const clean = cleanName(name);
  if (!clean) return { error: lang.t('ws.errName') };
  const cleanRows = cleanTabs(tabs);
  if (!cleanRows.length) return { error: lang.t('ws.errEmpty') };
  const existing = rows();
  const match = existing.find((row) => row?.name && row.name.toLocaleLowerCase() === clean.toLocaleLowerCase());
  if (!match && existing.length >= MAX_WORKSPACES) return { error: lang.t('ws.errLimit', { limit: MAX_WORKSPACES }) };
  let saved = null;
  let items = [];
  store.update((data) => {
    const before = Array.isArray(data.workspaces) ? data.workspaces : [];
    if (match) {
      saved = { ...match, name: clean, tabs: cleanRows, at: Date.now() };
      items = before.map((row) => (row.id === match.id ? saved : row));
    } else {
      saved = { id: store.nextId('ws'), name: clean, tabs: cleanRows, at: Date.now() };
      items = [saved, ...before];
    }
    data.workspaces = items.slice(0, MAX_WORKSPACES);
  });
  return { ok: true, updated: Boolean(match), item: saved, items };
}

/** Tek kümeyi siler; yanıt taze listeyi taşır. */
function remove(id) {
  let removed = false;
  let items = [];
  store.update((data) => {
    const before = Array.isArray(data.workspaces) ? data.workspaces : [];
    items = before.filter((row) => row?.id !== id);
    removed = items.length !== before.length;
    data.workspaces = items;
  });
  return { ok: removed, items, total: items.length };
}

module.exports = { list, get, save, remove, MAX_WORKSPACES, MAX_TABS, MAX_NAME };
