'use strict';

/**
 * Sansür sistemi (1.4.0).
 *
 * Üç şeyi tek belgede tutar: sansürlenen adres listesi (`rules`), site başına günlük süre limiti
 * (`budgets` + `usage`) ve listeyi elle değiştirmeyi engelleyen PIN (`pinHash`/`pinSalt`). Hepsi
 * `novus-data.json` içindeki `censor` anahtarında durur; şekil temizliği `store.load()` yapar,
 * bu modül yalnızca okunur hâliyle çalışır.
 *
 * Bir sekmenin sansürlenmesi `src/main/tabs.js` işidir: adres burada eşleşir, sekme orada görünümünü
 * yitirir ve şerit "bu sekme sansürlenmiştir" der. Bu modül sekme diye bir şey bilmez.
 *
 * PIN kapısı: `pinSalt` boşsa liste korumasızdır ve her değişiklik hemen uygulanır. PIN konulunca
 * listeyi değiştirmek, limiti silmek ve anahtarı kapatmak önce `unlock` ister. Kilit yalnızca
 * bellekte tutulur (`unlocked`), yani uygulama yeniden başlayınca kendiliğinden kapanır — kalıcı bir "açık
 * bırakma" yolu bilinçli olarak yoktur.
 */

const crypto = require('node:crypto');
const store = require('./store');
const lang = require('./lang');

/** Kaç adres sansürlenebilir; en eski kural sınır dolunca yerini bırakmaz, yeni ekleme reddedilir. */
const MAX_RULES = 200;
/** Not uzunluğu ve not sayısı (src/main/notes.js ile aynı çatı). */
const MAX_NOTE = 2000;
/** Günlük süre limiti için seçilebilir dakikalar; 0 "limitsiz" demektir. */
const BUDGET_CHOICES = [0, 5, 10, 15, 30, 60];
/** Kaç saniyelik dilimler halinde sayaç işlenir (src/main/tabs.js bu aralığı çağırır). */
const USAGE_TICK_MS = 15 * 1000;
const PIN_MIN = 4;
const PIN_MAX = 8;
/** Bir etki alanı satırı en fazla bu kadar uzun olabilir (RFC 1035 toplam 253). */
const MAX_HOST = 253;
const HOST_RE = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

/** PIN doğrulanınca açılan bellek kilidi; uygulamayı yeniden başlatınca kapanır. */
let unlocked = false;

function doc() {
  const raw = store.get().censor;
  return raw && typeof raw === 'object' ? raw : {};
}

/**
 * Adresten sansür anahtarı olan etki alanını çıkarır.
 *
 * Kullanıcı hem tam adresi ("https://www.example.com/a?b=1") hem çıplak alanı
 * ("example.com") yazabilir; ikisi de aynı satıra inmeli. Port ve kullanıcı adı atılır,
 * büyük/küçük harf fark etmez, `www.` düşürülmez çünkü bazı siteler anahtarı öyle kullanır.
 * @param {string} input
 * @returns {string} boş string geçerli bir alan üretilemediği anlamındadır
 */
function hostOf(input) {
  const raw = String(input ?? '').trim().toLocaleLowerCase();
  if (!raw) return '';
  let candidate = raw;
  if (/^[a-z][a-z0-9+.-]*:/i.test(candidate)) {
    try {
      candidate = new URL(candidate).hostname;
    } catch {
      return '';
    }
  } else {
    candidate = candidate.split('/')[0].split('?')[0].split('#')[0];
  }
  candidate = candidate.replace(/^[^.]+@/, '').split(':')[0].replace(/\.$/, '');
  if (!candidate || candidate.length > MAX_HOST) return '';
  /* IP adresi de sansürlenebilir bir anahtardır; HOST_RE onu reddeder, ayrı bırakılır. */
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(candidate)) return candidate;
  return HOST_RE.test(candidate) ? candidate : '';
}

/** Kayıtlı kurallar (en yeni üstte). */
function list() {
  const items = Array.isArray(doc().rules) ? doc().rules : [];
  return { ok: true, items, total: items.length };
}

/**
 * Bir adres sansürlü mü? Eşleşme alanın kendisi ya da kayıtlı bir üst alanın alt kümesiyse doğrudur:
 * `example.com` kuralı `www.example.com` ve `a.b.example.com` adreslerini de kapatır,
 * `notexample.com` adresini kapatmaz.
 * @returns {{host: string, rule: object}|null}
 */
