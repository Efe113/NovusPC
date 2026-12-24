'use strict';

/**
 * Sekme ve bağlantı notları (1.4.0).
 *
 * Kısa metin parçaları: bir sekmenin adresine ya da Hub'daki bir bağlantıya yapıştırılır, sonra
 * tek kutudan aranabilir. Kayıt `novus-data.json` içindeki `notes` dizisinde durur; şekil
 * temizliğini `store.load()` yapar (boş metin satırı yok, en fazla 200 satır, en yeni üstte).
 *
 * Not bir sekmenin *içeriği* değil, kullanıcının ona iliştirdiği etikettir: sekme kapanınca
 * silinmez, adres kaldığı sürece bir daha ki sefere yine görünür. Bu yüzden anahtar olarak
 * tam adresin yanında etki alanı da taşınır — şeritteki rozet alan üzerinden eşleşir, böylece
 * sayfa içinde gezinmek rozeti kaybettirmez.
 */

const store = require('./store');
const lang = require('./lang');
const censor = require('./censor');

const MAX_NOTES = 200;
const MAX_TEXT = 2000;

function rows() {
  return Array.isArray(store.get().notes) ? store.get().notes : [];
}

function cleanText(value) {
  return String(value ?? '').replace(/\r/g, '').trim().slice(0, MAX_TEXT);
}

/**
 * Notlar (en yeni üstte). `query` hem metni hem adresi/başlığı tarar.
 * @param {string} [query]
 * @param {string} [host] yalnızca bu alanın satırları
 * @returns {{ok: true, items: object[], total: number}}
 */
function list(query = '', host = '') {
  const all = rows();
  const needle = String(query ?? '').trim().toLocaleLowerCase();
  const wanted = String(host ?? '').toLocaleLowerCase();
  let items = all;
  if (needle) items = items.filter((row) => `${row.text} ${row.title} ${row.url} ${row.host}`.toLocaleLowerCase().includes(needle));
  if (wanted) items = items.filter((row) => row.host === wanted || row.host.endsWith(`.${wanted}`));
  return { ok: true, items, total: all.length };
}

/** Bir adresin alanına iliştirilmiş not var mı? Şerit rozeti bunu sorar. */
function hasFor(url) {
  const host = censor.hostOf(url);
  if (!host) return false;
  return rows().some((row) => row.host && (row.host === host || row.host.endsWith(`.${host}`)));
}

/**
 * Not ekle. Metin boşsa ve sekmenin adresi yoksa kayıt açılmaz.
 * @param {{text: string, url?: string, title?: string, kind?: 'tab'|'link'}} payload
 */
function add(payload = {}) {
  const text = cleanText(payload.text);
  if (!text) return { error: lang.t('note.errEmpty') };
  const url = String(payload.url ?? '').trim().slice(0, 500);
  const host = censor.hostOf(url);
  const item = {
    id: store.nextId('n'),
    text,
    url,
    host,
    title: String(payload.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
    kind: payload.kind === 'link' ? 'link' : 'tab',
    at: Date.now(),
  };
  let items = [];
  store.update((data) => {
    items = [item, ...(Array.isArray(data.notes) ? data.notes : [])].slice(0, MAX_NOTES);
    data.notes = items;
  });
  return { ok: true, item, items, total: items.length };
}

/** Metni düzenler; kayıt artık yoksa hata. */
function update(id, text) {
  const clean = cleanText(text);
  if (!clean) return { error: lang.t('note.errEmpty') };
  let found = false;
  let items = [];
  store.update((data) => {
    const before = Array.isArray(data.notes) ? data.notes : [];
    items = before.map((row) => {
      if (row?.id !== id) return row;
      found = true;
      return { ...row, text: clean, at: Date.now() };
    });
    data.notes = items;
  });
  return { ok: found, items, total: items.length, error: found ? undefined : lang.t('note.missing') };
}

/** Tek satırı siler; yanıt taze listeyi taşır. */
function remove(id) {
  let removed = false;
  let items = [];
  store.update((data) => {
    const before = Array.isArray(data.notes) ? data.notes : [];
    items = before.filter((row) => row?.id !== id);
    removed = items.length !== before.length;
    data.notes = items;
  });
  return { ok: removed, items, total: items.length };
}

/** Bütün notları siler. */
function clear() {
  store.update((data) => { data.notes = []; });
  return { ok: true, items: [], total: 0 };
}

module.exports = { MAX_NOTES, MAX_TEXT, list, hasFor, add, update, remove, clear };
