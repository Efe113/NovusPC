'use strict';

/**
 * +18 motor kapısı (1.4.5).
 *
 * Yetişkin arama motorları `src/main/engines.js` içinde `adult: true` bayrağıyla durur. Bu modül
 * o bayrağı tek yerden okunan bir tercihe (`settings.adultEngines`) bağlar ve ana süreçteki her
 * sınırda aynı soruyu sorar: "bu liste şu an görünebilir mi?"
 *
 * Kural bilinçli olarak tek yönlü sıkı:
 *  • Açmak yalnızca `confirm === true` ile olur — arayüzün onay kutusu işaretlenmeden istek
 *    ana sürece ulaşsa bile reddedilir. Yani kapı tek başına bir düğmeyle değil, gerçek onayla açılır.
 *  • Kapatmak her zaman serbesttir ve tek tıkla olur. Gizlemek onay istemez.
 *  • Kapalıyken bu motorlar hiçbir sınırdan geçmez: `data:get` yığınına, arama planına,
 *    `!bang` havuzuna, palet satırlarına girmezler. Yani sızıntıyı arayüz değil veri engeller.
 *
 * Tercih `novus-data.json` içinde durur; yedekleme ve tasarım/veri paketleri diğer ayarlarla
 * birlikte onu da taşır. İçerik tarafında hiçbir şey yapılmaz: Novus yalnızca arama adresi üretir,
 * açılıp açılmayacağı kullanıcının kendi seçimidir.
 */

const store = require('./store');
const { ADULT_ENGINES, ADULT_SETTING, isAdultEngine, visibleEngines } = require('./engines');

/** Kaç motor kapının arkasında bekliyor. */
const COUNT = ADULT_ENGINES.length;

/** Tercih okundu; yalnızca `true` (ve perde çekimlerinin `--set=` stringi) açığa çıkarır. */
function unlocked(settings) {
  const value = settings?.[ADULT_SETTING];
  return value === true || value === 'true';
}

/**
 * Şu an gösterilebilir motorlar. `engines` verilmezse deponun kendi listesi okunur.
 * @param {object[]} [engines]
 * @param {object} [settings]
 */
function visible(engines = store.get().engines, settings = store.get().settings) {
  return visibleEngines(Array.isArray(engines) ? engines : [], settings);
}

/** Arayüzün ilk karede rozet ve düğme çizebilmesi için kısa durum. */
function status(settings = store.get().settings, engines = store.get().engines) {
  const list = Array.isArray(engines) ? engines : [];
  const on = unlocked(settings);
  const adult = list.filter((engine) => isAdultEngine(engine));
  return {
    unlocked: on,
    total: adult.length || COUNT,
    shown: on ? adult.length : 0,
    hidden: on ? 0 : adult.length || COUNT,
    /* Hiçbiri varsayılan açık değil; kapı açılmakla bir sorgu 18 sekmeye dağılmaz. */
    autoSelected: adult.filter((engine) => engine.enabled === true).map((engine) => engine.id),
  };
}

/**
 * Bir satıra dokunulabilir mi? Kapalıyken +18 satırı yok sayılır; bu, arayüzde olmayan bir id
 * üzerinden yapılan `upsert`/`remove` çağrılarının da cevabıdır.
 * @returns {string|null} hata metni, ya da null (serbest)
 */
function guard(engine, settings = store.get().settings) {
  if (!isAdultEngine(engine) || unlocked(settings)) return null;
  return 'Bu motor +18 kapısının arkasında; önce yaş bilgisini onaylaman gerekiyor.';
}

/**
 * Kapıyı aç/kapat. Kapatmak onay istemez, açmak ister.
 * @param {{ on: boolean, confirm?: boolean }} payload
 * @returns {{ unlocked: boolean, engines: object[], status: object }|{ error: string }}
 */
function setGate({ on, confirm } = {}) {
  const want = Boolean(on);
  if (want && confirm !== true) {
    return { error: 'Onay işaretlenmeden +18 motorlar açılamaz.' };
  }
  const settings = store.setSettings({ [ADULT_SETTING]: want });
  const data = store.get();
  return { unlocked: unlocked(settings), engines: visible(data.engines, settings), status: status(settings, data.engines) };
}

module.exports = { COUNT, ADULT_SETTING, unlocked, visible, status, guard, setGate };