function match(url) {
  if (doc().enabled === false) return null;
  const host = hostOf(url);
  if (!host) return null;
  const rules = Array.isArray(doc().rules) ? doc().rules : [];
  const rule = rules.find((row) => row?.host && (host === row.host || host.endsWith(`.${row.host}`)));
  return rule ? { host, rule } : null;
}

function isBlocked(url) {
  return Boolean(match(url));
}

/**
 * Adres ya da alan ekle. Zaten sansürlüyse yeni satır açılmaz; alanı üst kural kapsıyorsa da
 * gereksiz satır üretilmez ve kullanıcıya gerekçe söylenir.
 *
 * Kısıtlama *getirmek* PIN istemez: kapı yalnızca kısıtlamayı kaldıran yollarda (`remove`, `clear`,
 * `setEnabled(false)`, limiti sıfırlamak) sorulur. Aksi hâlde liste kendi başına bir şey ifade
 * etmezdi — yeni sekme ekler gibi sansür de eklenemez olurdu.
 * @param {string} input
 * @returns {{ok?: boolean, item?: object, items?: object[], total?: number, already?: boolean, error?: string}}
 */
function add(input) {
  const host = hostOf(input);
  if (!host) return { error: lang.t('censor.errHost') };
  const rules = Array.isArray(doc().rules) ? doc().rules : [];
  const exact = rules.find((row) => row?.host === host);
  if (exact) return { ok: true, already: true, item: exact, items: rules, total: rules.length, error: lang.t('censor.already') };
  const covered = rules.find((row) => row?.host && host.endsWith(`.${row.host}`));
  if (covered) {
    return { ok: true, already: true, item: covered, items: rules, total: rules.length, error: lang.t('censor.covered', { host: covered.host }) };
  }
  if (rules.length >= MAX_RULES) return { error: lang.t('censor.errLimit', { limit: MAX_RULES }) };
  const item = { id: store.nextId('cn'), host, at: Date.now() };
  /* Üst alanı kapsayan alt satırlar gereksizdir: `a.example.com` eklendiğinde `example.com`
     satırı artık hiçbir şeyi tek başına engellmiyor. */
  const narrower = rules.filter((row) => row?.host && row.host.endsWith(`.${host}`)).map((row) => row.host);
  let rows = [];
  store.update((data) => {
    const before = Array.isArray(data.censor.rules) ? data.censor.rules : [];
    rows = [item, ...before.filter((row) => !narrower.includes(row?.host))];
    data.censor.rules = rows;
  });
  return { ok: true, item, items: rows, total: rows.length, dropped: narrower.length };
}

/** Tek kuralı kaldırır. Kilitli listelerde `pin` ya da önceki bir `unlock` gerekir. */
function remove(id, options = {}) {
  const gate = checkPin(options.pin);
  if (gate) return { error: gate };
  let removed = false;
  let items = [];
  store.update((data) => {
    const before = Array.isArray(data.censor.rules) ? data.censor.rules : [];
    items = before.filter((row) => row?.id !== id);
    removed = items.length !== before.length;
    data.censor.rules = items;
  });
  return { ok: removed, items, total: items.length };
}

/** Tüm listeyi siler; günlük kullanım sayacı da sıfırlanır, böylece limit hemen yeniden işler. */
function clear(options = {}) {
  const gate = checkPin(options.pin);
  if (gate) return { error: gate };
  store.update((data) => {
    data.censor.rules = [];
    data.censor.usage = { day: today(), seconds: {} };
  });
  return { ok: true, items: [], total: 0 };
}

/** Anahtar açık/kapalı. Kapatmak da liste değiştirmek sayılır, o yüzden kapıdan geçer. */
function setEnabled(value, options = {}) {
  const gate = checkPin(options.pin);
  if (gate) return { error: gate };
  store.update((data) => { data.censor.enabled = Boolean(value); });
  return { ok: true, enabled: Boolean(value), ...status() };
}

/* --------------------------------------------------------------- daily budget */

/** `YYYY-MM-DD` (yerel tarih): limitler gün üzerinden sayıldığı için tek biçim burada tutulur. */
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function budgetRows() {
  const raw = doc().budgets;
  return raw && typeof raw === 'object' ? raw : {};
}

