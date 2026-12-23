'use strict';

/**
 * Göz atma geçmişi (1.3.0).
 *
 * Gömülü sekmelerde yapılan her ana çerçeve gezintisi buraya düşer: en yeni kayıt üstte, aynı
 * adres arka arkaya tekrarlanınca yeni satır açılmaz, yalnızca zamanı tazelenir. Başlık
 * `did-navigate` anında henüz gelmediği için önce boş kalır; `page-title-updated` gelince
 * `retitle` en yeni eşleşen satırı tamamlar.
 *
 * `--shot=` gerçek kullanıcı profilini kullanır: ekran görüntüsü çekmek kimsenin geçmişine satır
 * yazmamalı. `--selftest` ise geçici profilde çalışır ve kaydın kendisini sınar.
 */

const store = require('./store');

const MAX_ENTRIES = 500;
const RESTORABLE = /^https?:\/\//i;

function quiet() {
  return process.argv.some((arg) => arg.startsWith('--shot='));
}

function titleOf(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
}

/**
 * Kaydet (ya da en üstteki aynı adresin zamanını tazele).
 * @param {string} url
 * @param {string} [title]
 * @returns {object|null} yazılan satır
 */
function record(url, title = '') {
  const href = String(url ?? '').trim();
  if (!RESTORABLE.test(href) || quiet()) return null;
  const cleanTitle = titleOf(title);
  const now = Date.now();
  let entry = null;
  store.update((data) => {
    const rows = Array.isArray(data.history) ? data.history : [];
    const top = rows[0];
    if (top && top.url === href) {
      top.at = now;
      if (cleanTitle) top.title = cleanTitle;
      entry = top;
      return;
    }
    entry = { id: store.nextId('h'), url: href, title: cleanTitle, at: now };
    data.history = [entry, ...rows].slice(0, MAX_ENTRIES);
  });
  return entry;
}

/** Sayfa başlığı gezintiden sonra gelir: en yeni eşleşen satırın başlığını tamamlar. */
function retitle(url, title) {
  const href = String(url ?? '').trim();
  const cleanTitle = titleOf(title);
  if (!RESTORABLE.test(href) || !cleanTitle || quiet()) return false;
  const data = store.get();
  const rows = Array.isArray(data.history) ? data.history : [];
  const row = rows.find((entry) => entry && entry.url === href);
  if (!row || row.title === cleanTitle) return false;
  row.title = cleanTitle;
  store.save();
  return true;
}

/**
 * Geçmişi süzerek döndürür (en yeni üstte).
 * @param {string} [query]
 * @returns {{items: object[], total: number}}
 */
function list(query = '') {
  const rows = Array.isArray(store.get().history) ? store.get().history : [];
  const needle = String(query ?? '').trim().toLocaleLowerCase();
  const items = needle
    ? rows.filter((row) => `${row.title ?? ''} ${row.url ?? ''}`.toLocaleLowerCase().includes(needle))
    : rows;
  return { items, total: rows.length };
}

/** Tek kaydı kaldırır; yanıt taze listeyi taşır. */
function remove(id) {
  let removed = false;
  let rows = [];
  store.update((data) => {
    const before = Array.isArray(data.history) ? data.history : [];
    rows = before.filter((row) => row?.id !== id);
    removed = rows.length !== before.length;
    data.history = rows;
  });
  return { ok: removed, items: rows, total: rows.length };
}

/** Bütün geçmişi siler. */
function clear() {
  store.update((data) => { data.history = []; });
  return { ok: true, items: [], total: 0 };
}

module.exports = { record, retitle, list, remove, clear, MAX_ENTRIES };