/** Limiti olan alanlar, dakikasıyla birlikte. */
function budgets() {
  const rows = budgetRows();
  return Object.keys(rows)
    .filter((host) => Number(rows[host]) > 0)
    .map((host) => ({ host, minutes: Number(rows[host]), seconds: usedSeconds(host) }));
}

/** Bir alanın günlük dakikası; 0 limitsiz demektir. */
function budgetFor(host) {
  const clean = String(host ?? '').toLocaleLowerCase();
  const value = Number(budgetRows()[clean]);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Günlük limiti ayarla. Yalnızca sansürlü ya da daha önce görülmüş bir alan için anlam taşır;
 * `minutes` 0 ise limit kaldırılır.
 * @returns {{ok?: boolean, error?: string, host?: string, minutes?: number, items?: object[]}}
 */
function setBudget(input, minutes, options = {}) {
  const host = hostOf(input);
  if (!host) return { error: lang.t('censor.errHost') };
  const raw = Number(minutes);
  const value = BUDGET_CHOICES.includes(raw) ? raw : 0;
  /* Limit koymak her zaman serbest, var olan limiti kaldırmak PIN kapısından geçer. */
  if (!value && budgetFor(host)) {
    const gate = checkPin(options.pin);
    if (gate) return { error: gate };
  }
  store.update((data) => {
    const rows = data.censor.budgets && typeof data.censor.budgets === 'object' ? data.censor.budgets : {};
    if (value > 0) rows[host] = value;
    else delete rows[host];
    data.censor.budgets = rows;
  });
  return { ok: true, host, minutes: value, items: budgets() };
}

/** Bugün bir alan için kaç saniye birikti. */
function usedSeconds(host) {
  const usage = doc().usage;
  if (!usage || typeof usage !== 'object' || usage.day !== today()) return 0;
  const rows = usage.seconds && typeof usage.seconds === 'object' ? usage.seconds : {};
  return Math.max(0, Number(rows[String(host).toLocaleLowerCase()]) || 0);
}

/**
 * Süre ekler. Gün değişince sayacı devralır — "yarın aynı saat" değil "yarın gece yarısı"
 * kuralı budur.
 * @returns {{day: string, seconds: number}}
 */
function addUsage(host, seconds) {
  const clean = String(host ?? '').toLocaleLowerCase();
  const step = Math.max(0, Math.round(Number(seconds) || 0));
  if (!clean || !step) return { day: today(), seconds: usedSeconds(clean) };
  const day = today();
  let total = 0;
  store.update((data) => {
    const usage = data.censor.usage && typeof data.censor.usage === 'object' ? data.censor.usage : {};
    const rows = usage.day === day && usage.seconds && typeof usage.seconds === 'object' ? usage.seconds : {};
    rows[clean] = (Number(rows[clean]) || 0) + step;
    total = rows[clean];
    data.censor.usage = { day, seconds: rows };
  });
  return { day, seconds: total };
}

/** Limit doldu mu? Kalan saniye `-1` limitsiz demektir. */
function overBudget(host) {
  const limit = budgetFor(host);
  if (!limit) return false;
  return usedSeconds(host) >= limit * 60;
}

function remainingSeconds(host) {
  const limit = budgetFor(host);
  if (!limit) return -1;
  return Math.max(0, limit * 60 - usedSeconds(host));
}

/* --------------------------------------------------------------------- PIN */

function hashPin(pin, salt) {
  return crypto.scryptSync(String(pin), String(salt), 64).toString('hex');
}

/** PIN kurulmuş mu? (Kilitli mi değil: kurulup bugün çözülmüş bir PIN de "kurulu"dur.) */
function hasPin() {
  return Boolean(doc().pinHash && doc().pinSalt);
}

/** Liste şu an korumalı mı: PIN var ve bu oturumda henüz çözülmedi. */
function isLocked() {
  return hasPin() && !unlocked;
}

/**
 * Kapı yanıtı: `null` işlem serbest, string hata mesajı.
 * @param {string} [pin]
 * @returns {string|null}
 */
function checkPin(pin) {
  if (!isLocked()) return null;
  const value = String(pin ?? '');
  if (!value) return lang.t('censor.pinNeeded');
  if (!verify(value)) {
    unlocked = false;
    return lang.t('censor.pinWrong');
  }
  unlocked = true;
  return null;
}

function verify(pin) {
  const rows = doc();
  if (!rows.pinHash || !rows.pinSalt) return false;
  try {
    const mine = Buffer.from(hashPin(pin, rows.pinSalt), 'hex');
    const saved = Buffer.from(String(rows.pinHash), 'hex');
    return mine.length === saved.length && crypto.timingSafeEqual(mine, saved);
  } catch {
    return false;
  }
}

/**
 * PIN belirle. Kısa PIN reddedilir; ikinci kez konulmak istenirse önce doğrulanmalı ki
 * listeyi kilitleyen kişi unuttuysa bir başkası PIN'i ezemesin.
 */
function setPin(pin, options = {}) {
  const value = String(pin ?? '').trim();
  if (value.length < PIN_MIN || value.length > PIN_MAX) {
    return { error: lang.t('censor.pinLen', { min: PIN_MIN, max: PIN_MAX }) };
  }
  if (hasPin() && !verify(String(options.old ?? ''))) {
    return { error: options.old == null || options.old === '' ? lang.t('censor.pinNeeded') : lang.t('censor.pinWrong') };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  store.update((data) => {
    data.censor.pinSalt = salt;
    data.censor.pinHash = hashPin(value, salt);
  });
  unlocked = true;
  return { ok: true, ...status() };
}

/** PIN'i çözer; doğruysa işlem tamam, yanlışsa mesaj. */
function unlock(pin) {
  if (!hasPin()) { unlocked = true; return { ok: true, ...status() }; }
  if (!verify(pin)) return { ok: false, error: lang.t('censor.pinWrong'), ...status() };
  unlocked = true;
  return { ok: true, ...status() };
}

/** Kilidi tekrar kapat (aynı oturumda "çıkış"). */
function lock() {
  unlocked = false;
  return { ok: true, ...status() };
}

/** PIN'i kaldırır; liste korumasız hâle döner. */
function clearPin(pin) {
  if (!hasPin()) return { ok: true, ...status() };
  if (!verify(pin)) return { error: lang.t('censor.pinWrong'), ...status() };
  store.update((data) => {
    data.censor.pinHash = '';
    data.censor.pinSalt = '';
  });
  unlocked = false;
  return { ok: true, ...status() };
}

/**
 * Adresi kapatan kuralı kaldırır. Sansürlü sekmenin kartı adresi bilmediği için (kasıtlı) arayüz
 * yalnızca sekme kimliğini bilir; kuralı düşüren her iki yol da buradan geçer.
 */
function removeFor(url, options = {}) {
  const hit = match(url) ?? (hostOf(url) ? { rule: { host: hostOf(url) } } : null);
  const host = hit?.rule?.host;
  if (!host) return { ok: false, error: lang.t('censor.notListed') };
  return remove(hit.rule.id ?? host, options);
}

/* ------------------------------------------------------------------ summary */

/** Kartın ve şeridin bir kez okuduğu özet. */
function status() {
  const rows = Array.isArray(doc().rules) ? doc().rules : [];
  return {
    enabled: doc().enabled !== false,
    total: rows.length,
    rules: rows,
    hasPin: hasPin(),
    locked: isLocked(),
    budgetCount: budgets().length,
    budgets: budgets(),
    day: today(),
  };
}

/** Saklı PIN tuzunu/başını dışa aktarımda taşımamak için sadece şekli döndürür. */
function publicShape() {
  const rows = Array.isArray(doc().rules) ? doc().rules : [];
  return {
    enabled: doc().enabled !== false,
    rules: rows.map((row) => ({ host: row.host, at: Number(row.at) || 0 })),
    budgets: budgetRows(),
  };
}

module.exports = {
  MAX_RULES, MAX_HOST, BUDGET_CHOICES, USAGE_TICK_MS, PIN_MIN, PIN_MAX,
  hostOf, list, match, isBlocked, add, remove, removeFor, clear, setEnabled,
  today, budgets, budgetFor, setBudget, usedSeconds, addUsage, overBudget, remainingSeconds,
  hasPin, isLocked, setPin, unlock, lock, clearPin, status, publicShape,
};
