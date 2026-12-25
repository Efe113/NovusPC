'use strict';

/**
 * In-app self test: `npx electron . --selftest`
 * Runs against an isolated userData dir so it never touches real saved links.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, Menu, screen, session } = require('electron');
const links = require('./links');
const store = require('./store');
const cleaner = require('./cleaner');
const { detectBrowsers } = require('./browsers');
const { buildArgv, normalizeUrl } = require('./opener');
const { buildUrl, interpretInput, DEFAULT_ENGINES, ADULT_ENGINES, ALL_ENGINES, ADULT_CATEGORY, ADULT_SETTING, CATEGORIES, parseQuery, buildSearchSteps, validateEngine, visibleEngines, reconcileEngines } = require('./engines');
const adult = require('./adult');
const stream = require('./novus-stream');
const startup = require('./startup');
const procs = require('./procs');
const apps = require('./apps');
const disk = require('./disk');
const gpu = require('./gpu');
const profiles = require('./profiles');
const schedule = require('./schedule');
const netdiag = require('./netdiag');
const health = require('./health');
const backup = require('./backup');
const report = require('./report');
const tray = require('./tray');
const update = require('./update');
const lang = require('./lang');
const design = require('./design');
const adblock = require('./adblock');
const audio = require('./audio');
const downloads = require('./downloads');
const boost = require('./boost');
const repair = require('./repair');
const security = require('./security');
const history = require('./history');
const workspaces = require('./workspaces');
const installed = require('./installed');
const ports = require('./ports');
const defender = require('./defender');
/* 1.4.0: sansür listesi, sekme notları ve tek JSON tarayıcı paketi. */
const censor = require('./censor');
const notes = require('./notes');
const datapack = require('./datapack');
const { savedWindowBounds, resolveAddress } = require('./tabs');
const fsGeo = require('./window-fullscreen');
const { queryTree, parseRegText } = require('./win/registry');

const results = [];

/**
 * Windows holds a freshly written download file (or the directory that keeps it) for a short moment
 * after the transfer handle is released, and `rmSync` then answers ENOTEMPTY/EBUSY. Every sandbox
 * folder in this run is throwaway, so the removal is retried instead of failing an unrelated check.
 */
function wipe(target) {
  const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch { /* still held: try again */ }
    if (!fs.existsSync(target)) return true;
    nap(150);
  }
  return !fs.existsSync(target);
}

/** reg.exe helper for the startup / procs sandbox round-trips below. */
function regExe(args) {
  return new Promise((resolve) => {
    const child = spawn('reg.exe', args, { windowsHide: true });
    let out = '';
    child.stdout?.on('data', (chunk) => { out += chunk; });
    child.stderr?.on('data', (chunk) => { out += chunk; });
    child.on('error', () => resolve({ code: 1, out }));
    child.on('close', (code) => resolve({ code, out }));
  });
}

async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
    console.log(`  FAIL  ${name} → ${err.message}`);
  }
}

async function runSelfTest({ tabs, mounted = false, probe = null, rendererErrors = [], getWindow = null }) {
  console.log('\n=== Novus self test ===');

  await check('store persists to disk under the Novus name', () => {
    store.setSettings({ tabHome: 'https://example.com' });
    assert.equal(path.basename(store.file), 'novus-data.json');
    const raw = fs.readFileSync(store.file, 'utf8');
    assert.ok(raw.includes('https://example.com'));
  });

  await check('shell preferences have safe defaults', () => {
    const { settings } = store.load();
    assert.ok(['pills', 'chrome', 'compact', 'vertical', 'switcher'].includes(settings.tabLayout), 'tabLayout default invalid');
    assert.equal(typeof settings.sidebarCollapsed, 'boolean');
    assert.ok(['grid', 'list'].includes(settings.hubView), 'hubView default invalid');
    assert.ok(Array.isArray(settings.recentCommands));
    assert.ok(Array.isArray(settings.recentQueries));
    // 0.8.0: both new switches ship on, and they are booleans so `!== false` guards work.
    assert.equal(typeof settings.closeToTray, 'boolean');
    assert.equal(typeof settings.weeklyReport, 'boolean');
    assert.equal(typeof store.get().trayHintAt, 'number', 'trayHintAt sayı değil');
    // 0.9.0: the language ships unanswered so the first launch asks once. For the update sources
    // the invariant is *no request without a click*: nothing checks on its own, and only
    // `updateRepo` is pre-filled — with the product's own public release feed, so an installed
    // Novus has somewhere to look. `updateUrl`/`updateDir` stay empty because they outrank the
    // repo in pickSource() and would silently hide it. Read from the shipped defaults — the
    // self-test profile survives between runs.
    const fresh = store.defaultSettings();
    assert.equal(fresh.lang, 'tr', 'varsayılan dil Türkçe değil');
    assert.equal(fresh.langAsked, false, 'ilk soru zaten cevaplı doğuyor');
    assert.equal(fresh.updateArmed, false, 'kurulum onayı açık doğuyor');
    assert.equal(fresh.updateChannel, 'stable', 'kanal kararlı değil');
    for (const key of ['updateUrl', 'updateDir']) {
      assert.equal(fresh[key], '', `${key} dolu doğuyor`);
    }
    assert.match(fresh.updateRepo, /^[\w.-]+\/[\w.-]+$/, `varsayılan depo adresi owner/repo değil: ${fresh.updateRepo}`);
    // The default feed and the published package must be the same repository, or the card would
    // look for releases in a place nobody uploads to.
    const repoUrl = String(require(path.join(__dirname, '..', '..', 'package.json')).repository?.url ?? '');
    assert.ok(repoUrl.includes(fresh.updateRepo), `package.json repository ${repoUrl} ile varsayılan depo ${fresh.updateRepo} aynı değil`);
    for (const key of ['lang', 'langAsked', 'updateUrl', 'updateRepo', 'updateDir', 'updateChannel', 'updateArmed']) {
      assert.ok(key in settings, `kayıtlı profilde ${key} yok`);
    }
  });

  await check('link add → read → update → delete', () => {
    const added = links.add({ title: 'Test', url: 'example.com/a', group: 'G1' });
    assert.ok(added.link, 'add failed');
    assert.equal(added.link.url, 'https://example.com/a', 'bare host should get https');
    const updated = links.update(added.link.id, { favorite: true });
    assert.equal(updated.link.favorite, true);
    assert.equal(links.toggleFavorite(added.link.id).link.favorite, false);
    assert.ok(links.list().some((l) => l.id === added.link.id));
    assert.ok(links.remove(added.link.id).removed);
    assert.ok(!links.list().some((l) => l.id === added.link.id));
  });

  await check('invalid url rejected', () => {
    assert.ok(links.add({ title: 'nope', url: 'not a url at all' }).error);
  });

  await check('normalizeUrl blocks non-http schemes', () => {
    assert.equal(normalizeUrl('file:///C:/Windows/system32/cmd.exe'), '');
    assert.equal(normalizeUrl('javascript:alert(1)'), '');
    assert.ok(normalizeUrl('https://ok.example/x').startsWith('https://ok.example/x'));
  });

  await check('query interpretation', () => {
    const engines = [...DEFAULT_ENGINES];
    assert.equal(interpretInput('https://a.b/c', engines).kind, 'url');
    assert.equal(interpretInput('github.com', engines).kind, 'url');
    assert.equal(interpretInput('!gh monorepo', engines).kind, 'bang');
    assert.equal(interpretInput('!gh monorepo', engines).engineId, 'github');
    assert.equal(interpretInput('en iyi fps ayarları', engines).kind, 'search');
  });

  await check('engine url building escapes query', () => {
    const github = DEFAULT_ENGINES.find((e) => e.id === 'github');
    assert.equal(buildUrl(github, 'a b&c'), 'https://github.com/search?q=a%20b%26c');
  });

  await check('engine catalogue: 30 unique engines and shortcuts', () => {
    assert.equal(DEFAULT_ENGINES.length, 30, 'motor sayısı 30 değil');
    assert.equal(new Set(DEFAULT_ENGINES.map((e) => e.id)).size, 30, 'motor kimlikleri tekil değil');
    assert.equal(new Set(DEFAULT_ENGINES.map((e) => e.shortcut)).size, 30, 'kısayollar tekil değil');
    const categories = new Set(CATEGORIES);
    for (const engine of DEFAULT_ENGINES) {
      assert.ok(categories.has(engine.category), `${engine.id}: bilinmeyen kategori ${engine.category}`);
      assert.ok(/^https:\/\//.test(engine.template) && engine.template.includes('{q}'), `${engine.id}: şablon hatalı`);
      assert.equal(typeof engine.enabled, 'boolean', `${engine.id}: enabled alanı yok`);
    }
    for (const id of ['yandex', 'kagi', 'marginalia', 'scholar', 'arxiv', 'pubmed', 'hackernews', 'pypi', 'crates', 'phind']) {
      assert.ok(DEFAULT_ENGINES.some((e) => e.id === id), `${id} motoru eklenmemiş`);
    }
    assert.ok(CATEGORIES.includes('bilim'), 'bilim kategorisi yok');
  });

  /*
   * 1.4.5 · +18 kataloğu. Kapının arkasında ne olduğunu kendisi söylemeyen bir liste yok: 54 satır,
   * tekil kimlik/kısayol, hepsi kapalı doğar. `enabled: false` bilinçli — kapıyı açmak ile her sorguyu
   * 54 sekmeye dağıtmak aynı şey değildir.
   */
  await check('adult catalogue: 54 gated engines, no id or shortcut collision', () => {
    assert.equal(ADULT_ENGINES.length, 54, '+18 motor sayısı 54 değil');
    assert.equal(ADULT_ENGINES.length, adult.COUNT, 'katalog ile kapı modülünün sayısı ayrı');
    assert.equal(ALL_ENGINES.length, DEFAULT_ENGINES.length + ADULT_ENGINES.length, 'ALL_ENGINES iki seti toplamıyor');
    assert.equal(new Set(ALL_ENGINES.map((e) => e.id)).size, ALL_ENGINES.length, '+18 kimliği mevcut motorla çakışıyor');
    assert.equal(new Set(ALL_ENGINES.map((e) => e.shortcut)).size, ALL_ENGINES.length, '+18 kısayolu mevcut motorla çakışıyor');
    const categories = new Set(CATEGORIES);
    for (const engine of ADULT_ENGINES) {
      assert.equal(engine.adult, true, `${engine.id}: adult bayrağı yok`);
      assert.equal(engine.enabled, false, `${engine.id}: +18 motoru varsayılan açık başlıyor`);
      assert.equal(engine.category, ADULT_CATEGORY, `${engine.id}: kategori +18 değil`);
      assert.ok(categories.has(engine.category), `${engine.id}: bilinmeyen kategori ${engine.category}`);
      assert.ok(/^https:\/\//.test(engine.template) && engine.template.includes('{q}'), `${engine.id}: şablon hatalı`);
      assert.ok(/^#[0-9a-f]{6}$/i.test(engine.color), `${engine.id}: plaka rengi altıgen değil`);
      assert.ok(!DEFAULT_ENGINES.some((e) => e.id === engine.id || e.shortcut === engine.shortcut), `${engine.id}: düz kataloğuyla çakışıyor`);
    }
    assert.ok(CATEGORIES.includes(ADULT_CATEGORY), '+18 kategorisi CATEGORIES içinde yok');
    assert.equal(ALL_ENGINES.filter((e) => e.adult === true).length, 54, 'bayraklı satır sayısı 54 değil');
    /* `space` bir biçim anahtarıdır: site anahtarı yolun içine koyan motorlarda `%20` reddedilir.
       Yalnızca tire/artı geçerli, başka bir değer zinciri bozar — bu yüzden burada kilitlenir. */
    const sxy = ADULT_ENGINES.find((e) => e.id === 'sxyprn');
    assert.equal(sxy?.space, '-', 'sxyprn satırında boşluk çevirisi yok');
    assert.equal(buildUrl(sxy, 'latex dress'), 'https://www.sxyprn.com/latex-dress.html', 'boşluk tireye dönüşmedi');
    assert.equal(buildUrl(sxy, 'apricot'), 'https://www.sxyprn.com/apricot.html', 'tek kelime şablonu bozuldu');
    assert.equal(buildUrl(ADULT_ENGINES[0], 'latex dress'), 'https://www.pornhub.com/video/search?search=latex%20dress', '`space` diğer motora sıçradı');
    for (const engine of ADULT_ENGINES) {
      assert.ok(engine.space === undefined || engine.space === '-' || engine.space === '+', `${engine.id}: geçersiz space`);
    }
    /* 1.5.0 · theporndude satırlarından üçü de yolu kısaltıyor: `%20` ya 403/"Access Denied" ya da
       ana sayfanın genel listesi dönüyor, tireli yol gerçek sonuç sayfası veriyor (24.12.2026). */
    for (const id of ['xmegadrive', 'czechvideo', 'neporn']) {
      assert.equal(ADULT_ENGINES.find((e) => e.id === id)?.space, '-', `${id}: boşluk çevirisi yok`);
      assert.notEqual(buildUrl(ADULT_ENGINES.find((e) => e.id === id), 'big tits').includes('%20'), true, `${id}: boşluk hâlâ %20`);
    }
    assert.equal(ADULT_ENGINES.filter((e) => e.space).length, 4, 'space taşıyan satır sayısı 4 değil');
    /* 1.5.0 · 35 yeni satırın tamamı Novus +18 plakasında: hiçbiri için marka rengi uydurulmadı. */
    const tpdIds = ['porngo', 'yespornvip', 'porn00', 'xxxfiles', 'xmoviesforyou', 'fullporner', 'pornovideoshub', 'pornslash', 'trendyporn', 'porntrex', 'xmegadrive', 'hdporn92', 'porn4days', 'freeomovie', 'pornobae', 'czechvideo', 'yespornxxx', 'watchporn', 'netfapx', 'bestporn4free', 'letsjerk', 'streamporn', 'xxvideoss', 'fullxxxmovie', 'iceporncasting', 'swingerpornfun', 'latestpornvideo', 'pornoflix', 'pornvibe', 'neporn', 'eroasmr', 'hentaiasmr', 'japaneseasmr', 'pmvtube', 'nudevista'];
    assert.equal(tpdIds.length, 35, 'theporndude satır listesi 35 değil');
    for (const id of tpdIds) {
      const engine = ADULT_ENGINES.find((e) => e.id === id);
      assert.ok(engine, `theporndude satırı katalopta yok: ${id}`);
      assert.equal(engine.color, '#7A1F2B', `${id}: marka rengi uydurulmuş gibi plaka değil`);
      assert.equal(engine.enabled, false, `${id}: kapalı doğmuyor`);
    }
  });

  /*
   * Sızıntı testi birim testi olarak yapılabilir, çünkü kural tek bir saf süzgeçte durur. Kötü
   * değerlerin hepsi kapalı sayılır; tek istisna perde çekiminin ham stringi (`"true"`).
   */
  await check('adult filter: locked settings never return the gated rows', () => {
    const plain = DEFAULT_ENGINES.length;
    assert.equal(visibleEngines(ALL_ENGINES, {}).length, plain, 'tercihsiz yığın +18 gösterdi');
    assert.equal(visibleEngines(ALL_ENGINES, undefined).length, plain, 'tanımsız ayar +18 gösterdi');
    assert.equal(visibleEngines(ALL_ENGINES, { [ADULT_SETTING]: false }).length, plain, 'false açık sayıldı');
    for (const smuggled of ['1', 1, 'yes', 'on', {}, [], 'TRUE', 'True']) {
      assert.equal(visibleEngines(ALL_ENGINES, { [ADULT_SETTING]: smuggled }).length, plain, `${JSON.stringify(smuggled)} açık sayıldı`);
    }
    assert.equal(visibleEngines(ALL_ENGINES, { [ADULT_SETTING]: true }).length, ALL_ENGINES.length, 'true kapalı kaldı');
    assert.equal(visibleEngines(ALL_ENGINES, { [ADULT_SETTING]: 'true' }).length, ALL_ENGINES.length, 'perde çekimi stringi tanınmadı');
    assert.ok(!visibleEngines(ALL_ENGINES, {}).some((e) => e.adult === true), 'kapalı listede +18 satırı var');
    /* Süzgeç listeden değil bayraktan okur: adı/kısayolu +18 gibi duran düz bir satır düşmez. */
    assert.equal(visibleEngines([{ id: 'hub-ish', shortcut: 'hub', adult: false }], {}).length, 1, 'bayraksız satır süzüldü');
    /* Bir bang kapalıyken çözümlenemez: `interpretInput` havuzu süzülmüş listeyi görür. */
    assert.equal(interpretInput('!hub test', visibleEngines(ALL_ENGINES, {})).kind, 'search', 'kapalıyken !hub çalıştı');
    assert.equal(interpretInput('!hub test', visibleEngines(ALL_ENGINES, { [ADULT_SETTING]: true })).engineId, 'pornhub', 'açıkken !hub çözümlenmedi');
    /* Arama planı da aynı havuzu kullanır: kapalıyken +18 adımı üretilemez. */
    const locked = buildSearchSteps({ query: 'apricot', engines: visibleEngines(ALL_ENGINES, {}), engineIds: ADULT_ENGINES.map((e) => e.id) });
    assert.equal(locked.steps.length, 0, 'kapalıyken +18 motorlara plan kuruldu');
  });

  /*
   * Kapının kendisi: açmak literal onay ister, kapatmak istemez. Depoya dokunmadan ölçmek için
   * mevcut tercih sonunda geri yüklenir.
   */
  await check('adult gate: opening needs a literal confirm, closing never does', () => {
    const previous = store.get().settings[ADULT_SETTING];
    adult.setGate({ on: false });
    try {
      const refused = adult.setGate({ on: true });
      assert.equal(typeof refused?.error, 'string', 'onaysız açlık reddedilmedi');
      assert.notEqual(refused?.unlocked, true, 'onaysız açlık kapıyı açtı');
      for (const weak of [false, 'true', 1, 'yes', null, undefined]) {
        const again = adult.setGate({ on: true, confirm: weak });
        assert.equal(typeof again?.error, 'string', `confirm=${JSON.stringify(weak)} kabul edildi`);
      }
      assert.equal(adult.unlocked(store.get().settings), false, 'reddedilen istek tercihi değiştirdi');
      assert.equal(adult.visible().length, DEFAULT_ENGINES.length, 'reddedilen istekten sonra liste açıldı');

      const opened = adult.setGate({ on: true, confirm: true });
      assert.equal(opened?.unlocked, true, 'onaylı açlık kapıyı açmadı');
      assert.equal(opened?.engines?.length, ALL_ENGINES.length, 'açık liste 84 motor vermedi');
      const status = opened?.status ?? {};
      assert.equal(status.total, 54, 'durum +18 sayısını bildirmiyor');
      assert.equal(status.shown, 54, 'durum gösterilen sayıyı bildirmiyor');
      assert.equal(status.hidden, 0, 'durum gizli sayıyı sıfırlamadı');
      assert.deepEqual(status.autoSelected, [], 'kapı açılmakla bir +18 motor seçili geldi');
      assert.equal(adult.guard(ADULT_ENGINES[0]), null, 'açık kapı kendi satırını engelliyor');

      const closed = adult.setGate({ on: false });
      assert.equal(closed?.unlocked, false, 'kapatma onay istedi');
      assert.equal(closed?.engines?.length, DEFAULT_ENGINES.length, 'kapatınca liste süzülmedi');
      assert.equal(closed?.status?.hidden, 54, 'kapatınca gizli sayısı 54 olmadı');
      assert.equal(typeof adult.guard(ADULT_ENGINES[0]), 'string', 'kapalı kapı kendi satırını serbest bıraktı');
      assert.equal(adult.guard(DEFAULT_ENGINES[0]), null, 'kapı düz motoru da engelliyor');
      /* Kapatma her koşulda geçerli: payload hiç olmazsa da kapı kapanır. */
      assert.equal(adult.setGate({ on: true, confirm: true }).unlocked, true, 'tekrar açma başarısız');
      assert.equal(adult.setGate({}).unlocked, false, 'boş payload kapıyı kapatmadı');
    } finally {
      store.setSettings({ [ADULT_SETTING]: previous === true });
    }
  });

  /*
   * Bayrağın kökeni kataloğun kendisidir: kullanıcı satırı düzenleyerek ya da eski bir yedeği
   * geri yükleyerek bir satırı +18 dışına (ya da içine) taşıyamaz.
   */
  await check('adult flag survives edits, restores and engine validation', () => {
    const hub = ADULT_ENGINES[0];
    /* Kullanıcı adını/şablonunu değiştirirse bayrak ve kapalı varsayılan yerinde kalır. */
    const edited = reconcileEngines([{ ...hub, name: 'Benim motorum', template: 'https://example.com/?q={q}', adult: false }], ALL_ENGINES);
    const row = edited.find((e) => e.id === hub.id);
    assert.equal(row.adult, true, 'kullanıcı düzenlemesi +18 bayrağını sildi');
    assert.equal(row.name, 'Benim motorum', 'kullanıcı düzenlemesi kayboldu');
    assert.equal(row.enabled, false, 'bayraklı satır açık duruma geçti');
    /* Özel bir satır bayrağı taklit edemez; katalogda olmayan satır düz motor olarak kalır. */
    const custom = reconcileEngines([{ id: 'benim', name: 'Benim', template: 'https://example.com/?q={q}', adult: true }], ALL_ENGINES);
    const mine = custom.find((e) => e.id === 'benim');
    assert.equal(mine?.adult, undefined, 'özel satır +18 rolüne büründü');
    assert.equal(custom.length, ALL_ENGINES.length + 1, 'özel satır listeye eklenmedi');
    assert.equal(custom.filter((e) => e.adult === true).length, 54, 'birleştirme +18 sayısını bozdu');
    /* Yerleşik satır listeden düşürülmüşse geri gelir: kapıyı kapatmak satırı kaybetmek değildir. */
    assert.ok(reconcileEngines([], ALL_ENGINES).some((e) => e.id === hub.id && e.adult === true), 'düşürülen +18 satırı geri gelmedi');
    assert.equal(reconcileEngines(null, ALL_ENGINES).length, ALL_ENGINES.length, 'bozuk liste tohumu bozdu');
    /* validateEngine beyaz listeyle yeniden kurar; bayrak yalnızca kayıtlı satırdan taşınır. */
    const carried = validateEngine({ id: hub.id, name: 'Yeni ad', template: hub.template }, ALL_ENGINES).engine;
    assert.equal(carried?.adult, true, 'upsert +18 bayrağını düşürdü');
    const copy = validateEngine({ id: hub.id, name: 'Yeni ad', template: hub.template, adult: true }, DEFAULT_ENGINES).engine;
    assert.equal(copy?.adult, undefined, 'bayrak olmayan satıra yapıştı');
    const fresh = validateEngine({ id: 'benim-x', name: 'X', template: 'https://example.com/?q={q}', adult: true }, ALL_ENGINES).engine;
    assert.equal(fresh?.adult, undefined, 'yeni motor +18 doğdu');
    /* `space` de bayrak gibi satırla gelir: düzenlemede korunur, uydurma değer beyaz listeden düşer. */
    const sxy = ADULT_ENGINES.find((e) => e.id === 'sxyprn');
    const keptSpace = validateEngine({ id: sxy.id, name: 'Yeni ad', template: sxy.template }, ALL_ENGINES).engine;
    assert.equal(keptSpace?.space, '-', 'düzenleme boşluk çevirisini düşürdü');
    const badSpace = validateEngine({ id: 'benim-y', name: 'Y', template: 'https://example.com/{q}', space: '../' }, ALL_ENGINES).engine;
    assert.equal(badSpace?.space, undefined, 'geçersiz space beyaz listeye girdi');
  });

  /* 1.1.0 (madde 9): an engine's icon is a file, not a hand drawn glyph table. Every built-in engine
     owns a tile under assets/engines/, the renderer imports those files and nothing else.
     1.4.5: the table widened to ALL_ENGINES — the gated rows are drawn from a file too, so the
     bundle must carry their tiles even though a locked build never asks for them. */
  await check('engine logos: one brand file per catalogue engine, wired through the bundle', () => {
    const root = path.join(__dirname, '..', '..');
    /* Inside a packaged build there is no repository: the generator, the Vite config and the source
       tiles stay outside the archive, but the renderer bundle carries the emitted copy of every one
       of those tiles under the same name. The imports and the table live in src/, which is archived. */
    const packaged = app.isPackaged;
    const dir = packaged ? path.join(root, 'dist', 'renderer', 'assets') : path.join(root, 'assets', 'engines');
    const logoFile = path.join(root, 'src', 'renderer', 'components', 'icons', 'engine-logos.js');
    const module = fs.readFileSync(logoFile, 'utf8');
    const imports = [...module.matchAll(/from\s+'@assets\/engines\/([^']+)'/g)].map((match) => match[1]);
    assert.equal(imports.length, ALL_ENGINES.length, `logo içe aktarma sayısı ${imports.length}, motor ${ALL_ENGINES.length}`);
    assert.equal(new Set(imports).size, imports.length, 'logo içe aktarmaları tekil değil');
    for (const engine of ALL_ENGINES) {
      assert.ok(imports.includes(`${engine.id}.svg`), `engine-logos.js ${engine.id}.svg dosyasını içe aktarmıyor`);
    }
    /* The table keys are what EngineLogo looks up, so a typo here silently drops back to a letter tile. */
    const table = /export const ENGINE_LOGOS = \{([\s\S]*?)\n\};/.exec(module);
    assert.ok(table, 'ENGINE_LOGOS tablosu okunamadı');
    const keys = table[1]
      .split('\n')
      .map((line) => line.trim().replace(/:.*$/, '').replace(/,$/, '').replace(/'/g, ''))
      .filter((line) => /^[a-z0-9][a-z0-9-]*$/.test(line));
    assert.deepEqual(keys.slice().sort(), ALL_ENGINES.map((engine) => engine.id).sort(), 'logo tablosu ile motor listesi aynı değil');

    const tiles = new Map();
    for (const engine of ALL_ENGINES) {
      const file = path.join(dir, `${engine.id}.svg`);
      assert.ok(fs.existsSync(file), packaged
        ? `paketlenmiş arayüzde assets/${engine.id}.svg yok`
        : `assets/engines/${engine.id}.svg yok (npm run logos:engines)`);
      const svg = fs.readFileSync(file, 'utf8');
      tiles.set(engine.id, svg);
      assert.ok(svg.startsWith('<svg') && svg.includes('viewBox="0 0 24 24"'), `${engine.id}: karo 24x24 svg değil`);
      /* An <img> can only measure a file that declares its size; a viewBox-only SVG decodes to 0x0. */
      assert.ok(/<svg[^>]+width="24"[^>]+height="24"/.test(svg), `${engine.id}: karo boyutunu bildirmiyor`);
      assert.ok(svg.includes(`<title>${engine.name}</title>`), `${engine.id}: karo başlığı marka adını taşımıyor`);
      assert.match(svg, /<rect[^>]+fill="#[0-9a-f]{6}"/i, `${engine.id}: marka renk plakası yok`);
      assert.ok(/<path\s+d="[Mm][^"]{6,}"/.test(svg) || /<text[\s>]/.test(svg), `${engine.id}: içinde marka işareti yok`);
      /* These files are painted straight into the page, so they have to stay plain data. */
      assert.ok(!/<script|onload\s*=|xlink:href|href=\s*"https?:/i.test(svg), `${engine.id}: svg betik veya dış bağlantı taşıyor`);
      assert.ok(!svg.includes('undefined') && !svg.includes('NaN'), `${engine.id}: üretilmemiş alan kalmış`);
    }
    const vectors = [...tiles.values()].filter((svg) => /<path\s+d="[Mm][^"]{6,}"/.test(svg)).length;
    assert.ok(vectors >= 24, `resmî vektör sayısı 24'ün altında: ${vectors}`);
    assert.equal(new Set([...tiles.values()]).size, tiles.size, 'iki motor aynı logoyu paylaşıyor');

    /* The generator has to stay reproducible offline: it reads the installed icon pack and never the net.
       Source-tree contract only — a packaged build does not ship the generator or the build config. */
    if (!packaged) {
      const script = fs.readFileSync(path.join(root, 'scripts', 'engine-logos.cjs'), 'utf8');
      assert.match(script, /simple-icons/, 'üretici kurulu marka paketini okumuyor');
      assert.ok(!/\bfetch\(|https?\.get\(|require\(['"]node:https?['"]\)|child_process/.test(script), 'üretici ağa çıkıyor');
      const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
      assert.equal(pkg.scripts?.['logos:engines'], 'node scripts/engine-logos.cjs', 'npm run logos:engines bağlı değil');
      const viteConfig = fs.readFileSync(path.join(root, 'vite.config.mjs'), 'utf8');
      assert.ok(viteConfig.includes('@assets'), 'vite @assets aliası yok');
      /* The tiles have to stay separate files, otherwise swapping one for a real favicon needs a rebuild. */
      assert.ok(viteConfig.includes('assetsInlineLimit'), 'marka dosyaları pakete gömülüyor');
    }
  });

  await check('deep-search parser, freshness urls and step plan', () => {
    const parsed = parseQuery('site:github.com "exact match" filetype:pdf -eski intitle:kurulum OR arxiv');
    assert.deepEqual(parsed.sites, ['github.com']);
    assert.deepEqual(parsed.filetypes, ['pdf']);
    assert.deepEqual(parsed.phrases, ['exact match']);
    assert.ok(parsed.excludes.includes('eski'));
    assert.ok(parsed.hasOr);
    assert.ok(parsed.operators.some((op) => op.type === 'intitle' && op.value === 'kurulum'));
    assert.equal(parsed.clean, 'arxiv');
    assert.equal(parsed.wordCount, 1);

    const google = DEFAULT_ENGINES.find((e) => e.id === 'google');
    assert.match(buildUrl(google, 'novus', { freshness: 'week' }), /&tbs=qdr:w$/);
    assert.equal(buildUrl(google, 'novus', { freshness: 'any' }), 'https://www.google.com/search?q=novus');
    assert.match(buildUrl(DEFAULT_ENGINES.find((e) => e.id === 'duckduckgo'), 'x', { freshness: 'day' }), /&df=d$/);
    assert.match(buildUrl(DEFAULT_ENGINES.find((e) => e.id === 'brave'), 'x', { freshness: 'month' }), /&tf=pm$/);
    const hnUrl = buildUrl(DEFAULT_ENGINES.find((e) => e.id === 'hackernews'), 'x', { freshness: 'day', now: 1_700_000_000_000 });
    assert.ok(hnUrl.includes('numericFilters=created_at_i%3E'), `hn tazelik parametresi yok: ${hnUrl}`);

    const deep = buildSearchSteps({
      query: 'kuantum bilgisayar',
      engines: DEFAULT_ENGINES,
      engineIds: ['google', 'duckduckgo'],
      freshness: 'month',
      deep: true,
      now: 1_700_000_000_000,
    });
    assert.equal(deep.steps.length, 5, `derin plan 5 adım olmalı: ${deep.steps.map((s) => `${s.id}:${s.role}`).join(',')}`);
    assert.equal(deep.steps.filter((s) => s.role === 'birincil').length, 2);
    const phrase = deep.steps.find((s) => s.role === 'tam ifade');
    assert.ok(phrase && phrase.query === '"kuantum bilgisayar"' && phrase.id === 'google', 'tam ifade turu eklenmedi');
    assert.ok(deep.steps.some((s) => s.id === 'scholar' && s.role === 'akademik') && deep.steps.some((s) => s.id === 'arxiv' && s.role === 'akademik'), 'akademik tur eklenmedi');
    assert.ok(deep.steps.every((s) => s.url.startsWith('https://')), 'geçersiz adres');
    assert.equal(new Set(deep.steps.map((s) => s.url)).size, 5, 'adresler tekil değil');

    const shallow = buildSearchSteps({ query: 'kuantum bilgisayar', engines: DEFAULT_ENGINES, engineIds: ['google'] });
    assert.equal(shallow.steps.length, 1);
    const already = buildSearchSteps({ query: 'x y', engines: DEFAULT_ENGINES, engineIds: ['scholar', 'arxiv'], deep: true });
    assert.ok(!already.steps.some((s) => s.role === 'akademik'), 'seçili akademik motorlar yeniden eklenmemeli');
    assert.equal(new Set(already.steps.map((s) => s.url)).size, already.steps.length, 'akademik planda adres tekrarı var');
    const single = buildSearchSteps({ query: 'novus', engines: DEFAULT_ENGINES, engineIds: ['google'], deep: true });
    assert.ok(!single.steps.some((s) => s.role === 'tam ifade'), 'tek kelimede tam ifade turu eklenmemeli');
    const quoted = buildSearchSteps({ query: '"tek tik"', engines: DEFAULT_ENGINES, engineIds: ['google'], deep: true });
    assert.ok(!quoted.steps.some((s) => s.role === 'tam ifade'), 'alıntılı sorguda tam ifade turu tekrarlanmamalı');
  });

  await check('chromium argv: multi-url single launch', () => {
    const argv = buildArgv({ family: 'chromium' }, ['https://x/1', 'https://x/2'], 'normal');
    assert.deepEqual(argv, ['https://x/1', 'https://x/2']);
  });

  await check('chromium argv: --app single url', () => {
    assert.deepEqual(buildArgv({ family: 'chromium' }, ['https://x/1'], 'app'), ['--app=https://x/1']);
  });

  await check('chromium argv: incognito + new window', () => {
    assert.deepEqual(buildArgv({ family: 'chromium' }, ['https://x/1'], 'private'), ['--incognito', 'https://x/1']);
    assert.deepEqual(buildArgv({ family: 'chromium' }, ['https://x/1'], 'window'), ['--new-window', 'https://x/1']);
  });

  await check('gecko argv uses firefox switches', () => {
    assert.deepEqual(buildArgv({ family: 'gecko' }, ['https://x/1'], 'normal'), ['-new-tab', 'https://x/1']);
    assert.deepEqual(buildArgv({ family: 'gecko' }, ['https://x/1'], 'private'), ['-private-window', 'https://x/1']);
  });

  const detection = await detectBrowsers({ force: true });
  await check('at least one browser detected', () => {
    assert.ok(detection.browsers.length >= 1, 'no browsers found');
    for (const browser of detection.browsers) {
      assert.ok(require('node:fs').existsSync(browser.exePath), `${browser.id} exe missing`);
    }
  });
  await check('default browser resolvable or ProgId known', () => {
    assert.ok(
      detection.defaultBrowserId || !detection.defaultProgId,
      `ProgId ${detection.defaultProgId} did not map to a browser`,
    );
  });

  const streamInfo = await stream.detectNovusStream({ force: true });
  await check('novus stream record is well shaped', () => {
    assert.equal(streamInfo.label, 'Novus Stream');
    assert.equal(typeof streamInfo.installed, 'boolean');
    assert.equal(typeof streamInfo.running, 'boolean');
    assert.equal(typeof streamInfo.version, 'string');
    assert.ok(Array.isArray(streamInfo.evidence), 'evidence trail missing');
    assert.ok(Array.isArray(streamInfo.processes.rows), 'process rows missing');
    for (const url of Object.values(streamInfo.channels)) assert.match(url, /^https:\/\//);
    if (streamInfo.installed) {
      assert.ok(streamInfo.version || streamInfo.installDir || streamInfo.exePath, 'installed but nothing to show');
    }
  });

  await check('stream version compare drives the update hint', () => {
    assert.ok(stream.compareSemver('4.4.7', '4.4.6') > 0);
    assert.equal(stream.compareSemver('4.4', '4.4.0'), 0);
    assert.ok(stream.compareSemver('4.10', '4.9') > 0);
    assert.ok(stream.compareSemver('3.9.9', '4.0') < 0);
  });

  /* ------------------------------------------- junk cleaner (0.3.0)
     Deletion is the one thing this app must never get wrong. The guards come first,
     then the engine runs against a sandbox the test built itself — cleaner.js refuses
     every id that does not start with `selftest-` while `--selftest` is on the argv. */
  await check('cleaner containment is separator-aware', () => {
    const tmp = path.resolve(os.tmpdir());
    assert.ok(cleaner.inside(tmp, path.join(tmp, 'a', 'b')));
    assert.ok(!cleaner.inside(tmp, path.join(path.dirname(tmp), 'a')));
    // C:\Temp must not look like the parent of C:\Temporary.
    assert.ok(!cleaner.inside(tmp, `${tmp}orary`));
    assert.ok(!cleaner.inside(tmp, tmp));
  });

  await check('cleaner refuses drive roots, the profile and its own data', () => {
    assert.ok(cleaner.rootIsSane(path.parse(process.cwd()).root), 'sürücü kökü geçti');
    assert.ok(cleaner.rootIsSane(os.homedir()), 'kullanıcı profili geçti');
    assert.ok(cleaner.rootIsSane(app.getPath('userData')), 'Novus veri klasörü geçti');
    assert.equal(cleaner.rootIsSane(path.join(os.tmpdir(), 'novus-selftest-x')), null, 'meşru kök reddedildi');
  });

  await check('clean() needs confirmation, known ids and a valid mode', async () => {
    assert.match((await cleaner.clean({ ids: ['selftest-nope'] })).error, /Onay olmadan/);
    assert.match((await cleaner.clean({ ids: [], confirm: true })).error, /Seçili hedef yok/);
    assert.match((await cleaner.clean({ ids: ['user-temp'], confirm: true, mode: 'wipe' })).error, /Bilinmeyen temizlik biçimi/);
    assert.match((await cleaner.clean({ ids: ['C:\\Windows\\Temp'], confirm: true })).error, /Tanınmayan hedef/);
    // A headless run must not be able to reach a real user folder, even confirmed.
    assert.match((await cleaner.clean({ ids: ['user-temp'], confirm: true })).error, /selftest/);
  });

  await check('cleanElevated() needs confirmation and known admin ids', async () => {
    assert.match((await cleaner.cleanElevated({ ids: ['selftest-nope'] })).error, /Onay olmadan/);
    assert.match((await cleaner.cleanElevated({ ids: [], confirm: true })).error, /Seçili hedef yok/);
    assert.match((await cleaner.cleanElevated({ ids: ['C:\\Windows\\Temp'], confirm: true })).error, /Tanınmayan hedef/);
    // Real admin ids are dropped under --selftest, before any helper or UAC can start.
    assert.match((await cleaner.cleanElevated({ ids: ['win-temp'], confirm: true })).error, /selftest/);
  });

  await check('cleaner deletes a sandbox tree, keeps locks and junctions', async () => {
    const root = path.join(os.tmpdir(), 'novus-selftest-engine');
    const outside = path.join(os.tmpdir(), 'novus-selftest-outside');
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'sub', 'deep'), { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, 'keep.bin'), 'k'.repeat(4096));
    fs.writeFileSync(path.join(root, 'a.bin'), 'x'.repeat(2048));
    fs.writeFileSync(path.join(root, 'sub', 'b.bin'), 'y'.repeat(4096));
    fs.writeFileSync(path.join(root, 'sub', 'deep', 'c.bin'), 'z'.repeat(1024));
    // Real Windows junctions (Application Data & co.) point back into the profile.
    fs.symlinkSync(outside, path.join(root, 'junction'), 'junction');

    /* A handle opened by *another* process without FILE_SHARE_DELETE is what "in use"
       means here; an in-process handle would not block anything. */
    const lockedPath = path.join(root, 'locked.bin');
    const marker = `${lockedPath}.held`;
    fs.writeFileSync(lockedPath, 'w'.repeat(512));
    fs.rmSync(marker, { force: true });
    const holder = spawn('powershell.exe', [
      '-NoProfile',
      '-Command',
      `$f=[System.IO.File]::Open('${lockedPath}','Open','ReadWrite','None');`
        + `Set-Content -LiteralPath '${marker}' -Value held; Start-Sleep -Seconds 45; $f.Dispose()`,
    ], { windowsHide: true, stdio: 'ignore' });
    const holdDeadline = Date.now() + 20000;
    while (!fs.existsSync(marker) && Date.now() < holdDeadline) await new Promise((r) => setTimeout(r, 100));
    const held = fs.existsSync(marker);

    cleaner.registerTarget({ id: 'selftest-engine', label: 'Selftest motor kumu', roots: [root], risk: 'low' });
    const scan = await cleaner.scanJunk();
    const row = scan.targets.find((t) => t.id === 'selftest-engine');
    assert.ok(row, 'kum hedefi taramada yok');
    assert.ok(row.bytes >= 7168, `kum ölçülmedi: ${row.bytes}`);

    const steps = [];
    const res = await cleaner.clean({ ids: ['selftest-engine'], confirm: true, onProgress: (p) => steps.push(p.id) });
    holder.kill();
    assert.equal(res.error, undefined, res.error);
    assert.deepEqual(steps, ['selftest-engine'], 'ilerleme olayı gelmedi');
    assert.ok(!fs.existsSync(path.join(root, 'a.bin')), 'dosya silinmedi');
    assert.ok(!fs.existsSync(path.join(root, 'sub')), 'alt klasör silinmedi');
    assert.ok(fs.existsSync(root), 'kök klasör silinmiş — hedef klasör kendisi korunmalı');
    assert.ok(res.freed >= 7168, `boşalan yer raporlanmadı: ${res.freed}`);
    // Guard 3: the junction stays, and whatever it points at is untouched.
    assert.ok(fs.existsSync(path.join(outside, 'keep.bin')), 'junction dışına dokunulmuş');
    assert.ok(res.skipped >= 1, `junction atlandı olarak raporlanmadı (silinen ${res.deleted}, reddedilen ${res.denied})`);
    if (held) {
      assert.ok(fs.existsSync(lockedPath), 'kilitli dosya silindi');
    } else {
      console.log('        ↳ kilit simülasyonu kurulamadı, bu assert atlandı');
    }
    assert.ok(cleaner.history().some((entry) => entry.ids.includes('selftest-engine')), 'temizlik geçmişe yazılmadı');
    // The newest entry has to be this run — the profile survives between self tests.
    assert.ok(cleaner.history()[0]?.ids?.includes('selftest-engine'), 'geçmiş en üstte bu temizlik değil');
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
    fs.rmSync(marker, { force: true });
  });

  /* The admin step runs win/clean-elevated.ps1 with -SelfTest: no UAC prompt, and the
     script itself maps every `selftest-*` id to the sandbox below. */
  await check('elevated helper cleans its sandbox without UAC', async () => {
    const root = path.join(os.tmpdir(), 'novus-selftest', 'elevated');
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(root, 'a.bin'), 'e'.repeat(4096));
    fs.writeFileSync(path.join(root, 'sub', 'b.bin'), 'r'.repeat(2048));
    cleaner.registerTarget({ id: 'selftest-elevated', label: 'Yönetici adımı motor kumu', roots: [root], risk: 'low' });

    const steps = [];
    const res = await cleaner.cleanElevated({
      ids: ['selftest-elevated'],
      confirm: true,
      onProgress: (p) => steps.push(p.id),
    });
    assert.equal(res.error, undefined, res.error);
    assert.ok(res.elevated === true && res.mode === 'permanent', 'sonuç yönetici adımı olarak işaretlenmedi');
    assert.ok(!fs.existsSync(path.join(root, 'a.bin')) && !fs.existsSync(path.join(root, 'sub')), 'kum dosyaları silinmedi');
    assert.ok(fs.existsSync(root), 'kök klasör silinmiş — hedef klasör kendisi korunmalı');
    assert.ok(res.freed >= 6144, `boşalan yer raporlanmadı: ${res.freed}`);
    assert.ok(res.deleted >= 2, `silinen sayısı hatalı: ${res.deleted}`);
    assert.ok(steps.includes('selftest-elevated'), `ilerleme olayı gelmedi: ${JSON.stringify(steps)}`);
    const top = cleaner.history()[0];
    assert.ok(top?.elevated === true && top.ids?.includes('selftest-elevated'), 'yönetici adımı geçmişe yazılmadı');
    fs.rmSync(root, { recursive: true, force: true });
  });

  /* 0.5.0: startup manager — decode rules, guards, and a real HKCU sandbox value
     that is disabled, re-enabled and removed again (plus a .reg + JSON backup). */
  await check('startup approvals decode and toggle with a backup', async () => {
    assert.equal(startup.decodeApproval(null), true);
    assert.equal(startup.decodeApproval(Buffer.from([0x02, 0, 0, 0])), true);
    assert.equal(startup.decodeApproval(Buffer.from([0x03, 0, 0, 0])), false);
    assert.equal(startup.approvalHex(true), '020000000000000000000000');
    assert.equal(startup.approvalHex(false), '030000000000000000000000');

    assert.ok((await startup.setEnabled({ id: 'HKCU\\Run\\yok-boyle-bir-girdi', enabled: false })).error, 'bilinmeyen girdi kabul edildi');
    assert.ok((await startup.setEnabled({ id: 'x', enabled: 'hayir' })).error, 'boolean olmayan durum kabul edildi');

    const runKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
    const approvedKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run';
    const name = `NovusSelftest${process.pid}`;
    await regExe(['add', runKey, '/v', name, '/t', 'REG_SZ', '/d', '"C:\\Windows\\System32\\cmd.exe" /c exit', '/f']);
    try {
      const before = await startup.list();
      const entry = before.entries.find((item) => item.name === name);
      assert.ok(entry, 'kum girdisi listede yok');
      assert.equal(entry.enabled, true, 'yeni Run girdisi açık sayılmalı');
      assert.equal(entry.toggleable, true);
      assert.equal(entry.needsAdmin, false);

      const off = await startup.setEnabled({ id: entry.id, enabled: false });
      assert.equal(off.error, undefined, off.error);
      assert.ok(off.ok && off.changed === true, 'kapatma değişiklik raporlamadı');
      assert.equal(off.entry.enabled, false);
      assert.ok(off.backup && fs.existsSync(off.backup), 'reg yedeği yazılmadı');
      assert.ok(off.record && fs.existsSync(off.record), 'json kaydı yazılmadı');
      const saved = JSON.parse(fs.readFileSync(off.record, 'utf8'));
      assert.equal(saved.name, name);
      assert.equal(saved.wasEnabled, true);

      const mid = await startup.list();
      assert.equal(mid.entries.find((item) => item.name === name)?.enabled, false, 'kapatma listeye yansımadı');
      assert.ok(mid.disabled >= 1);
      // The Run value itself must still be there: disabling never deletes.
      const runTree = await queryTree(runKey);
      assert.ok(runTree.get(runKey.toUpperCase())?.[name], 'Run değeri silinmiş olmamalı');
      assert.equal((await startup.setEnabled({ id: entry.id, enabled: false })).changed, false, 'ikinci kapatma değişiklik saydı');

      const on = await startup.setEnabled({ id: entry.id, enabled: true });
      assert.ok(on.ok && on.changed === true, 'yeniden açma başarısız');
      assert.equal(on.entry.enabled, true);
      assert.equal((await startup.list()).entries.find((item) => item.name === name)?.enabled, true);

      const after = await startup.list();
      const adminEntry = after.entries.find((item) => item.needsAdmin && item.toggleable && item.slot === 'Run');
      if (adminEntry) {
        const refused = await startup.setEnabled({ id: adminEntry.id, enabled: false });
        assert.match(refused.error ?? '', /yönetici/i, 'HKLM girdisi reddedilmedi');
      }
      const onceEntry = after.entries.find((item) => item.slot === 'RunOnce' && item.hive === 'HKCU');
      if (onceEntry) {
        const refused = await startup.setEnabled({ id: onceEntry.id, enabled: false });
        assert.match(refused.error ?? '', /RunOnce/, 'RunOnce girdisi reddedilmedi');
      }
    } finally {
      await regExe(['delete', runKey, '/v', name, '/f']);
      await regExe(['delete', approvedKey, '/v', name, '/f']);
    }
    assert.ok(!(await startup.list()).entries.some((item) => item.name === name), 'kum girdisi temizlenmedi');
  });

  /* 0.5.0: REG_EXPAND_SZ values arrive as hex(2) UTF-16LE — the startup card showed
     mojibake for SecurityHealth until the registry parser learned that. */
  await check('registry parser decodes REG_EXPAND_SZ as utf-16', () => {
    const tree = parseRegText([
      'Windows Registry Editor Version 5.00',
      '',
      '[HKEY_CURRENT_USER\\Software\\NovusTest]',
      '"Expand"=hex(2):25,00,77,00,69,00,6e,00,64,00,69,00,72,00,25,00,00,00',
      '"Plain"="merhaba"',
      '"Number"=dword:00000001',
    ].join('\r\n'));
    const values = tree.get('HKCU\\SOFTWARE\\NOVUSTEST');
    assert.equal(values.Expand, '%windir%');
    assert.equal(values.Plain, 'merhaba');
    assert.equal(values.Number, 1);
  });

  /* 0.5.0: process manager — a real child process gets a new priority, guards
     refuse unconfirmed/self/System kills, then the child is killed for real. */
  await check('process manager: priority, guarded kill and sandbox key', async () => {
    const dummy = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Sleep -Seconds 120'], { windowsHide: true });
    try {
      await new Promise((resolve) => setTimeout(resolve, 600));
      assert.ok(dummy.pid > 4, 'kum süreç başlamadı');

      assert.ok((await procs.setPriority({ pid: dummy.pid, level: 'turbo' })).error, 'geçersiz seviye kabul edildi');
      assert.ok((await procs.setPriority({ pid: process.pid, level: 'high' })).error, 'kendi önceliği değiştirilebildi');
      const pri = await procs.setPriority({ pid: dummy.pid, level: 'abovenormal' });
      assert.ok(pri.ok, `öncelik atanamadı: ${JSON.stringify(pri)}`);

      const listed = await procs.listProcesses();
      assert.ok(listed.processes.length > 0, 'süreç listesi boş');
      assert.ok(listed.processes.every((p) => typeof p.name === 'string' && p.name && p.pid > 0 && typeof p.mb === 'number' && typeof p.priorityLabel === 'string'));
      assert.equal(listed.ownPid, process.pid);

      assert.ok((await procs.killProcess({ pid: dummy.pid })).error, 'onaysız kapatma reddedilmedi');
      assert.ok((await procs.killProcess({ pid: process.pid, confirm: true })).error, 'kendi sürecini kapatma reddedilmedi');
      assert.ok((await procs.killProcess({ pid: 4, confirm: true })).error, 'PID 4 kapatma reddedilmedi');
      const killed = await procs.killProcess({ pid: dummy.pid, confirm: true });
      assert.ok(killed.ok, `kum süreç kapatılamadı: ${JSON.stringify(killed)}`);
      assert.match(killed.name.toLowerCase(), /powershell|pwsh/);

      assert.ok((await procs.setGameToggle({ key: 'gameMode', value: true })).error, 'onaysız oyun ayarı yazıldı');
      assert.ok((await procs.setGameToggle({ key: 'bogus', value: true, confirm: true })).error, 'bilinmeyen ayar kabul edildi');
      assert.ok((await procs.setGameToggle({ key: 'gameDvr', value: 'evet', confirm: true })).error, 'boolean olmayan değer kabul edildi');

      const key = 'HKCU\\Software\\NovusSelftestScratch';
      try {
        assert.ok((await procs._writeDword(key, 'flag', true)).ok, 'sandbox DWORD yazılamadı');
        assert.equal((await queryTree(key)).get(key.toUpperCase())?.flag, 1);
        assert.ok((await procs._writeDword(key, 'flag', false)).ok);
        assert.equal((await queryTree(key)).get(key.toUpperCase())?.flag, 0);
      } finally {
        await regExe(['delete', key, '/f']);
      }
    } finally {
      if (dummy.exitCode === null) {
        try { dummy.kill(); } catch { /* already gone */ }
      }
    }
  });

  /* 0.5.0: app launcher — pure VDF parsers first, then the real scan + id-only guard. */
  await check('app launcher: vdf parsers, scan and open guard', async () => {
    assert.deepEqual(
      apps.parseLibraryFolders('"libraryfolders"\n{\n "0"\n {\n  "path" "C:\\\\Steam"\n }\n "1"\n {\n  "path" "D:\\\\Oyunlar"\n }\n}'),
      ['C:\\Steam', 'D:\\Oyunlar'],
    );
    assert.deepEqual(
      apps.parseAppManifest('"AppState"\n{\n "appid" "730"\n "name" "Counter-Strike 2"\n "SizeOnDisk" "123456"\n}'),
      { appid: '730', name: 'Counter-Strike 2', size: 123456 },
    );
    assert.equal(apps.parseAppManifest('"AppState" { "name" "Kimliksiz" }'), null);
    assert.equal(apps.parseAppManifest('"AppState" { "appid" "abc" "name" "X" }'), null);

    const scan = await apps.scanApps({ force: true });
    assert.ok(Array.isArray(scan.apps) && scan.total === scan.apps.length, 'tarama şekli hatalı');
    assert.ok(scan.apps.length >= 1, 'Başlat menüsü taraması boş döndü');
    assert.equal(new Set(scan.apps.map((item) => item.id)).size, scan.apps.length, 'uygulama kimlikleri tekil değil');
    assert.ok(scan.apps.every((item) => item.name && ['startmenu', 'steam'].includes(item.source)), 'uygulama kaydı eksik');
    assert.ok(scan.apps.every((item) => !/[\\/]/.test(item.id)), 'id yol içermemeli');
    const again = await apps.scanApps();
    assert.equal(again.scanAt, scan.scanAt, 'önbellek kullanılmadı');
    assert.ok((await apps.openApp({})).error, 'boş id kabul edildi');
    assert.ok((await apps.openApp({ id: 'sm:00000000' })).error, 'taranmamış id açılabildi');
  });

  /* 0.6.0: engine CRUD validation — ids and !bangs share one namespace. */
  await check('engine validation: add, edit and clash rules', () => {
    const create = (input) => validateEngine(input, DEFAULT_ENGINES, { create: true });
    const added = create({ id: 'tardigrade', name: '  Tardigrade  ', template: 'https://tardigrade.in/search?q={q}', shortcut: '!TG', category: 'bilim', color: '#112233' });
    assert.ok(added.engine, added.error);
    assert.equal(added.engine.name, 'Tardigrade');
    assert.equal(added.engine.shortcut, 'tg', 'kısayol normalize edilmedi');
    assert.equal(added.engine.color, '#112233');
    assert.equal(added.engine.category, 'bilim');
    assert.equal(added.engine.enabled, true);
    assert.ok(create({ id: 'google', name: 'Kopya', template: 'https://x.test/?q={q}' }).error, 'var olan kimlikle ekleme kabul edildi');
    assert.ok(create({ id: 'x1', name: 'X', template: 'javascript:alert(1)' }).error, 'http olmayan şablon kabul edildi');
    assert.ok(create({ id: 'x2', name: 'X', template: 'https://x.test/?q={q}', shortcut: 'g' }).error, 'kısayol çakışması kabul edildi');
    assert.ok(create({ id: 'g', name: 'X', template: 'https://x.test/?q={q}' }).error, 'kimlik/kısayol çakışması kabul edildi');
    assert.ok(create({ id: 'x3', name: 'X', template: 'https://x.test/?q={q}', shortcut: 'kotu!' }).error, 'geçersiz kısayol kabul edildi');
    assert.ok(create({ id: 'x', name: 'X', template: 'https://x.test/?q={q}' }).error, 'tek karakterli kimlik kabul edildi');
    const original = DEFAULT_ENGINES.find((engine) => engine.id === 'google');
    const edited = validateEngine({ id: 'google', name: 'Google TR', template: 'https://www.google.com/search?q={q}', shortcut: 'gg', category: 'bilim' }, DEFAULT_ENGINES);
    assert.ok(edited.engine, edited.error);
    assert.equal(edited.engine.name, 'Google TR');
    assert.equal(edited.engine.color, original.color, 'düzenleme rengi sıfırladı');
    assert.equal(edited.engine.preset, original.preset, 'preset korunmadı');
  });

  /* 0.6.0: disk map — read-only folder measurement in a sandbox, junction skipped. */
  await check('disk map: drives, sandbox scan and junction skip', async () => {
    const root = path.join(os.tmpdir(), `novus-disk-${process.pid}`);
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'alpha'), { recursive: true });
    fs.mkdirSync(path.join(root, 'beta', 'nested'), { recursive: true });
    fs.writeFileSync(path.join(root, 'alpha', 'a.bin'), Buffer.alloc(100));
    fs.writeFileSync(path.join(root, 'alpha', 'b.bin'), Buffer.alloc(250));
    fs.writeFileSync(path.join(root, 'beta', 'nested', 'c.bin'), Buffer.alloc(700));
    fs.writeFileSync(path.join(root, 'beta', 'd.bin'), Buffer.alloc(50));
    fs.writeFileSync(path.join(root, 'root.txt'), Buffer.alloc(10));
    try {
      fs.symlinkSync(root, path.join(root, 'loop'), 'junction');
    } catch { /* junction creation can be blocked; the scan still must not crash */ }
    try {
      const drives = await disk.listDrives();
      assert.ok(Array.isArray(drives) && drives.length >= 1, 'sürücü listesi boş');
      assert.ok(drives.every((drive) => /^[A-Z]:$/.test(drive.letter) && drive.total > 0 && drive.free >= 0 && drive.percent >= 0 && drive.percent <= 100), 'sürücü kaydı hatalı');
      const scan = await disk.scanFolder({ path: root, budgetMs: 5000 });
      assert.ok(!scan.error, scan.error);
      const byName = Object.fromEntries(scan.children.map((item) => [item.name, item]));
      assert.ok(byName.alpha && byName.alpha.isDir && byName.alpha.size === 350, `alpha boyutu yanlış: ${byName.alpha?.size}`);
      assert.ok(byName.beta && byName.beta.size === 750, `beta boyutu yanlış: ${byName.beta?.size}`);
      assert.ok(byName['root.txt'] && !byName['root.txt'].isDir && byName['root.txt'].size === 10, 'kökteki dosya sayılmadı');
      assert.equal(byName.loop, undefined, 'junction takip edildi');
      assert.equal(scan.children[0].name, 'beta', 'çocuklar büyükten küçüğe sıralanmadı');
      assert.equal(scan.total, 1110, `toplam yanlış: ${scan.total}`);
      assert.equal(scan.files, 5, `dosya sayısı yanlış: ${scan.files}`);
      assert.equal(scan.truncated, false, 'küçük tarama kesildi olarak işaretlendi');
      assert.ok((await disk.scanFolder({ path: 'relative\\dir' })).error, 'göreli yol kabul edildi');
      assert.ok((await disk.scanFolder({ path: path.join(root, 'root.txt') })).error, 'dosya taranabildi');
      assert.ok((await disk.scanFolder({ path: path.join(root, 'yok') })).error, 'olmayan klasör kabul edildi');
      assert.ok((await disk.scanFolder({ path: '' })).error, 'boş yol kabul edildi');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  /* 1.1.0 (madde 10): the ten new analyses, the eater pass, the snapshot history and the report
     writer — all on a sandbox tree whose every byte is known in advance. */
  await check('disk map: analyses, system eaters, snapshots and export', async () => {
    const root = path.join(os.tmpdir(), `novus-disk2-${process.pid}`);
    const dupRoot = path.join(os.tmpdir(), `novus-dupes-${process.pid}`);
    const expDir = path.join(os.tmpdir(), `novus-exp-${process.pid}`);
    for (const dir of [root, dupRoot, expDir]) fs.rmSync(dir, { recursive: true, force: true });
    const write = (file, buf) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, buf);
    };
    /* Same head + tail, different middle: the pair the fingerprint must call "muhtemel". */
    const headTail = (fill) => Buffer.concat([Buffer.alloc(65536), Buffer.alloc(200000 - 131072, fill), Buffer.alloc(65536)]);
    const old = new Date(Date.now() - 400 * 864e5);
    try {
      write(path.join(root, 'video', 'movie.mp4'), Buffer.alloc(4096, 1));
      write(path.join(root, 'video', 'copy.mp4'), Buffer.alloc(4096, 1));
      write(path.join(root, 'video', 'odd.mp4'), Buffer.alloc(4096, 2));
      write(path.join(root, 'docs', 'note.txt'), Buffer.alloc(300));
      write(path.join(root, 'docs', 'old.docx'), Buffer.alloc(200));
      write(path.join(root, 'misc', 'thing.zip'), Buffer.alloc(1000));
      write(path.join(root, 'misc', 'script.js'), Buffer.alloc(120));
      write(path.join(root, 'misc', 'blob.bin'), Buffer.alloc(5000));
      write(path.join(root, 'root.md'), Buffer.alloc(10));
      fs.utimesSync(path.join(root, 'docs', 'old.docx'), old, old);
      fs.mkdirSync(path.join(root, 'misc', 'emptyone'), { recursive: true });
      fs.mkdirSync(path.join(root, 'empty', 'emptytwo'), { recursive: true });

      write(path.join(dupRoot, 'x', 'big-a.bin'), headTail(65));
      write(path.join(dupRoot, 'x', 'big-b.bin'), headTail(66));
      write(path.join(dupRoot, 'y', 'small-1.dat'), Buffer.alloc(2048, 7));
      write(path.join(dupRoot, 'y', 'small-2.dat'), Buffer.alloc(2048, 7));
      write(path.join(dupRoot, 'z', 'only.dat'), Buffer.alloc(2048, 9));

      /* 1 · type buckets: the table is the only place an extension is mapped. */
      assert.equal(disk.categoryOf('A.MP4'), 'video', 'büyük harf uzantı tanınmadı');
      assert.equal(disk.categoryOf('archive.tar.gz'), 'archive');
      assert.equal(disk.categoryOf('pagefile.sys'), 'program');
      assert.equal(disk.categoryOf('noextension'), 'other', 'uzantısız dosya sınıflandırılmadı');
      assert.equal(disk.categoryOf(''), 'other');
      assert.ok(disk.CATEGORY_KEYS.includes('video') && disk.CATEGORY_KEYS.includes('log'), 'kategori listesi eksik');

      const types = await disk.typeBreakdown({ path: root, budgetMs: 5000 });
      assert.ok(!types.error, types.error);
      assert.ok(path.isAbsolute(types.path), 'tür dağılımı yolu dönmedi');
      assert.equal(types.total, 18918, `tür toplamı yanlış: ${types.total}`);
      assert.equal(types.files, 9, 'sayılan dosya sayısı yanlış');
      assert.equal(types.truncated, false, 'küçük ağaç kesildi olarak işaretlendi');
      const bucket = Object.fromEntries(types.rows.map((row) => [row.key, row]));
      assert.equal(bucket.video.bytes, 12288, 'video payı yanlış');
      assert.equal(bucket.video.files, 3);
      assert.equal(bucket.document.bytes, 510, 'belge payı (.txt+.docx+.md) yanlış');
      assert.equal(bucket.other.bytes, 5000, 'tanımsız uzantı "other" olmadı');
      assert.equal(types.rows[0].key, 'video', 'tür satırları büyükten küçüğe sıralanmadı');
      assert.ok(bucket.code.share > 0 && bucket.code.share < 1, `küçük pay %0 gösteriyor: ${bucket.code.share}`);
      assert.equal(bucket.video.examples.length, 3, 'örnek listesi dolu gelmedi');
      assert.ok(bucket.video.examples.every((row) => row.size === 4096 && row.path), 'örnek satırı hatalı');
      assert.ok(Math.abs(types.rows.reduce((sum, row) => sum + row.share, 0) - 100) < 1.5, 'paylar %100 etmiyor');
      assert.ok((await disk.typeBreakdown({ path: path.join(root, 'yok') })).error, 'olmayan klasörde tür sayıldı');

      /* 2 · biggest single files, with the limit and the age field the card shows. */
      const biggest = await disk.largestFiles({ path: root, budgetMs: 5000 });
      assert.ok(!biggest.error, biggest.error);
      assert.equal(biggest.rows[0].name, 'blob.bin', 'en büyük tek dosya yanlış');
      assert.equal(biggest.rows[0].cat, 'other');
      assert.ok(biggest.rows[0].days >= 0, 'dosya yaşı hesaplanmadı');
      assert.equal(biggest.seen, 9, `görülen dosya sayısı yanlış: ${biggest.seen}`);
      assert.ok(biggest.rows.every((row, index) => !index || row.size <= biggest.rows[index - 1].size), 'dosyalar sıralı değil');
      assert.equal((await disk.largestFiles({ path: root, limit: 2, budgetMs: 5000 })).rows.length, 2, 'limit uygulanmadı');
      assert.equal((await disk.largestFiles({ path: root, minBytes: 4096, budgetMs: 5000 })).rows.length, 4, 'eşik altında dosya kaldı');

      /* 3 · duplicates: size → head/tail print → whole hash, and the honest label for each stage. */
      const dupes = await disk.findDuplicates({ path: dupRoot, minBytes: 1, budgetMs: 8000 });
      assert.ok(!dupes.error, dupes.error);
      assert.equal(dupes.groups, 2, `kopya grubu sayısı yanlış: ${dupes.groups}`);
      assert.equal(dupes.rows.length, 2);
      const [probable, exact] = dupes.rows;
      assert.equal(probable.size, 200000, 'en çok yer kaplayan grup üstte değil');
      assert.equal(probable.state, 'probable', 'bütün hash farklıyken "birebir" dendi');
      assert.equal(probable.count, 2);
      assert.equal(exact.state, 'exact', 'içeriği aynı olan dosyalar "muhtemel" kaldı');
      assert.equal(exact.cat, 'other');
      assert.equal(exact.wasted, 2048, 'boşa giden alan yanlış');
      assert.equal(dupes.wasted, 202048, 'toplam yedek alanı yanlış');
      const dupPaths = dupes.rows.flatMap((group) => group.files.map((file) => file.name));
      assert.ok(!dupPaths.includes('only.dat'), 'aynı boyut ama farklı içerik kopya sayıldı');
      assert.ok(dupes.rows.every((group) => group.files.length === group.count && group.files.every((file) => path.isAbsolute(file.path))), 'grup dosya listesi tutarsız');
      assert.equal((await disk.findDuplicates({ path: dupRoot, minBytes: 1, limit: 1, budgetMs: 8000 })).rows.length, 1, 'kopya limiti uygulanmadı');
      assert.ok((await disk.findDuplicates({ path: 'relative' })).error, 'göreli yolda kopya arandı');

      /* 4 · the folders a tree map can never draw. */
      const empties = await disk.emptyFolders({ path: root, budgetMs: 5000 });
      assert.ok(!empties.error, empties.error);
      assert.deepEqual(empties.rows.map((row) => row.name).sort(), ['emptyone', 'emptytwo'], 'boş klasörler yanlış bulundu');
      assert.equal(empties.count, 2);
      assert.equal(empties.extra, 0, 'taşma sayacı boş ağaçta doldu');
      assert.ok(empties.rows.every((row) => path.isAbsolute(row.path) && row.parent), 'boş klasör yolu ebeveynsiz');

      /* 5 · recent writes, with the 400-day-old file excluded. */
      const recent = await disk.recentFiles({ path: root, days: 14, budgetMs: 5000 });
      assert.ok(!recent.error, recent.error);
      assert.equal(recent.days, 14);
      assert.equal(recent.touched, 8, `son yazılan sayısı yanlış: ${recent.touched}`);
      assert.ok(!recent.rows.map((row) => row.name).includes('old.docx'), '400 günlük dosya "son yazılan" çıktı');
      assert.ok(recent.rows.every((row) => row.hours >= 0 && row.cat), 'güncel satır alanı eksik');
      assert.ok(recent.rows.every((row, index) => !index || row.mtimeMs <= recent.rows[index - 1].mtimeMs), 'yeniler üstte değil');
      /* The window is capped at a year on purpose: a wilder `days` must not turn the card into a
         full-drive sort, and the card has to report the window it actually applied. */
      const wide = await disk.recentFiles({ path: root, days: 500, budgetMs: 5000 });
      assert.equal(wide.days, 365, 'gün penceresi tavana sabitlenmedi');
      assert.equal(wide.touched, 8, 'tavanlı aralık 400 günlük dosyayı yakaladı');
      const day = await disk.recentFiles({ path: root, days: 1, budgetMs: 5000 });
      assert.ok(Math.abs(Date.now() - day.since - 86_400_000) < 5000, `tek gün penceresi yanlış: ${day.days}`);
      assert.equal((await disk.recentFiles({ path: root, days: -5, budgetMs: 5000 })).days, 1, 'negatif gün tabana inmedi');

      /* 6 · the eater pass. The regression this guards: one huge WinSxS walk used to leave every row
         behind it at "0 B / yok", which is a lie the card must never print. */
      const hogs = await disk.systemHogs({ budgetMs: 15000 });
      assert.ok(!hogs.error, hogs.error);
      assert.equal(hogs.rows.length, 20, `sistem yiyen sayısı yanlış: ${hogs.rows.length}`);
      assert.equal(new Set(hogs.rows.map((row) => row.key)).size, 20, 'kalemler tekilleşmedi');
      assert.deepEqual([...hogs.keys].sort(), hogs.rows.map((row) => row.key).sort(), 'kalem listesiyle satırlar uyuşmuyor');
      assert.ok(hogs.rows.every((row) => ['ok', 'partial', 'locked', 'missing', 'skipped'].includes(row.state)), 'geçersiz kalem durumu');
      assert.ok(hogs.rows.every((row) => !row.path.includes('%')), 'ortam değişberi açılmadı');
      assert.ok(hogs.rows.every((row) => path.isAbsolute(row.path) && typeof row.tipKey === 'string'), 'kalem yolu/tipi eksik');
      assert.ok(hogs.rows.filter((row) => row.admin).length >= 10 && hogs.rows.some((row) => !row.admin), 'yetki işaretleri dağılımı bozuk');
      const byKey = Object.fromEntries(hogs.rows.map((row) => [row.key, row]));
      assert.equal(hogs.skipped, 0, `bütçe dolmadan ${hogs.skipped} satır atlandı`);
      assert.ok(['ok', 'partial', 'locked'].includes(byKey.winsxs.state), `WinSxS "yok" gösteriliyor: ${byKey.winsxs.state}`);
      assert.equal(byKey.winsxs.exists, true, 'WinSxS yok sayıldı');
      assert.ok(byKey.winsxs.bytes > 0, `WinSxS 0 B ölçüldü: ${byKey.winsxs.bytes}`);
      assert.ok(['ok', 'partial'].includes(byKey.temp.state) && byKey.temp.exists, 'Temp ölçülemedi');
      assert.equal(byKey.temp.admin, false, 'Temp yetki istiyor gibi görünüyor');
      assert.ok(byKey.recycle.admin === true && /\$recycle\.bin$/i.test(byKey.recycle.path), 'Geri Dönüşüm kutumu satırı hatalı');
      assert.ok(['ok', 'locked', 'missing'].includes(byKey.pagefile.state), `sayfa dosyası durumu geçersiz: ${byKey.pagefile.state}`);
      assert.ok(hogs.rows.every((row) => (row.state === 'missing' ? !row.exists && !row.unreadable : true)), 'yok/erişim yok karıştı');
      assert.ok(hogs.rows.every((row) => (row.state === 'locked' ? row.unreadable : true)), 'erişim yok işareti eksik');
      assert.ok(hogs.rows.every((row) => (row.state === 'ok' ? !row.partial && row.files >= 0 : true)), 'ölçüldü işareti tutarsız');
      assert.ok(hogs.rows.every((row, index) => !index || row.bytes <= hogs.rows[index - 1].bytes), 'yiyenler sıralı değil');
      assert.ok(hogs.rows.every((row) => (row.state === 'ok' ? row.exists && Number.isFinite(row.bytes) && Number.isInteger(row.files) && row.files >= 0 : true)), 'ölçülmüş satırın sayacı eksik');
      assert.ok(disk.likelyNeedsAdmin('C:\\System Volume Information') && disk.likelyNeedsAdmin('C:\\$Recycle.Bin\\S-1-5-18') && disk.likelyNeedsAdmin('C:\\Windows\\Temp'), 'yetki gereken yer tanınmadı');
      assert.equal(disk.likelyNeedsAdmin('C:\\Users\\someone\\Downloads'), false, 'sıradan klasör yetki istiyor');

      /* 7 · who owns the space on a shared machine. */
      const users = await disk.userProfiles({ budgetMs: 12000 });
      assert.ok(!users.error, users.error);
      assert.ok(/\\Users$/i.test(users.path), `kullanıcı kökü yanlış: ${users.path}`);
      assert.ok(users.rows.length >= 1, 'hiç kullanıcı ölçülmedi');
      assert.ok(!users.rows.some((row) => /^(default|public)$/i.test(row.name)), 'hesap olmayan klasör listede');
      assert.ok(users.rows.every((row) => row.bytes >= 0 && typeof row.files === 'number' && row.path && row.name), 'kullanıcı satırı eksik');
      assert.ok(users.rows.every((row, index) => !index || row.bytes <= users.rows[index - 1].bytes), 'kullanıcılar sıralı değil');
      assert.equal(users.total, users.rows.reduce((sum, row) => sum + row.bytes, 0), 'kullanıcı toplamı tutmuyor');

      /* 8 · the growth question: a stored baseline versus this scan. */
      const scan = await disk.scanFolder({ path: root, budgetMs: 5000 });
      assert.ok(!scan.error, scan.error);
      const previousSnaps = store.get().diskSnapshots;
      try {
        store.update((doc) => { doc.diskSnapshots = []; });
        assert.deepEqual(disk.snapshots(), [], 'silinmiş geçmiş hâlâ dönüyor');
        assert.equal(disk.diffScan(scan).first, true, 'kayıt yokken fark uyduruldu');
        const baseline = { root: scan.path, at: scan.scannedAt - 3600000, total: 1000, truncated: false, children: [{ name: 'video', bytes: 100, isDir: true }, { name: 'gone', bytes: 50, isDir: true }] };
        store.update((doc) => { doc.diskSnapshots = [baseline]; });
        const diff = disk.diffScan(scan);
        assert.equal(diff.first, false, 'kayıtlı geçmiş yok sayıldı');
        assert.equal(diff.baseline.at, baseline.at, 'ölçüt tarihi yanlış');
        const delta = Object.fromEntries(diff.rows.map((row) => [row.name, row]));
        assert.equal(delta.video.delta, 12188, 'büyüme farkı yanlış');
        assert.equal(delta.gone.delta, -50, 'silinmiş kalem farkı yanlış');
        assert.equal(delta.gone.gone, true, 'silinmiş işareti yok');
        assert.equal(delta.video.fresh, false);
        assert.equal(diff.delta, scan.total - 1000, 'toplam fark yanlış');
        assert.equal(diff.rows[0].name, 'video', 'en büyük fark üstte değil');
        assert.ok(diff.rows.every((row) => row.delta !== 0), 'farkı olmayan satır listede');
        assert.equal(disk.recordScan(scan).saved, true, 'tarama geçmişi kaydedilmedi');
        assert.equal(disk.recordScan(scan).reason, 'recent', 'aynı klasör kısa sürede ikinci kez kaydedildi');
        assert.equal(disk.recordScan({ error: 'x' }).saved, false, 'bozuk tarama kaydedildi');
        /* One row per folder: re-scanning the same path replaces its baseline instead of piling up
           duplicates the diff card could never use. */
        const replaced = disk.snapshots();
        assert.equal(replaced.length, 1, 'aynı klasör geçmişte iki kez duruyor');
        assert.equal(replaced[0].root, scan.path, 'kaydedilen kök yanlış');
        assert.equal(replaced[0].children.length, scan.children.length, 'kayıt çocukları eksik');
        assert.deepEqual(Object.keys(replaced[0].children[0]).sort(), ['bytes', 'isDir', 'name'], 'kayıt çocuk alanları şişkin');
        assert.ok(replaced[0].at >= baseline.at, 'yeni kayıt eskisinin yerine geçmedi');
        /* A second folder is a second row, and the newest visit stays on top. */
        const sub = await disk.scanFolder({ path: path.join(root, 'video'), budgetMs: 4000 });
        assert.ok(!sub.error, sub.error);
        assert.equal(disk.recordScan(sub).saved, true, 'ikinci klasör kaydedilmedi');
        const history = disk.snapshots();
        assert.equal(history.length, 2, 'geçmiş listesi hatalı');
        assert.equal(history[0].root, sub.path, 'en yeni kayıt üstte değil');
        assert.ok(history.some((row) => row.root === scan.path), 'ikinci yazım önceki kökü sildi');
        assert.equal(disk.diffScan(sub).first, true, 'yeni klasörde geçmiş uyduruldu');
        assert.ok(disk.clearSnapshots().cleared, 'geçmiş silinmedi');
        assert.deepEqual(disk.snapshots(), [], 'silme sonrası kayıt duruyor');
      } finally {
        store.update((doc) => { doc.diskSnapshots = Array.isArray(previousSnaps) ? previousSnaps : []; });
      }

      /* 9 · the report the user can keep. */
      const csv = disk.buildExport(scan, 'csv');
      assert.ok(/^novus-disk-.+-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.csv$/.test(csv.name), `rapor adı hatalı: ${csv.name}`);
      const lines = csv.text.split('\r\n');
      assert.equal(lines[0], 'name,kind,bytes,mib,share_percent,files,partial,category,modified,path', 'csv başlığı değişti');
      assert.ok(lines.some((line) => line.startsWith('video,dir,12288,')), 'video satırı csvde yok');
      assert.ok(lines.some((line) => line.startsWith('root.md,file,10,')), 'kök dosyası csvde yok');
      assert.ok(lines.some((line) => line.startsWith('total,,18918,')), 'toplam satırı hatalı');
      const quoted = disk.buildExport({ path: 'x', total: 5, scannedAt: 0, children: [{ name: 'a,b.txt', size: 5, isDir: false, mtimeMs: 0 }] });
      assert.ok(quoted.text.split('\r\n')[1].startsWith('"a,b.txt",file,5,'), 'virgüllü ad tırnaklanmadı');
      const json = disk.buildExport(scan, 'json');
      assert.ok(json.name.endsWith('.json') && json.name.startsWith('novus-disk-'), 'json raporu adlandırılamadı');
      assert.equal(JSON.parse(json.text).total, 18918, 'json taraması bozuk');
      /* The engine writes exactly where the save dialog pointed it; it never invents a folder. */
      fs.mkdirSync(expDir, { recursive: true });
      const saved = await disk.writeExport(path.join(expDir, 'rapor.csv'), scan, 'csv');
      assert.ok(!saved.error, saved.error);
      assert.equal(saved.name, 'rapor.csv');
      assert.equal(saved.format, 'csv');
      assert.equal(saved.bytes, Buffer.byteLength(csv.text), 'yazılan boyut raporla aynı değil');
      assert.equal(fs.readFileSync(path.join(expDir, 'rapor.csv'), 'utf8'), csv.text, 'dosyaya başka içerik yazıldı');
      assert.ok((await disk.writeExport('   ', scan)).error, 'hedefsiz yazım geçti');
      assert.ok((await disk.writeExport(path.join(expDir, 'yok', 'a.csv'), scan)).error, 'olmayan klasöre yazım sessiz kaldı');

      /* 10 · the live stream the redesigned page paints from. */
      const steps = [];
      const streamed = await disk.scanFolder({ path: root, budgetMs: 5000, onProgress: (step) => steps.push(step) });
      assert.ok(!streamed.error, streamed.error);
      assert.equal(steps.length, streamed.children.length, 'her kalem bir kez bildirilmedi');
      assert.equal(steps.at(-1).stage, 'done', 'bitiş bildirimi yok');
      assert.ok(steps.slice(0, -1).every((step) => step.stage === 'item'), 'akış aşaması bozuk');
      assert.ok(steps.every((step) => step.path === streamed.path && step.item && typeof step.item.name === 'string'), 'akış kalemi eksik');
      assert.ok(steps.every((step) => ['name', 'path', 'size', 'isDir', 'files', 'partial', 'mtimeMs', 'cat'].every((key) => key in step.item)), 'akış kalemi alanı eksik');
      assert.ok(steps.every((step, index) => !index || step.measured > steps[index - 1].measured), 'ölçüm sayacı ilerlemiyor');
      assert.equal(steps.at(-1).total, streamed.children.length, 'toplam kalem sayısı yanlış');
      assert.ok(steps.every((step) => step.bytes <= streamed.total), 'akan toplam gerçek toplamı aştı');
      assert.equal(steps.at(-1).bytes, streamed.total, 'akan toplam ile tarama toplamı farklı');
      assert.ok(streamed.children.every((item) => item.cat && typeof item.partial === 'boolean'), 'harita satırı alanı eksik');
      assert.equal(streamed.children[0].name, 'video', 'kök klasörler sıralanmadı');
      assert.ok(streamed.scannedAt > 0 && streamed.durationMs >= 0 && streamed.budgetMs > 0, 'tarama zaman alanları eksik');
      assert.equal(streamed.dirs, 4, `klasör sayısı yanlış: ${streamed.dirs}`);
    } finally {
      for (const dir of [root, dupRoot, expDir]) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  /* 0.6.0: GPU driver detection — pure parsers first, then a tolerant live probe. */
  await check('gpu drivers: vendor, version mapping and live detect', async () => {
    assert.equal(gpu.vendorOf('NVIDIA GeForce RTX 4070', 'PCI\\VEN_10DE&DEV_2786'), 'nvidia');
    assert.equal(gpu.vendorOf('AMD Radeon RX 7800 XT', 'PCI\\VEN_1002&DEV_747E'), 'amd');
    assert.equal(gpu.vendorOf('Intel(R) UHD Graphics 630', 'PCI\\VEN_8086&DEV_3E92'), 'intel');
    assert.equal(gpu.vendorOf('Microsoft Basic Display Adapter', ''), 'other');
    assert.equal(gpu.parseDriverVersion('nvidia', '31.0.15.5222'), '552.22');
    assert.equal(gpu.parseDriverVersion('nvidia', '32.0.15.6094'), '560.94');
    assert.equal(gpu.parseDriverVersion('intel', '31.0.101.4502'), '31.0.101.4502');
    assert.equal(gpu.parseDriverDate('/Date(1704067200000)/'), 1704067200000);
    assert.equal(gpu.statusFor(30).status, 'current');
    assert.equal(gpu.statusFor(240).status, 'check');
    assert.equal(gpu.statusFor(500).status, 'outdated');
    assert.equal(gpu.statusFor(null).status, 'unknown');
    const detected = await gpu.detectGpus();
    assert.ok(Array.isArray(detected.gpus) && detected.total === detected.gpus.length, 'GPU tarama şekli hatalı');
    for (const card of detected.gpus) {
      assert.ok(card.name && ['nvidia', 'amd', 'intel', 'other'].includes(card.vendor), 'GPU satırı eksik');
      assert.ok(['current', 'check', 'outdated', 'unknown'].includes(card.status), 'GPU durumu geçersiz');
      assert.ok(['success', 'info', 'warning', 'muted'].includes(card.tone), 'GPU tonu geçersiz');
    }
  });

  /* 0.6.0: game profiles — validation, watcher tick on a uniquely named helper process. */
  await check('game profiles: validation, watcher tick and priority apply', async () => {
    const psOut = (script) => new Promise((resolve) => {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
      let out = '';
      child.stdout.on('data', (chunk) => { out += chunk; });
      child.on('error', () => resolve(''));
      child.on('close', () => resolve(out.trim()));
    });
    const root = path.join(os.tmpdir(), `novus-prof-${process.pid}`);
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    // A private copy under a unique name: the watcher must never touch other processes.
    const fakeExe = path.join(root, 'novusselfgame.exe');
    fs.copyFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'ping.exe'), fakeExe);
    const prevProfiles = store.get().profiles ?? [];
    const prevLog = store.get().profileLog ?? [];
    store.update((doc) => { doc.profiles = []; doc.profileLog = []; });
    let dummy = null;
    let profileId = null;
    try {
      const norm = profiles.normalizeProfile({ name: 'CS2', process: 'CS2.exe', level: 'high', boostDvr: false });
      assert.ok(norm.profile, norm.error);
      assert.equal(norm.profile.process, 'cs2', 'süreç adı normalize edilmedi');
      assert.ok(profiles.normalizeProfile({ name: 'A', process: 'cs2', level: 'realtime' }).error, 'geçersiz öncelik kabul edildi');
      assert.ok(profiles.normalizeProfile({ name: 'A', process: 'C:\\oyun\\cs2.exe', level: 'high' }).error, 'yol içeren süreç kabul edildi');
      assert.ok(profiles.normalizeProfile({ name: '', process: 'cs2', level: 'high' }).error, 'boş ad kabul edildi');
      assert.ok(profiles.normalizeProfile({ name: 'A', process: 'a;b', level: 'high' }).error, 'geçersiz karakter kabul edildi');

      const saved = profiles.saveProfile({ name: 'Selftest Oyunu', process: 'Novusselfgame.exe', level: 'abovenormal', boostDvr: false, enabled: true });
      assert.ok(saved.ok, saved.error);
      profileId = saved.profile.id;
      assert.equal(saved.profile.process, 'novusselfgame');
      assert.ok((await profiles.applyNow({ id: profileId, confirm: true })).error, 'çalışmayan sürece uygulandı');
      assert.ok((await profiles.applyNow({ id: profileId })).error, 'onaysız uygulama kabul edildi');

      dummy = spawn(fakeExe, ['-n', '25', '127.0.0.1'], { windowsHide: true, stdio: 'ignore' });
      let visible = false;
      for (let i = 0; i < 40 && !visible; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 150));
        visible = (await psOut('@(Get-Process -Name novusselfgame -ErrorAction SilentlyContinue).Count')) !== '0';
      }
      assert.ok(visible && dummy.pid, 'yardımcı süreç başlamadı');

      const state = await profiles.tick();
      assert.ok(state.active.some((row) => row.profileId === profileId && row.pids.includes(dummy.pid)), `profil etkinleşmedi: ${JSON.stringify(state.active)}`);
      assert.equal(state.dvrChanged, false, 'boostDvr kapalı profilde DVR değişti');
      const priority = await psOut(`(Get-Process -Id ${dummy.pid}).PriorityClass.ToString()`);
      assert.equal(priority, 'AboveNormal', `öncelik uygulanmadı: ${priority}`);
      const log = store.get().profileLog ?? [];
      assert.equal(log[0]?.type, 'activate', 'etkinleştirme günlüğü yok');
      assert.equal(log[0]?.levelLabel, 'Normal üstü');
      const logCount = log.length;
      await profiles.tick();
      assert.equal((store.get().profileLog ?? []).length, logCount, 'aynı PID için ikinci kez uygulandı');

      const killed = await procs.killProcess({ pid: dummy.pid, confirm: true });
      assert.ok(killed.ok, killed.error);
      await new Promise((resolve) => setTimeout(resolve, 400));
      const after = await profiles.tick();
      assert.equal(after.active.length, 0, 'çıkış sonrası etkin profil kalmadı');
      assert.equal((store.get().profileLog ?? [])[0]?.type, 'exit', 'çıkış günlüğü yok');
      assert.ok((await profiles.applyNow({ id: profileId, confirm: true })).error, 'kapanmış sürece elle uygulandı');

      const removed = profiles.removeProfile(profileId);
      assert.ok(removed.ok && !removed.profiles.some((item) => item.id === profileId), 'profil kaldırılmadı');
      profileId = null;
    } finally {
      if (dummy && dummy.exitCode === null) { try { dummy.kill(); } catch { /* already gone */ } }
      if (profileId) profiles.removeProfile(profileId);
      store.update((doc) => { doc.profiles = prevProfiles; doc.profileLog = prevLog; });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  /* 0.6.0: scheduled clean — XML round trip, sandbox-only run, .reg backups. */
  await check('scheduled clean: task xml, sandbox run and .reg backups', async () => {
    assert.ok(schedule.validateSchedule({ day: 7, hour: 3 }).error, 'gün 7 kabul edildi');
    assert.ok(schedule.validateSchedule({ day: 0, hour: 24 }).error, 'saat 24 kabul edildi');
    assert.ok(schedule.validateSchedule({ day: 0, hour: 3, minute: 60 }).error, 'dakika 60 kabul edildi');
    const now = new Date(2026, 11, 20, 10, 0, 0); // Sunday
    assert.equal(schedule.startBoundaryFor(0, 3, 0, now), '2026-12-21T03:00:00');
    assert.equal(schedule.nextRunFor(6, 9, 0, now).getDate(), 27, 'Pazar 09:00 bir sonraki haftaya taşmadı');
    const built = schedule.buildTaskXml({ day: 2, hour: 4, minute: 30, command: 'C:\\A&B\\Novus.exe', args: '"C:\\x y" --scheduled-clean', now });
    assert.ok(built.xml && built.xml.includes('<Wednesday />') && built.xml.includes('<StartBoundary>2026-12-23T04:30:00</StartBoundary>'), 'görev XML üretilemedi');
    assert.ok(built.xml.includes('C:\\A&amp;B\\Novus.exe'), 'komut XML kaçışı yok');
    const parsed = schedule.parseTaskXml(built.xml, now);
    assert.equal(parsed.installed, true);
    assert.equal(parsed.day, 2);
    assert.equal(parsed.hour, 4);
    assert.equal(parsed.minute, 30);
    assert.equal(parsed.enabled, true);
    assert.equal(parsed.command, 'C:\\A&B\\Novus.exe');
    assert.equal(parsed.args, '"C:\\x y" --scheduled-clean');
    assert.equal(parsed.nextRun, schedule.nextRunFor(2, 4, 30, now).getTime());
    assert.ok(schedule.buildTaskXml({ day: 9, hour: 3, command: 'x' }).error, 'geçersiz günle XML üretildi');
    assert.ok((await schedule.installTask({ day: 0, hour: 3 })).error, 'selftest Windows görevi oluşturdu');
    assert.ok((await schedule.removeTask()).error, 'selftest Windows görevi kaldırdı');
    assert.equal(typeof (await schedule.queryTask()).installed, 'boolean');

    const safe = schedule.safeTargets({
      targets: [
        { id: 'a', risk: 'low', needsAdmin: false },
        { id: 'b', risk: 'low', needsAdmin: true },
        { id: 'c', risk: 'medium' },
        { id: 'd', risk: 'low', special: 'recycle' },
        { id: 'selftest-s', risk: 'low' },
      ],
    });
    assert.deepEqual(safe, ['selftest-s'], 'selftest güvenli hedef süzgeci yanlış');

    const root = path.join(os.tmpdir(), `novus-sched-${process.pid}`);
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'alt'), { recursive: true });
    fs.writeFileSync(path.join(root, 'a.tmp'), Buffer.alloc(300));
    fs.writeFileSync(path.join(root, 'alt', 'b.tmp'), Buffer.alloc(200));
    /* Regression (0.7.0): folders that are not ours must never be counted as "old sets".
       `imported-…` names sort after the numeric YYYYMMDD-HHMMSS stamps, so pruning used to
       delete the snapshot that had just been written. */
    const schedRoot = schedule.backupRoot();
    const foreign = ['imported-2026-12-20T10-00-00', 'imported-2026-12-20T11-00-00', 'imported-2026-12-20T12-00-00']
      .map((name) => path.join(schedRoot, name));
    for (const dir of foreign) fs.mkdirSync(dir, { recursive: true });
    /* 0.8.0: seed more reports than the retention allows — with deliberately ancient dates,
       so the fresh one always sorts last and pruning has to reach only for these. */
    const reportRoot = report.reportRoot();
    fs.mkdirSync(reportRoot, { recursive: true });
    const seeded = Array.from({ length: report.REPORT_KEEP + 2 }, (_unused, index) =>
      path.join(reportRoot, `novus-rapor-1999010${(index % 9) + 1}-06${String(index).padStart(2, '0')}.md`));
    for (const file of seeded) fs.writeFileSync(file, '# eski\n');
    cleaner.registerTarget({ id: 'selftest-sched', label: 'Sandbox zamanlanmış', roots: [root], risk: 'low' });
    try {
      const run = await schedule.runScheduled({ source: 'manual' });
      assert.ok(run.ok, `zamanlanmış çalışma başarısız: ${run.error}`);
      assert.ok(run.ids.includes('selftest-sched') && run.ids.every((id) => id.startsWith('selftest-')), `gerçek hedefe dokunuldu: ${run.ids.join(',')}`);
      assert.ok(run.freed >= 500, `serbest kalan az: ${run.freed}`);
      assert.ok(run.deleted >= 2, `silinen dosya az: ${run.deleted}`);
      assert.ok(!fs.existsSync(path.join(root, 'a.tmp')) && !fs.existsSync(path.join(root, 'alt', 'b.tmp')), 'sandbox dosyaları silinmedi');
      assert.ok(run.backupCount >= 1, '.reg yedeği oluşmadı');
      assert.ok(run.backupDir.startsWith(app.getPath('userData')), '.reg yedeği userData dışında');
      assert.ok(run.backupFiles.includes('hkcu-run.reg'), 'HKCU Run yedeği listede yok');
      const regFile = path.join(run.backupDir, 'hkcu-run.reg');
      assert.ok(fs.existsSync(regFile), 'taze .reg yedeği budama tarafından silinmedi');
      assert.ok(!run.backupFiles.some((name) => !/\.reg$/i.test(name)), 'yedek listesi yabancı klasör içeriyor');
      const raw = fs.readFileSync(regFile);
      assert.ok(raw.length > 0 && /HKEY_CURRENT_USER/i.test(`${raw.toString('utf16le')} ${raw.toString('utf8')}`), '.reg dosyası boş ya da yanlış');
      const log = store.get().scheduleLog ?? [];
      assert.equal(log[0]?.source, 'manual');
      assert.equal(log[0]?.at, run.at);
      assert.equal(log[0]?.backupCount, run.backupCount);
      /* 1.2.0: the same run also takes a quick security pulse and files its summary in the row. */
      assert.deepEqual(schedule.SCHEDULE_SCAN_LAYERS.slice().sort(), ['hosts', 'posture', 'startup'], 'zamanlanmış tarama katmanları değişmiş');
      const pulse = run.scan ?? {};
      assert.equal(pulse.ok, true, `zamanlanmış güvenlik nabzı çalışmadı: ${pulse.error}`);
      assert.ok(['clean', 'caution', 'risk', 'severe'].includes(pulse.verdict), `nabız kararı geçersiz: ${pulse.verdict}`);
      assert.deepEqual(pulse.layers, schedule.SCHEDULE_SCAN_LAYERS, `nabız katmanları uyuşmuyor: ${pulse.layers}`);
      assert.equal(pulse.total, pulse.high + pulse.medium + pulse.low + pulse.info, 'nabız sayaçları tutarsız');
      assert.equal(pulse.alerted, pulse.high + pulse.medium + pulse.low > 0, 'uyarı bayrağı bulgu sayısıyla uyuşmuyor');
      assert.ok(/^scan-\d+$/.test(pulse.id), `tarama kimliği biçimsiz: ${pulse.id}`);
      assert.equal(log[0]?.scan?.ok, true, 'tarama özeti günlük satırına işlenmedi');
      assert.equal(log[0]?.scan?.id, pulse.id, 'günlükteki tarama kimliği yanıtla uyuşmuyor');
      /* 1.2.0: the same run also files a disk pulse — fixed-drive fullness, no folder walk. */
      const diskPulse = run.disk ?? {};
      assert.equal(diskPulse.ok, true, `haftalık disk anlık görüntüsü alınamadı: ${diskPulse.error}`);
      assert.ok(Array.isArray(diskPulse.drives) && diskPulse.drives.length >= 1, 'disk anlık görüntüsü sürücü içermiyor');
      assert.ok(diskPulse.drives.every((d) => /^[A-Z]:$/.test(d.letter) && d.total > 0 && d.free >= 0 && d.percent >= 0 && d.percent <= 100), 'disk satırı geçersiz');
      assert.equal(diskPulse.total, diskPulse.drives.reduce((sum, d) => sum + d.total, 0), 'disk toplamı tutmuyor');
      assert.equal(diskPulse.free, diskPulse.drives.reduce((sum, d) => sum + d.free, 0), 'disk boş toplamı tutmuyor');
      assert.equal(log[0]?.disk?.ok, true, 'disk özeti günlük satırına işlenmedi');
      assert.ok(JSON.stringify(log[0]).length < 4000, 'zamanlanmış günlük satırı taramayla şişti');
      assert.ok(foreign.every((dir) => fs.existsSync(dir)), 'budama yabancı klasörü sildi');

      /* ---- 0.8.0: the same run also exports the weekly system report ---- */
      assert.ok(run.reportFile && !run.reportError, `haftalık rapor yazılmadı: ${run.reportError}`);
      assert.ok(run.reportFile.startsWith(reportRoot), 'rapor reports/ dışında yazıldı');
      assert.ok(report.REPORT_RE.test(path.basename(run.reportFile)), `rapor adı biçimsiz: ${path.basename(run.reportFile)}`);
      assert.ok(fs.existsSync(run.reportFile), 'rapor dosyası diskte yok');
      assert.ok(fs.readFileSync(run.reportFile, 'utf8').includes('# Novus sistem raporu'), 'rapor içeriği boş/yanlış');
      assert.equal(log[0]?.reportFile, run.reportFile, 'rapor günlük satırına işlenmedi');
      const kept = fs.readdirSync(reportRoot).filter((name) => report.REPORT_RE.test(name));
      assert.equal(kept.length, report.REPORT_KEEP, `rapor sürgüsü ${kept.length} dosya bıraktı`);
      assert.ok(kept.includes(path.basename(run.reportFile)), 'taze rapor sürgü tarafından silindi');
      assert.ok(!seeded.slice(0, 3).some((file) => fs.existsSync(file)), 'en eski raporlar duruyor');

      /* The switch really gates it, and the report is only a bonus for `ok`. */
      const prevWeekly = store.get().settings.weeklyReport;
      try {
        store.setSettings({ weeklyReport: false });
        assert.equal((await schedule.exportWeeklyReport()).skipped, true, 'kapalı haftalık rapor yine de yazdı');
        store.setSettings({ weeklyReport: true });
        const again = await schedule.exportWeeklyReport();
        assert.ok(again.file && !again.error, `açık haftalık rapor yazmadı: ${again.error}`);
        const st = await schedule.status();
        assert.equal(st.weeklyReport, true, 'schedule:status haftalık raporu bildirmiyor');
        assert.equal(st.reportDir, reportRoot, 'schedule:status rapor klasörünü bildirmiyor');
      } finally {
        store.setSettings({ weeklyReport: prevWeekly !== false });
      }

      /* The disk pulse switch gates the snapshot the same way. */
      const prevDiskSnap = store.get().settings.diskSnapshot;
      try {
        store.setSettings({ diskSnapshot: false });
        assert.equal((await schedule.captureDiskSnapshot()).skipped, true, 'kapalı disk anlık görüntüsü yine de alındı');
        store.setSettings({ diskSnapshot: true });
        const pulse = await schedule.captureDiskSnapshot();
        assert.equal(pulse.ok, true, `açık disk anlık görüntüsü alınamadı: ${pulse.error}`);
        assert.ok(pulse.drives.length >= 1, 'disk anlık görüntüsü sürücü içermiyor');
        const st = await schedule.status();
        assert.equal(st.diskSnapshot, true, 'schedule:status disk anlık görüntüsünü bildirmiyor');
      } finally {
        store.setSettings({ diskSnapshot: prevDiskSnap !== false });
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      for (const dir of foreign) fs.rmSync(dir, { recursive: true, force: true });
      for (const file of seeded) fs.rmSync(file, { force: true });
      /* The run's own report is test residue in a temp profile; drop the whole folder. */
      fs.rmSync(reportRoot, { recursive: true, force: true });
      /* Earlier builds left restored sets here; sweep them so the temp root stays clean. */
      try {
        for (const stale of fs.readdirSync(schedRoot).filter((n) => n.startsWith('imported-'))) {
          fs.rmSync(path.join(schedRoot, stale), { recursive: true, force: true });
        }
      } catch { /* best effort */ }
    }
  });

  /* 0.7.0: network diagnostics — host sanitising + localized output parsing. */
  await check('netdiag: host sanitising and ping/trace parsing', () => {
    assert.equal(netdiag.sanitizeHost('https://www.google.com/search?q=x'), 'www.google.com');
    assert.equal(netdiag.sanitizeHost('8.8.8.8'), '8.8.8.8');
    assert.equal(netdiag.sanitizeHost('80'), null, 'bare number accepted');
    assert.equal(netdiag.sanitizeHost('a b'), null, 'space accepted');
    assert.equal(netdiag.sanitizeHost('evil;calc'), null, 'semicolon accepted');
    assert.equal(netdiag.sanitizeHost(''), null, 'empty accepted');
    assert.equal(netdiag.sanitizeHost('1.2.3.4 && calc.exe'), null, 'shell metachars accepted');

    const tr = netdiag.parsePing([
      '127.0.0.1 yanıt: zaman=12,4ms TTL=128',
      '127.0.0.1 yanıt: zaman=13,6ms TTL=128',
      '127.0.0.1 ping istatistikleri:',
      '    Gönderilen = 2, Alınan = 2, Kayıp = 0 (%0 kayb),',
      '    En az = 12,4ms, En çok = 13,6ms, Ortalama = 13,0ms',
    ].join('\n'));
    assert.equal(tr.loss, 0, 'kayıp yüzdesi okunamadı');
    assert.ok(tr.replied >= 1 && Number.isFinite(tr.avg), 'ortalama hesaplanmadı');
    assert.ok(tr.min <= tr.avg && tr.avg <= tr.max, 'min/avg/max sıralaması bozuk');
    assert.equal(netdiag.parsePing(null).avg, null, 'boş girdide ortalama var');
    assert.equal(netdiag.parsePing('').replied, 0, 'boş girdide yanıt var');

    // Real Windows output is usually sub-millisecond on loopback: "time<1ms" with an
    // integer summary line. Neither carries the "=12,4ms" shape the first parser wanted.
    const en = netdiag.parsePing([
      'Pinging 127.0.0.1 with 32 bytes of data:',
      'Reply from 127.0.0.1: bytes=32 time<1ms TTL=128',
      'Reply from 127.0.0.1: bytes=32 time=2ms TTL=128',
      'Reply from 127.0.0.1: bytes=32 time<1ms TTL=128',
      'Reply from 127.0.0.1: bytes=32 time<1ms TTL=128',
      'Ping statistics for 127.0.0.1:',
      '    Packets: Sent = 4, Received = 4, Lost = 0 (0% loss),',
      'Approximate round trip times in milli-seconds:',
      '    Minimum = 0ms, Maximum = 2ms, Average = 0ms',
    ].join('\n'));
    assert.equal(en.sent, 4, 'gönderilen sayısı okunamadı');
    assert.equal(en.replied, 4, 'yanıt sayısı okunamadı');
    assert.equal(en.loss, 0, 'ingilizce kayıp okunamadı');
    assert.equal(en.avg, 0, 'özet ortalaması kullanılmadı');
    assert.equal(en.max, 2, 'özet en yüksek değeri kullanılmadı');

    const trSub = netdiag.parsePing([
      '127.0.0.1 yanıt veriyor: zaman<1ms TTL=128',
      '127.0.0.1 yanıt veriyor: zaman<1ms TTL=128',
      '127.0.0.1 ping istatistikleri:',
      '    Gönderilen = 2, Alınan = 2, Kayıp = 0 (%0 kayb),',
      '    En az = 0ms, En çok = 1ms, Ortalama = 0ms',
    ].join('\n'));
    assert.equal(trSub.replied, 2, 'türkçe "yanıt veriyor" sayılmadı');
    assert.equal(trSub.min, 0, 'türkçe özet en az değeri okunamadı');

    const dead = netdiag.parsePing([
      'İstek zaman aşımına uğradı.',
      '10.255.255.1 ping istatistikleri:',
      '    Gönderilen = 4, Alınan = 0, Kayıp = 4 (%100 kayb),',
    ].join('\n'));
    assert.equal(dead.loss, 100, 'tam kayıp okunamadı');
    assert.equal(dead.replied, 0, 'yanıtsız ölçümde yanıt var');
    assert.equal(dead.avg, null, 'yanıtsız ölçümde ortalama üretildi');

    const rows = netdiag.parseTrace([
      '  1     1 ms     1 ms    <1 ms  192.168.1.1',
      '  2    10 ms     9 ms    11 ms  10.0.0.1',
      '  3     *        *        *     Zaman aşımı.',
      '  4    20 ms    21 ms    20 ms  server.example.com [93.184.216.34]',
    ].join('\n'));
    assert.equal(rows.length, 4, 'hop sayısı yanlış');
    assert.equal(rows[0].host, '192.168.1.1');
    assert.equal(rows[0].ms, 1);
    assert.equal(rows[2].host, '*', 'zaman aşımı satırı işlenmedi');
    assert.equal(rows[3].host, 'server.example.com');
    assert.equal(rows[3].ms, 20);
  });

  /* 0.7.0: GPU online helpers — pure version compare + landing-page parse. */
  await check('gpu online: version compare and latest-version parser', () => {
    assert.equal(gpu.compareVersions('572.16', '560.94'), 1);
    assert.equal(gpu.compareVersions('552.22', '552.22'), 0);
    assert.equal(gpu.compareVersions('550.1', '550.10'), -1);
    assert.equal(gpu.compareVersions('552.22', null), 1, 'null sürüm daha büyük sayıldı');
    assert.equal(gpu.parseNvidiaLatest('\n   566.36   \n'), '566.36', 'çıplak satır okunamadı');
    assert.equal(gpu.parseNvidiaLatest('Get your <a>driver version 572.44</a> now'), '572.44', 'html kalıbı okunamadı');
    assert.equal(gpu.parseNvidiaLatest('no versions here'), null, 'sürüm olmayan metinde değer üretildi');
  });

  /* 0.7.0: game auto-detection classifier (pure). */
  await check('profiles: game candidate classifier', () => {
    const rows = [
      { name: 'cs2', windowTitle: 'Counter-Strike 2', description: 'Counter-Strike 2' },
      { name: 'explorer', windowTitle: 'File Explorer', description: 'Windows Explorer' },
      { name: 'novushelper', windowTitle: 'Novus', description: 'Novus helper' },
      { name: 'somegame', windowTitle: 'Some Game', description: 'Some Game (2024)' },
      { name: 'headlessexe', windowTitle: '   ', description: 'Cool Game (2023)' },
    ];
    const out = profiles.classifyGameCandidates(rows, []);
    const byProc = Object.fromEntries(out.map((c) => [c.process, c]));
    assert.ok(byProc.cs2 && byProc.cs2.confidence === 100, 'bilinen oyun 100 güvenle işaretlenmedi');
    assert.ok(byProc.somegame && byProc.somegame.confidence === 80, 'yıl sezgisi çalışmadı');
    assert.ok(!byProc.explorer, 'sistem süreci oyun sayıldı');
    assert.ok(!byProc.novushelper, 'kendi uygulaması oyun sayıldı');
    assert.ok(!byProc.headlessexe, 'penceresiz süreç aday oldu');
    assert.equal(out[0].process, 'cs2', 'adaylar güvene göre sıralanmadı');
    const filtered = profiles.classifyGameCandidates(rows, [{ process: 'cs2' }]);
    assert.ok(!filtered.some((c) => c.process === 'cs2'), 'mevcut profil yeniden önerildi');
  });

  /* 0.7.0: games library filter (pure over scanned app rows). */
  await check('apps: gamesOf narrows a scan to games', () => {
    const games = apps.gamesOf([
      { name: 'Steam', source: 'steam', kind: 'app' },
      { name: 'Notepad', group: 'accessories', kind: 'app' },
      { name: 'Grand Theft Auto V', group: 'games', kind: 'app' },
      { name: 'Docs', kind: 'url' },
    ]);
    const names = games.map((g) => g.name);
    assert.equal(games.length, 2, `beklenmeyen oyun listesi: ${names.join(', ')}`);
    assert.ok(names.includes('Steam') && names.includes('Grand Theft Auto V'));
  });

  /* 0.7.0: battery + disk health mappers (pure over canned CIM rows). */
  await check('health: battery wear and disk/TRIM report mapping', () => {
    const none = health.batteryReport({ batteries: [], chemistry: [] });
    assert.equal(none.hasBattery, false);
    const good = health.batteryReport({
      batteries: [{ estimatedCharge: 80, batteryStatus: 2 }],
      chemistry: [{ designCapacity: 50000, fullChargeCapacity: 42500 }],
    });
    assert.equal(good.hasBattery, true);
    assert.equal(good.wear, 15, 'yıpranma yüzdesi yanlış');
    assert.equal(good.grade, 'iyi');
    assert.equal(good.percent, 80);
    assert.equal(good.charging, true);
    const bad = health.batteryReport({
      batteries: [{ estimatedCharge: 40, batteryStatus: 1 }],
      chemistry: [{ designCapacity: 50000, fullChargeCapacity: 30000 }],
    });
    assert.equal(bad.wear, 40);
    assert.equal(bad.grade, 'kritik');
    const disks = health.diskHealthReport({
      drives: [{ model: 'Samsung SSD 980', size: 500 * 1024 ** 3, mediaType: 'SSD Fixed', status: 'OK' }],
      trim: 0,
    });
    assert.equal(disks.trim, true, 'TRIM 0 açık sayılmadı');
    assert.equal(disks.disks[0].media, 'SSD');
    assert.equal(disks.disks[0].tone, 'success');
    assert.equal(health.diskHealthReport({ drives: [], trim: 1 }).trim, false, 'TRIM 1 kapalı sayılmadı');
    assert.equal(health.diskHealthReport({ drives: [{ model: 'X', status: 'Unknown' }], trim: null }).disks[0].tone, 'muted');

    // Win32_DiskDrive.MediaType says "Fixed hard local media" for SSDs too — it must never
    // be read as HDD; the SSD/HDD answer comes from Get-PhysicalDisk matched on model name.
    const ambiguous = health.diskHealthReport({
      drives: [{ model: 'HI-LEVEL ELITE SERI 256GB', size: 256 * 1024 ** 3, mediaType: 'Fixed hard local media', status: 'OK' }],
      trim: 0,
    });
    assert.equal(ambiguous.disks[0].media, 'Disk', 'MediaType tek başına SSD/HDD sayıldı');
    const paired = health.diskHealthReport({
      drives: [
        { model: 'HI-LEVEL ELITE SERI 256GB', mediaType: 'Fixed hard local media', status: 'OK' },
        { model: 'WDC WD5000AADS-00S9B1', mediaType: 'Fixed hard local media', status: 'OK' },
      ],
      physical: [
        { model: 'HI-LEVEL ELITE SERI 256GB ATA Device', media: 'SSD', health: 'Healthy', size: 256 * 1024 ** 3 },
        { model: 'WDC WD5000AADS-00S9B1', media: 'HDD', health: 'Warning', size: 500 * 1024 ** 3 },
      ],
      trim: 0,
    });
    assert.equal(paired.disks[0].media, 'SSD', 'fiziksel disk eşleşmesiyle SSD bulunamadı');
    assert.equal(paired.disks[1].media, 'HDD', 'fiziksel disk eşleşmesiyle HDD bulunamadı');
    assert.equal(paired.disks[0].size, 256 * 1024 ** 3, 'boyut fiziksel satırdan alınmadı');
    assert.equal(health.diskHealthReport({ drives: [{ model: 'Samsung 980' }], physical: [{ model: 'Samsung 980', media: 'SSD', health: 'Healthy' }], trim: null }).disks[0].tone, 'success', 'Healthy durumu başarı sayılmadı');
    assert.equal(health.diskHealthReport({ drives: [{ model: 'Samsung 980' }], physical: [{ model: 'Samsung 980', media: 'SSD', health: 'Warning' }], trim: null }).disks[0].tone, 'warning', 'Warning durumu uyarı sayılmadı');
  });

  /* 0.7.0: backup validate → export → import round trip against the live store. */
  await check('backup: validate, export and import round trip', () => {
    assert.ok(backup.validateBackup({}).error, 'boş nesne kabul edildi');
    assert.ok(backup.validateBackup({ format: 'other', data: {} }).error, 'yanlış format kabul edildi');
    assert.ok(backup.validateBackup({ format: backup.FORMAT, data: { links: 'nope' } }).error, 'liste olmayan bağlantılar kabul edildi');
    assert.equal(backup.validateBackup({ format: backup.FORMAT, data: { settings: {}, links: [] } }).ok, true);
    assert.ok(backup.validateBackup({ format: backup.FORMAT, data: {}, reg: 'x' }).error, 'bozuk reg kabul edildi');
    assert.ok(backup.exportBackup('relative/path.json').error, 'göreceli yol kabul edildi');

    const before = JSON.parse(JSON.stringify(store.get()));
    const root = path.join(os.tmpdir(), `novus-backup-${process.pid}`);
    const file = path.join(root, 'novus-yedek.json');
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(backup.importRoot(), { recursive: true, force: true });
    const scheduledBefore = (() => { try { return fs.readdirSync(backup.backupRoot()).sort(); } catch { return []; } })();
    const made = [];
    try {
      const exp = backup.exportBackup(file);
      assert.ok(!exp.error && fs.existsSync(exp.file), `dışa aktarma başarısız: ${exp.error}`);
      assert.ok(exp.bytes > 0 && Number.isInteger(exp.regCount), 'dışa aktarma alanları eksik');
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.equal(parsed.format, backup.FORMAT);
      assert.equal(backup.validateBackup(parsed).ok, true, 'üretilen dosya doğrulanamadı');

      const imp = backup.importBackup(file);
      assert.ok(imp.ok, `içe aktarma başarısız: ${imp.error}`);
      assert.ok(imp.safety && imp.counts && typeof imp.regRestored === 'number');

      /* Regression (0.7.0): restored sets belong to backups/imported. Dropping them into
         backups/scheduled made schedule.js count them as newer snapshots and prune the
         real one it had just written. Four imports must also respect IMPORT_KEEP. */
      for (let i = 0; i < 4; i += 1) {
        const docFile = path.join(root, `sentetik-${i}.json`);
        fs.writeFileSync(docFile, JSON.stringify({
          format: backup.FORMAT,
          version: 1,
          exportedAt: 1767225600000 + i * 60000, // 2026-01-01T00:00, 00:01, 00:02, 00:03
          data: { settings: {}, links: [] },
          reg: [{ dir: '20260101-000000', name: 'hkcu-run.reg', data: Buffer.from('HKEY_CURRENT_USER\\test', 'utf16le').toString('base64') }],
        }), 'utf8');
        const one = backup.importBackup(docFile);
        assert.ok(one.ok && one.regRestored === 1, `sentetik içe aktarma ${i}: ${one.error}`);
        assert.ok(one.regDir.startsWith(backup.importRoot()) && fs.existsSync(path.join(one.regDir, 'hkcu-run.reg')), 'geri yüklenen .reg backups/imported altına yazılmadı');
      }
      const kept = fs.readdirSync(backup.importRoot()).sort();
      assert.equal(kept.length, backup.IMPORT_KEEP, `aktarılan set sayısı budanmadı: ${kept.join(',')}`);
      assert.ok(!kept.some((name) => name.endsWith('00-00-00')), 'en eski set silinmedi');
      assert.deepEqual((() => { try { return fs.readdirSync(backup.backupRoot()).sort(); } catch { return []; } })(), scheduledBefore, 'içe aktarma zamanlanmış yedek klasörüne dokundu');

      /* Regression: older builds left restored sets inside backups/scheduled. Their names
         sort after every numeric stamp, so collection must still prefer the real snapshots. */
      const legacy = path.join(backup.backupRoot(), 'imported-2030-01-01T00-00-00');
      const stamps = ['20200101-000000', '20200102-000000', '20200103-000000', '20200104-000000'];
      made.push(legacy, ...stamps.map((name) => path.join(backup.backupRoot(), name)));
      for (const dir of made) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'hkcu-run.reg'), Buffer.from('HKEY_CURRENT_USER\\x', 'utf16le'));
      }
      const collected = backup.collectRegBackups();
      assert.ok(collected.length >= 3, `gerçek setler derlenemedi: ${collected.length}`);
      assert.ok(collected.every((entry) => /^\d{8}-\d{6}$/.test(entry.dir)), `yabancı klasör derlendi: ${[...new Set(collected.map((entry) => entry.dir))].join(',')}`);
      assert.ok(!collected.some((entry) => entry.dir === 'imported-2030-01-01T00-00-00'), 'eski aktarım klasörü tercih edildi');
    } finally {
      store.update((doc) => { for (const key of Object.keys(doc)) delete doc[key]; Object.assign(doc, before); });
      fs.rmSync(root, { recursive: true, force: true });
      for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(backup.importRoot(), { recursive: true, force: true });
      try {
        for (const leftover of fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('novus-data.pre-import-'))) {
          fs.rmSync(path.join(path.dirname(store.file), leftover), { force: true });
        }
      } catch { /* best effort */ }
    }
  });

  /* 0.7.0: system report Markdown builder + filename + path guard.
     1.0.0: the headings are dictionary keys, so one machine answers in two languages — proved
     by rendering the same fixture twice and requiring the foreign headings to be absent. */
  await check('report: markdown build, filename and path guard', async () => {
    assert.match(report.suggestedFileName(new Date(2026, 11, 20, 9, 5)), /^novus-rapor-20261220-0905\.md$/);
    const fixture = {
      info: { version: '0.7.0', electron: '38', chrome: '140', node: '22', platform: 'win32', release: '10.0.19045', arch: 'x64' },
      stats: { cpu: { model: 'Test CPU', cores: 8 }, memory: { used: 1, total: 4, percent: 25 }, uptimeSeconds: 3700, powerPlan: 'Yüksek' },
      gpus: { gpus: [{ name: 'RTX 4070', vendorName: 'NVIDIA', driverLabel: '572.16', driverDate: Date.now(), statusLabel: 'Güncel' }] },
      drives: [{ label: 'C', letter: 'C:', used: 100, total: 500, percent: 20 }],
      healthDoc: { hasBattery: false, trim: true, disks: [] },
      scheduleDoc: { installed: false },
      profileDoc: { log: [] },
    };
    const previousLang = store.get().settings.lang;
    try {
      for (const [code, other] of [['tr', 'en'], ['en', 'tr']]) {
        store.setSettings({ lang: code });
        const dict = require(`../shared/locales/${code}.json`);
        const foreign = require(`../shared/locales/${other}.json`);
        const md = report.buildMarkdown(fixture);
        for (const key of ['rpt.title', 'rpt.section.hardware', 'rpt.section.gpus', 'rpt.section.disks', 'rpt.section.records']) {
          assert.ok(md.includes(dict[key]), `rapor başlığı ${code} dilinde değil: ${key}`);
        }
        assert.ok(md.includes('RTX 4070') && md.includes('TRIM'), 'içerik eksik');
        assert.ok(!md.includes(foreign['rpt.section.gpus']), `başlık öteki dilde de kalıyor: ${other}`);
      }
    } finally {
      store.setSettings({ lang: previousLang });
    }
    const bad = await report.writeReport('relative.md');
    assert.ok(bad.error, 'göreceli yola rapor yazıldı');
  });

  /*
    0.8.0: system tray. The menu is a plain template and the close decision a pure predicate,
    so the two things that used to be invisible to a test are now proven: a tray action can
    never crash main, and an intentional quit is not swallowed by close-to-tray.
  */
  await check('tray: menu template, close predicate and status', () => {
    const rows = tray.menuTemplate({});
    assert.deepEqual(rows.map((row) => row.id).filter(Boolean), ['open', 'boost', 'tab', 'report', 'keep', 'quit'], 'menü satırları eksik');
    assert.equal(rows.find((row) => row.id === 'keep')?.type, 'checkbox', 'bekleme anahtarı onay kutusu değil');

    const fired = [];
    const menu = tray.buildMenu({
      keepEnabled: true,
      onOpen: () => fired.push('open'),
      onBoost: () => fired.push('boost'),
      onNewTab: () => fired.push('tab'),
      onReport: () => fired.push('report'),
      onToggleKeep: () => fired.push('keep'),
      onQuit: () => fired.push('quit'),
    });
    const byLabel = new Map(menu.items.filter((item) => item.label).map((item) => [item.label, item]));
    /* 1.0.0: the tray is main-process UI, so its words come from the dictionary too — reading
       them back out of the locale file is the only way to notice a hardcoded label. */
    const hereCode = lang.currentLang();
    const otherCode = hereCode === 'en' ? 'tr' : 'en';
    const trayDict = require(`../shared/locales/${hereCode}.json`);
    const otherDict = require(`../shared/locales/${otherCode}.json`);
    const expected = {
      open: trayDict['tray.open'],
      boost: trayDict['tray.boost'],
      tab: trayDict['tray.newTab'],
      report: trayDict['tray.report'],
      keep: trayDict['tray.keep'],
      quit: trayDict['tray.quit'],
    };
    /* Read the checkbox state before the loop: clicking a MenuItem flips it, which is
       exactly why `applyMenu` rebuilds the whole menu after the setting changes. */
    assert.equal(byLabel.get(expected.keep).checked, true, 'onay kutusu durumu taşınmıyor');
    for (const [action, label] of Object.entries(expected)) {
      const item = byLabel.get(label);
      assert.ok(item, `menü satırı yok: ${label}`);
      item.click();
      assert.equal(fired[fired.length - 1], action, `yanlış eylem: ${label} → ${fired[fired.length - 1]}`);
    }
    assert.equal(fired.length, 6, 'tepsi eylemlerinden biri kayboldu');

    const trap = tray.buildMenu({ onQuit: () => { throw new Error('tuzak'); } });
    const quitItem = trap.items.find((item) => item.label === expected.quit);
    assert.ok(quitItem, 'çıkış satırı kurulmadı');
    assert.doesNotThrow(() => quitItem.click(), 'tepsi eylemi ana süreci çökertti');

    assert.equal(tray.shouldHideOnClose({}), false, 'ayar yokken pencere saklanıyor');
    assert.equal(tray.shouldHideOnClose({ setting: true, trayReady: true }), true, 'tepsi yakalamıyor');
    assert.equal(tray.shouldHideOnClose({ setting: true, trayReady: true, quitting: true }), false, 'çıkış tepsiye takıldı');
    assert.equal(tray.shouldHideOnClose({ setting: true, trayReady: false }), false, 'tepsi olmadan pencere saklandı');

    /* `--selftest` never raises a tray, so nothing may pretend one exists. */
    assert.equal(tray.trayReady(), false, 'selftest tepsi oluşturdu');
    assert.equal(tray.isQuitting(), false, 'kapanış çıkış sayılıyor');
    assert.equal(tray.refreshTrayMenu(), false, 'tepsi yokken menü yenilendi');
    assert.equal(tray.hideToTray(null)?.error, trayDict['tray.noTray'], 'tepsi yokken pencere gizlenebiliyor');

    const status = tray.status();
    assert.equal(status.ready, false, 'tepsi durumu yalan söylüyor');
    assert.equal(typeof status.closeToTray, 'boolean');
    assert.equal(status.reportsDir, report.reportRoot(), 'Ayarlar rapor klasörünü yanlış bildiriyor');
    assert.equal(status.reportKeep, report.REPORT_KEEP, 'rapor saklama sayısı bildirilmiyor');
    assert.equal(status.hintCooldownDays, 7, 'ipucu bekleme süresi 7 gün değil');

    const icon = tray.trayIcon();
    assert.ok(!icon.isEmpty(), 'tepsi simgesi boş');
    assert.equal(icon.getSize().width, 16, 'tepsi simgesi 16px değil');

    /* Ayarlar and the tray checkbox must read the very same switch. */
    const prevClose = store.get().settings.closeToTray;
    try {
      store.setSettings({ closeToTray: false });
      assert.equal(tray.closeToTrayEnabled(), false, 'kapalı ayar okunmadı');
      assert.equal(tray.shouldHideOnClose({ setting: tray.closeToTrayEnabled(), trayReady: true }), false, 'kapalıyken pencere saklandı');
      store.setSettings({ closeToTray: true });
      assert.equal(tray.closeToTrayEnabled(), true, 'açık ayar okunmadı');
    } finally {
      store.setSettings({ closeToTray: prevClose !== false });
    }

    /* A rebuilt menu follows the new language. The balloons are built from the same table, so
       every notification key has to exist in both — a missing one would fall back to Turkish. */
    const prevLang = store.get().settings.lang;
    try {
      store.setSettings({ lang: otherCode });
      const labels = new Set(tray.buildMenu({}).items.filter((item) => item.label).map((item) => item.label));
      assert.ok(labels.has(otherDict['tray.quit']), 'tepsi menüsü dili takip etmiyor');
      assert.ok(!labels.has(trayDict['tray.quit']), 'tepsi menüsü eski dilde kaldı');
      for (const key of Object.keys(otherDict)) {
        if (!key.startsWith('tray.')) continue;
        assert.ok(typeof otherDict[key] === 'string' && otherDict[key].length, `tepsi anahtarı boş: ${key}`);
        assert.notEqual(otherDict[key], trayDict[key], `tepsi anahtarı çevrilmemiş: ${key}`);
      }
    } finally {
      store.setSettings({ lang: prevLang });
    }
  });

  /* 1.1.0: Tasarım Stüdyosu. The token table is the whole contract — the settings card cannot show a knob
     that is not listed here, and a hand-edited or imported profile cannot smuggle a declaration past
     this gate into a style property. */
  await check('design studio: token table, sanitiser and store round trip', () => {
    assert.ok(design.count() >= 50, `stüdyo 50 seçeneğin altında kaldı: ${design.count()}`);
    const ids = design.TOKENS.tokens.map((token) => token.id);
    assert.equal(new Set(ids).size, ids.length, 'token tablosunda yinelenen id var');
    assert.ok(new Set(design.TOKENS.tokens.map((token) => token.g)).size >= 6, 'token grup sayısı az');
    for (const token of design.TOKENS.tokens) {
      assert.ok(['bool', 'range', 'select', 'color', 'text'].includes(token.k), `bilinmeyen token türü: ${token.id}`);
      assert.ok(token.tr && token.en, `çevirisi eksik token: ${token.id}`);
      /* A token that paints nothing would be a lie in the card: every row either names a CSS variable,
         names a data- attribute that globals.css reads, or is marked `use: js` for lib/design.js. */
      assert.ok(Boolean(token.c) + Boolean(token.attr) + (token.use === 'js' ? 1 : 0) === 1, `hedefi belirsiz token: ${token.id}`);
      if (token.c) assert.ok(token.c.startsWith('--ds-'), `değişken adı sözleşmeye uymuyor: ${token.id}`);
      if (token.attr) assert.ok(String(token.attr).startsWith('data-'), `nitelik adı sözleşmeye uymuyor: ${token.id}`);
      if (token.k === 'select') {
        assert.ok(Array.isArray(token.options) && token.options.some((option) => option.v === String(token.v)), `varsayılanı seçeneklerde yok: ${token.id}`);
      }
      if (token.k === 'range') assert.ok(Number.isFinite(token.min) && Number.isFinite(token.max) && token.min < token.max, `aralığı bozuk: ${token.id}`);
    }

    /* A value equal to the shipped default is dropped, so an untouched studio stays an empty object and
       the theme is the only thing painting the window. */
    assert.deepEqual(design.sanitize(design.defaults()), {}, 'varsayılan değer saklandı');
    const picked = design.sanitize({ accent: '#ffb347', motionOff: true, radius: 1, sidebarWidth: 300, bgMode: 'gradient', textScale: 118 });
    assert.deepEqual(picked, { accent: '#ffb347', motionOff: true, radius: 1, sidebarWidth: 300, bgMode: 'gradient', textScale: 118 }, 'geçerli tokenlar reddedildi');

    assert.deepEqual(design.sanitize({ bogus: 1, bgMode: 'kaka' }), {}, 'tablo dışı girdi saklandı');
    assert.equal(design.sanitize({ accent: 'red}body{display:none' }).accent, undefined, 'renk alanından stil sızdı');
    assert.equal(design.sanitize({ uiFont: 'x; });' }).uiFont, undefined, 'yazı tipi alanı süzülmüyor');
    assert.equal(design.sanitize({ bgImage: 'url(evil)' }).bgImage, undefined, 'görsel alanı süzülmüyor');
    assert.equal(design.sanitize({ textScale: 9999 }).textScale, 140, 'aralık kırpılmadı');
    assert.equal(design.sanitize({ sidebarWidth: 'kaçak' }).sidebarWidth, undefined, 'sayı olmayan değer geçti');
    assert.equal(design.resolve({ radius: 2 }).accent, '', 'çözümleme varsayılanı getirmedi');

    /* Persistence the way the card uses it: one token per write, never a wholesale replacement. */
    const previous = JSON.parse(JSON.stringify(store.get().settings.design ?? {}));
    store.setSettings({ design: { accent: '#ffb347' } });
    store.setSettings({ design: { motionOff: true } });
    assert.equal(store.get().settings.design.accent, '#ffb347', 'ikinci yazım ilk tokenı sildi');
    assert.equal(store.get().settings.design.motionOff, true, 'token kalıcı olmadı');

    /* The load path is the import path: a profile that arrives with junk has to be filtered there too. */
    store.save();
    const file = store.file;
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    doc.settings.design = { accent: 'oklch(0.7 0.2 30); rm', radius: 0, bogus: 3 };
    fs.writeFileSync(file, JSON.stringify(doc), 'utf8');
    store.loaded = false;
    assert.deepEqual(store.load().settings.design, {}, 'bozuk profil filitreden geçmedi');
    store.setSettings({ design: previous });

    /* 1.2.0: the curated presets and profile exchange. Presets are data through the same sanitiser:
       every listed value has to survive it unchanged, or the card and the store would disagree. */
    const presetRows = design.presets();
    assert.ok(presetRows.length >= 4 && presetRows.length <= 6, `profil sayısı 4-6 değil: ${presetRows.length}`);
    assert.equal(new Set(presetRows.map((row) => row.id)).size, presetRows.length, 'profil kimlikleri yineleniyor');
    for (const row of presetRows) {
      assert.ok(row.tr && row.en, `profil adı iki dilli değil: ${row.id}`);
      assert.ok(Object.keys(row.values).length >= 3, `profil boş kaldı: ${row.id}`);
      for (const id of Object.keys(row.values)) assert.ok(design.BY_ID.has(id), `profilde bilinmeyen token: ${row.id}/${id}`);
      assert.deepEqual(design.sanitize(row.values), row.values, `profil değeri süzgeçten değişerek geçti: ${row.id}`);
    }
    assert.deepEqual(design.preset('midnight'), presetRows.find((row) => row.id === 'midnight').values, 'tek profil getirilemedi');
    assert.equal(design.preset('nope'), null, 'olmayan profil döndü');
    const presetCopy = design.preset('midnight');
    presetCopy.accent = '#000000';
    assert.equal(design.preset('midnight').accent, '#8ea2ff', 'profil değerleri paylaşılan kopyayla bozuldu');

    const exported = design.exportProfile({ accent: '#ffb347', radius: 1, bogus: 9 });
    assert.equal(exported.format, design.PROFILE_FORMAT, 'dışa aktarma biçimi yok');
    assert.equal(exported.design.accent, '#ffb347');
    assert.equal(exported.design.textScale, 100, 'dışa aktarma çözülmüş tabloyu taşımıyor');
    const roundTrip = design.importProfile(JSON.stringify(exported));
    assert.equal(roundTrip.ok, true, 'dışa aktarılan profil geri alınamadı');
    assert.deepEqual(roundTrip.design, { accent: '#ffb347', radius: 1 }, 'gidiş-dönüş tasarımı değiştirdi');
    assert.equal(roundTrip.rejected, 0, 'temiz profil satır düşürdü');
    assert.deepEqual(design.importProfile('nope'), { ok: false, error: 'json' }, 'bozuk JSON ayıklanmadı');
    assert.deepEqual(design.importProfile({ format: 'other', design: {} }), { ok: false, error: 'format' }, 'yabancı dosya kabul edildi');
    assert.deepEqual(design.importProfile({ format: design.PROFILE_FORMAT, design: [] }), { ok: false, error: 'format' }, 'dizi tasarım kabul edildi');
    const dirty = design.importProfile({ format: design.PROFILE_FORMAT, design: { accent: 'red}body{', radius: 9, bogus: 1, bgMode: 'kaka' } });
    assert.equal(dirty.ok, true, 'geçerli zarf reddedildi');
    assert.deepEqual(dirty.design, { radius: 1.4 }, 'bozuk satırlar süzülmedi');
    assert.equal(dirty.rejected, 3, `reddedilen satır sayısı yanlış: ${dirty.rejected}`);
  });

  /* 1.1.0: yerleşik reklam engelleyici. Everything below is offline — `match()` and `inspect()` are the
     very functions the webRequest hook calls, so a passing check is a passing blocker. */
  await check('adblock: filter list compiles, blocks and exempts', () => {
    const st = adblock.status();
    assert.ok(st.ok && fs.existsSync(st.builtInFile), 'yerleşik filtre dosyası bulunamadı');
    assert.ok(st.hosts >= 80, `alan kuralları derlenmemiş: ${st.hosts}`);
    assert.ok(st.patterns >= 15, `desen kuralları kaybolmuş: ${st.patterns}`);
    assert.ok(st.cosmetic >= 20, `öğe gizleme kuralları az: ${st.cosmetic}`);
    assert.ok(st.exceptions >= 4, 'istisnalar yok olmuş');
    assert.equal(st.dropped, 0, `listede çöpe giden satır var: ${st.dropped}`);
    assert.ok(st.customRules.length === 0 && st.listFiles.length === 0, 'test profili kirli bıraktı');

    for (const url of ['https://www.google-analytics.com/analytics.js', 'https://stats.g.doubleclick.net/r/1', 'https://cdn.criteo.com/x/y.js', 'https://host.example.com/adserver/bid', 'https://x.example.com/pagead/js/adsbygoogle.js']) {
      assert.ok(adblock.match(url, { type: 'script' }), `engellenmesi gereken adres geçti: ${url}`);
    }
    for (const url of ['https://example.com/', 'https://api.github.com/repos', 'http://localhost:5173/main.jsx', 'https://www.youtube.com/watch?v=x']) {
      assert.equal(adblock.match(url, { type: 'script' }), null, `alması gereken adres engellendi: ${url}`);
    }
    /* The exception lane has to beat the generic `/analytics.js` shape, or YouTube stops working. */
    assert.equal(adblock.match('https://www.youtube.com/api/stats/analytics.js', { type: 'script' }), null, 'istisna çalışmadı');
    /* `$script` is a real restriction, not decoration. */
    assert.equal(adblock.match('https://x.example.com/pagead/js/adsbygoogle.js', { type: 'image' }), null, 'tür kısıtı yok sayıldı');

    const css = adblock.cosmeticCss();
    assert.ok(css.includes('.adsbygoogle') && css.includes('!important'), 'kozmetik CSS üretilmedi');

    /* A personal rule joins the live table on the spot and leaves it again. */
    const added = adblock.addRule('||novus-selftest-ads.test^');
    assert.equal(added.ok, true, 'kişisel kural eklenemedi');
    assert.ok(adblock.match('https://a.novus-selftest-ads.test/x.js', {}), 'kişisel kural devreye girmedi');
    assert.ok(adblock.addRule('||novus-selftest-ads.test^').error, 'aynı kural iki kez kabul edildi');
    assert.ok(adblock.removeRule('||novus-selftest-ads.test^').ok, 'kural kaldırılamadı');
    assert.equal(adblock.match('https://a.novus-selftest-ads.test/x.js', {}), null, 'kaldırılan kural hâlâ çalışıyor');

    /* The counter is the promise of the card: a cancelled request moves it, the top list names it and a
       reset zeroes it. `quiet()` keeps the whole run off the operator’s real profile. */
    assert.equal(adblock.quiet(), true, 'selftest sırasında diske yazılıyor');
    const before = adblock.status().total;
    assert.equal(adblock.inspect('https://stats.g.doubleclick.net/r/2', { type: 'script' }), true, 'istek iptal edilmedi');
    assert.equal(adblock.inspect('https://example.com/', {}), false, 'temiz istek iptal edildi');
    assert.equal(adblock.status().total, before + 1, 'sayaç artmadı');
    assert.ok(adblock.top().some((row) => row.host === 'doubleclick.net'), 'en çok engellenen listesi boş');
    assert.equal(adblock.reset().total, 0, 'sayaç sıfırlanmadı');
    assert.equal(adblock.test('not-a-url').error !== undefined, true, 'geçersiz adres sınandı gibi geçti');
    assert.equal(adblock.test('https://google-analytics.com/a.js').blocked, true, 'kuru deneme yanlış yanıtladı');

    /* The switch is the one the settings card flips: off means nothing is cancelled at all. */
    adblock.setEnabled(false);
    assert.equal(adblock.inspect('https://www.google-analytics.com/analytics.js', { type: 'script' }), false, 'kapalıyken de engellendi');
    assert.equal(adblock.status().enabled, false, 'durum anahtarı yansıtmıyor');
    adblock.setEnabled(true);
    assert.equal(adblock.status().enabled, true, 'anahtar geri alınamadı');
  });

  /* 1.1.0: yerleşik ses yükseltici. The gain node itself lives inside the site's document, so from this
     side two things are provable offline and both are the whole contract: the text that gets injected is a
     real, idempotent script that names the right level, and the general switch really is general. */
  await check('volume booster: level maths, injection script and persistence', async () => {
    const injected = (code) => Number(/set\(([\d.]+)\);\s*$/.exec(code)?.[1]);

    assert.equal(audio.NEUTRAL, 100, 'birlik seviye %100 değil');
    assert.equal(audio.clamp('kaçak', 200), 100, 'sayı olmayan seviye unityye düşmedi');
    assert.equal(audio.clamp(-40, 200), 0, 'seviye alttan kırpılmadı');
    assert.equal(audio.clamp(9999, 400), 400, 'seviye üstten kırpılmadı');
    assert.equal(audio.hostOf('https://WWW.YouTube.com/watch?v=1'), 'www.youtube.com', 'alan adı çözümü hatalı');
    assert.equal(audio.hostOf('yerel bir şey'), '', 'geçersiz adres alan sayıldı');

    /* Re-running the patch must be a no-op: an element handed to createMediaElementSource twice throws,
       and a cross-origin element has to be skipped rather than routed, or the page goes silent. */
    assert.ok(audio.BOOTSTRAP.includes('if (window.__novusGain) return;'), 'betik yeniden çalışınca bozuluyor');
    assert.ok(audio.BOOTSTRAP.includes('createMediaElementSource') && audio.BOOTSTRAP.includes('createGain'), 'gain node kurulumu bulunamadı');
    assert.ok(audio.BOOTSTRAP.includes('crossOrigin') && audio.BOOTSTRAP.includes('createDynamicsCompressor'), 'sayfa betiğinde koruma yok');
    new Function(audio.BOOTSTRAP);
    new Function(audio.script(320));
    assert.equal(injected(audio.script(320)), 3.2, 'seviye betiğe yanlış yazıldı');
    assert.equal(injected(audio.script('kaçak')), 1, 'bozuk seviye betiğe sızdı');
    assert.equal(injected(audio.script(90)), 0.9, 'birğin altındaki seviye yuvarlanmadı');

    const st = audio.status();
    assert.equal(st.ok, true);
    assert.equal(st.enabled, true, 'yükseltici kapalı doğdu');
    assert.equal(st.master, 100, 'genel seviye birlik değil');
    assert.equal(st.tabMax, 400);
    assert.equal(st.masterMax, 200);
    assert.ok(st.cap >= st.tabMax, 'tavan sekme sınırının altında');
    assert.equal(audio.factor(4242), 100, 'açık olmayan sekme yükseltildi');
    assert.ok((await audio.setTab(4242, 300)).error, 'kapalı sekmeye seviye verildi');
    assert.ok((await audio.resetTab(4242)).error, 'kapalı sekme sıfırlandı');

    /* A stand-in document records every injection, so the number that reaches the page is testable here
       instead of only against a live tab. */
    const seen = [];
    const view = (url) => ({
      isDestroyed: () => false,
      getURL: () => url,
      executeJavaScript: async (code, options) => {
        seen.push({ code, gesture: options?.userGesture === true });
        const target = injected(code) ?? 1;
        const engaged = target > 1.001;
        return { target, engaged, state: engaged ? 'running' : 'closed', running: engaged, sources: engaged ? 1 : 0, media: engaged ? 1 : 0, skipped: 0, failed: 0, reason: '' };
      },
    });

    try {
      audio.register(9001, view('https://novus-music.test/bir'), 'https://novus-music.test/bir');
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(seen.length, 1, 'sekme açılınca sayfaya hiçbir şey gönderilmedi');
      assert.equal(seen[0].gesture, true, 'kullanıcı etkileşimi istenmedi — AudioContext askıda doğar');
      assert.equal(injected(seen[0].code), 1, 'yeni sekme birlik dışında bir seviyede açıldı');
      assert.equal(audio.level(9001), 100);
      assert.equal(audio.factor(9001), 100);

      const moved = await audio.setTab(9001, 180);
      assert.equal(moved.ok, true, 'sekme seviyesi değişmedi');
      assert.equal(moved.tab.gain, 180);
      assert.equal(moved.tab.factor, 180, 'genel seviye %100 iken çarpan farklı');
      assert.equal(moved.remembered.some((entry) => entry.host === 'novus-music.test' && entry.gain === 180), true, 'alan seviyesi anımsanmadı');
      assert.equal(moved.tab.engaged, true, 'sayfa raporu sekme satırına işlenmedi');
      assert.equal(injected(seen.at(-1).code), 1.8, 'sayfaya başka bir seviye gitti');

      /* The general level multiplies the tab's own, and the cap still holds on top of that. */
      await audio.setMaster(150);
      assert.equal(audio.factor(9001), 270, 'genel seviye çarpılmadı');
      assert.equal(injected(seen.at(-1).code), 2.7, 'çarpan sayfaya ulaşmadı');
      await audio.setTab(9001, 400);
      assert.equal(audio.factor(9001), 400, 'tavan aşıldı');

      /* The switch is not decoration: the page goes back to unity, but the tab keeps what it was set to. */
      await audio.setEnabled(false);
      assert.equal(audio.factor(9001), 100, 'anahtar kapalıyken de yükseltiyor');
      assert.ok((injected(seen.at(-1).code) ?? 9) <= 1.001, 'kapalıyken sayfaya kazanç uygulandı');
      assert.equal(audio.level(9001), 400, 'anahtar sekme seviyesini de sildi');
      await audio.setEnabled(true);
      assert.equal(audio.factor(9001), 400, 'anahtar geri alınamadı');

      /* A new tab on a remembered host starts where that host was left, without anyone asking twice. */
      await audio.setMaster(100);
      audio.register(9002, view('https://novus-music.test/iki'), 'https://novus-music.test/iki');
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(audio.level(9002), 400, 'anımsanan alan seviyesi yeni sekmeye uygulanmadı');

      audio.forget(9001);
      audio.forget(9002);
      assert.equal(audio.status().live, 0, 'kapanan sekme unutulmadı');
      assert.equal(audio.status().tabs.length, 0, 'kapalı sekme satır olarak kaldı');

      /* Persistence, forced rather than awaited: the quit path calls the same flush. */
      audio.setMaster(120);
      audio.flush();
      const doc = JSON.parse(fs.readFileSync(store.file, 'utf8'));
      assert.equal(doc.audio.master, 120, 'genel seviye kalıcı değil');
      assert.equal(doc.audio.remember['novus-music.test'], 400, 'alan seviyesi kalıcı değil');

      /* A profile that arrived from somewhere else is filtered on the way back in rather than clamped: a
         level nobody asked for is dropped, and the general knob returns inside its own range. */
      doc.audio.master = 9999;
      doc.audio.remember = { 'a.test': 250, 'b.test': 99999, 'c.test': 'gürültü', 'd.test': 100, '': 300 };
      fs.writeFileSync(store.file, JSON.stringify(doc), 'utf8');
      store.loaded = false;
      const back = audio.reload();
      assert.equal(back.master, 200, 'genel seviye tavana kırpılmadı');
      assert.deepEqual(back.remembered.map((entry) => entry.host), ['a.test'], 'bozuk anımsatıcı süzülemedi');
    } finally {
      audio.forget(9001);
      audio.forget(9002);
      await audio.resetAll();
      audio.flush();
    }

    assert.equal(audio.status().master, 100, 'sıfırlama genel seviyeyi yerine koymadı');
    assert.equal(audio.status().enabled, true, 'sıfırlama anahtarı kapattı');
    assert.equal(audio.status().remembered.length, 0, 'sıfırlama alan kayıtlarını bıraktı');
    assert.equal(JSON.parse(fs.readFileSync(store.file, 'utf8')).audio.master, 100, 'test profili kirli bıraktı');
  });

  /*
    ---------------------------------------------------------------- 1.1.0 (madde 7): Onar
    The catalogue is the only thing a person can run, so its integrity is the product's safety story:
    every row needs a runner, a group and copy in both languages, or the page would show an empty
    button that does something nobody described.
  */
  await check('repair catalogue: every row has copy, a group and a runner', () => {
    const rows = repair.CATALOG.repairs;
    const s = repair.stats();
    assert.equal(s.total, rows.length, 'sayaç katalog ile uyuşmuyor');
    assert.ok(s.total >= 25, `25 onarım seçeneği koşulunun altında: ${s.total}`);
    assert.equal(new Set(rows.map((row) => row.id)).size, rows.length, 'tekrarlanan onarım kimliği var');
    const groups = new Set(repair.CATALOG.groups.map((group) => group.id));
    assert.ok(groups.size >= 5, `grup sayısı az: ${groups.size}`);
    assert.ok(s.probes >= 3, 'denenebilecek salt okunur onarım yok denecek kadar az');
    assert.ok(s.high >= 1, 'yüksek riskli satır işareti kaybolmuş');
    const kinds = new Set(['command', 'power', 'inspect', 'files']);
    for (const row of rows) {
      assert.ok(groups.has(row.g), `${row.id} bilinmeyen grupta: ${row.g}`);
      assert.ok(['low', 'medium', 'high'].includes(row.risk), `${row.id} riski geçersiz: ${row.risk}`);
      assert.ok(kinds.has(row.kind), `${row.id} türü geçersiz: ${row.kind}`);
      assert.equal(typeof row.admin, 'boolean', `${row.id} admin alanı boolean değil`);
      assert.equal(typeof row.reboot, 'boolean', `${row.id} reboot alanı boolean değil`);
      assert.equal(typeof row.probe, 'boolean', `${row.id} probe alanı boolean değil`);
      for (const code of ['tr', 'en']) {
        assert.ok(String(row[code] ?? '').length > 3, `${row.id} başlığı eksik (${code})`);
        assert.ok(String(row.desc?.[code] ?? '').length > 12, `${row.id} açıklaması eksik (${code})`);
        assert.ok(String(row.undo?.[code] ?? '').length > 5, `${row.id} geri alma notu eksik (${code})`);
      }
      assert.equal(typeof repair.RUNNERS[row.id], 'function', `${row.id} için çalıştırıcı yok`);
      /* A mutating row may never claim to be safely testable: the harness lets exactly the `probe`
         rows through, so a lying flag here would run a real change on a real person. */
      if (row.probe) assert.ok(!row.admin, `${row.id} hem denenebilir hem yönetici isteyen satır olamaz`);
      if (row.kind === 'inspect') assert.ok(row.risk !== 'high', `${row.id} salt okunur ama yüksek riskli`);
    }
    // Nothing may reach the engine by a name the catalogue does not carry.
    assert.deepEqual(Object.keys(repair.RUNNERS).sort(), rows.map((row) => row.id).sort(), 'çalıştırıcı tablosu katalogdan saptı');
  });

  /* The four guards, walked as a table. This is the check that would catch a future row being run
     without approval: the renderer is not trusted to be the only gate. */
  await check('repair gates: confirm, ack, harness and admin in that order', () => {
    const plain = { id: 'düz', risk: 'low', admin: false, probe: true };
    const high = { ...plain, risk: 'high' };
    const privileged = { ...plain, admin: true, probe: false };
    assert.equal(repair.gate(null, { confirm: true, ack: true, elevated: true }), 'unknown', 'olmayan id çalıştırılabiliyor');
    assert.equal(repair.gate(plain, {}), 'confirm', 'onaysız geçildi');
    assert.equal(repair.gate(plain, { confirm: 'true' }), 'confirm', 'onay sıkı true değil');
    assert.equal(repair.gate(plain, { confirm: 1 }), 'confirm', 'onay sayıyla aşıldı');
    assert.equal(repair.gate(plain, { confirm: true }), null);
    assert.equal(repair.gate(high, { confirm: true }), 'ack', 'riskli satır ek onaysız geçildi');
    assert.equal(repair.gate(high, { confirm: true, ack: 'evet' }), 'ack', 'ek onay sıkı true değil');
    assert.equal(repair.gate(high, { confirm: true, ack: true }), null);
    assert.equal(repair.gate(plain, { confirm: true, harness: true }), null, 'salt okunur satır deneme modunda reddedildi');
    assert.equal(repair.gate(privileged, { confirm: true, harness: true, elevated: false }), 'harness', 'deneme modu yazan satırı geçirdi');
    assert.equal(repair.gate(privileged, { confirm: true, elevated: false }), 'admin', 'yetkisiz satır geçirdi');
    assert.equal(repair.gate(privileged, { confirm: true, elevated: true }), null);
    assert.equal(repair.gate(high, {}), 'confirm', 'reddedilme sırası bozuldu');

    const table = [
      [{ timedOut: true, code: 0 }, 'timeout'],
      [{ timedOut: true, ok: false, code: null }, 'timeout'],
      [{ code: 0, ok: false }, 'failed'],
      [{ code: 0 }, 'done'],
      [{ code: 5, ok: true }, 'partial'],
      [{ code: null, ok: true }, 'partial'],
    ];
    for (const [input, want] of table) assert.equal(repair.statusFor(input), want, `durum tablosu: ${JSON.stringify(input)}`);
  });

  /* The five mappers run on canned text, so a Windows answer nobody expected cannot throw the page. */
  await check('repair mappers: hosts, PATH, services, tasks and drivers on canned input', () => {
    const hosts = repair.parseHosts([
      '# Copyright comment line',
      '127.0.0.1     localhost',
      '0.0.0.0 ads.example.test   # pinned by an old list',
      '::1  localhost',
      '198.51.100.7 banking.example.test',
      '',
      'garbage-line',
    ].join('\n'), { file: 'hosts.test', size: 90 });
    assert.equal(hosts.entries, 4, 'hosts satır sayımı: ' + JSON.stringify(hosts));
    assert.equal(hosts.offSite, 1, 'başka adrese yönelen satır bulunamadı');
    assert.equal(hosts.blocked, 3, 'sinkhole sayımı yanlış');
    assert.ok(hosts.findings.some((row) => String(row.value).includes('banking.example.test')), 'şüpheli yönlendirme raporlanmadı');
    assert.equal(repair.parseHosts('').entries, 0, 'boş hosts çöktü');
    assert.equal(repair.parseHosts(null).findings.length, 4, 'hosts bulguları eksik');
    const big = repair.parseHosts('0.0.0.0 a.test', { size: 300 * 1024 });
    assert.ok(big.findings.some((row) => row.tone === 'destructive'), 'aşırı büyük hosts uyarı vermedi');

    const paths = repair.parsePaths('C:\\Windows;;C:\\Windows\\;C:\\Windows;C:\\Gone;%NOT_SET%\\bin', (item) => /^c:\\windows/i.test(item));
    assert.equal(paths.total, 5, `PATH girdisi: ${JSON.stringify(paths)}`);
    assert.equal(paths.stale.length, 2, 'geçersiz PATH girdileri süzülemedi');
    assert.equal(paths.dupes.length, 2, 'mükerrer PATH girdileri bulunamadı');
    assert.equal(paths.findings.length, 3 + 2, 'PATH bulguları satır içermedi');
    assert.deepEqual(repair.parsePaths('', () => true).stale, [], 'boş PATH kurgusal girdi üretti');

    const services = repair.parseServices([
      { name: 'NetBT', display: 'NetBIOS', start: 'Disabled', deps: '' },
      { name: 'LanmanServer', display: 'Server', start: 'Auto', deps: 'NetBT, Bowser' },
      { name: 'Sample', display: 'Sample', start: 'Manual', deps: 'LanmanServer' },
      { name: 'Nope', start: 'Auto', deps: 'MissingSvc' },
      { display: 'kimliksiz satır', start: 'Auto' },
    ]);
    assert.equal(services.checked, 4, 'servis sayımı kimliksiz satırı da saydı');
    assert.equal(services.problems.length, 1, `bağımlılık sorunu: ${JSON.stringify(services.problems)}`);
    assert.equal(services.problems[0].service, 'Server');
    assert.equal(services.problems[0].dependency, 'NetBIOS');
    assert.ok(repair.parseServices(null).findings.some((row) => row.tone === 'success'), 'boş servis listesi çöktü');

    const tasks = repair.parseTasks([
      { name: 'Ok', result: 0 },
      { name: 'NeverRun', result: 267009 },
      { name: 'Broken', result: 1 },
      { name: 'Ghost', result: 0, target: 'C:\\yok.exe', targetSeen: false },
      { name: 'Alive', result: 0, target: 'C:\\var.exe', targetSeen: true },
      { result: 5 },
    ]);
    assert.deepEqual(tasks.failed.map((row) => row.name), ['Broken'], 'hiç çalışmamış görev başarısız sayıldı');
    assert.deepEqual(tasks.missing.map((row) => row.name), ['Ghost'], 'hedefi silinmiş görev bulunamadı');
    assert.equal(tasks.findings.length, 3 + 1 + 1, 'görev bulguları satır içermedi');
    assert.deepEqual(repair.parseTasks('çöp').failed, [], 'çöp girdi görev listesi üretti');

    /* `31.0.15` must beat `31.0.2`; a text sort puts it first and would delete the newer package. */
    const drivers = repair.parseDrivers([
      { published: 'oem1.inf', class: 'Display', provider: 'Nvidia', version: '31.0.1' },
      { published: 'oem2.inf', class: 'Display', provider: 'Nvidia', version: '31.0.2' },
      { published: 'oem3.inf', class: 'Display', provider: 'Nvidia', version: '31.0.15' },
      { published: 'oem4.inf', class: 'Net', provider: 'Intel', version: '1.2' },
      { published: 'depot.inf', class: 'Sound', provider: 'Realtek', version: '9.9' },
    ]);
    assert.equal(drivers.duplicates.length, 2, `eski paket sayımı: ${JSON.stringify(drivers.duplicates)}`);
    assert.deepEqual(drivers.duplicates.map((row) => row.published), ['oem1.inf', 'oem2.inf'], 'yenisi yerine eskisi korundu');
    assert.ok(!drivers.duplicates.some((row) => row.published === 'oem4.inf'), 'tek paket bir yedek sayıldı');
    assert.deepEqual(repair.parseDrivers(null).duplicates, [], 'çöp girdi sürücü üretti');
  });

  /* Refusals, a genuinely read-only run and the persisted log, through the real engine. Under
     `--selftest` the harness guard is on, so nothing that touches the machine is reachable here. */
  await check('repair run: refusals, report shape and the persisted log', async () => {
    const previousLog = store.get().repairLog ?? [];
    const previousLang = store.get().settings.lang;
    try {
      const catalogue = await repair.list();
      assert.equal(catalogue.harness, true, 'deneme modu kataloğa işlenmedi');
      assert.equal(catalogue.repairs.length, catalogue.total);
      for (const row of catalogue.repairs) {
        assert.ok(row.title && row.desc && row.undo && row.groupLabel, `${row.id} çevirisi kataloğa düşmedi`);
        assert.equal(row.blocked, row.admin && !catalogue.elevated ? 'admin' : '', `${row.id} yetki durumu yanlış`);
      }

      const unknown = await repair.run({ id: 'olecek-bir-id-yok', confirm: true, ack: true });
      assert.equal(unknown.reason, 'unknown', 'katalogda olmayan id çalıştı');
      assert.equal(unknown.report.status, 'refused');
      assert.ok(!unknown.ok && unknown.error, 'ret yanıtı gerekçesiz döndü');

      const unconfirmed = await repair.run({ id: 'hosts-check' });
      assert.equal(unconfirmed.reason, 'confirm', 'onaysız çalıştırma geçti');

      const mutating = repair.CATALOG.repairs.find((row) => !row.probe);
      const held = await repair.run({ id: mutating.id, confirm: true, ack: true });
      assert.ok(['harness', 'admin'].includes(held.reason), `sisteme dokunan satır engellenmedi: ${held.reason}`);
      assert.equal(held.report.status, 'refused');
      assert.ok(held.report.lines.length >= 1, 'ret gerekçesi raporda yok');

      const read = await repair.run({ id: 'hosts-check', confirm: true, ack: true });
      assert.equal(read.report.id, 'hosts-check');
      assert.ok(['done', 'partial', 'failed'].includes(read.report.status), `salt okunur onarım: ${read.report.status}`);
      assert.equal(read.ok, read.report.status === 'done', 'başarı bayrağı durumla uyuşmuyor');
      assert.equal(read.report.reboot, false, 'hosts denetimi yeniden başlatma istemez');
      assert.equal(typeof read.report.at, 'number', 'rapor damgası yok');
      assert.ok(read.report.durationMs >= 0, 'süre ölçülmemiş');
      assert.ok(Array.isArray(read.report.lines) && read.report.lines.length >= 1, 'rapor satırı yok');
      if (read.report.status === 'done') {
        assert.ok(read.report.findings.length >= 4, 'denetim bulgusu rapora düşmedi');
        assert.equal(typeof read.report.counts?.entries, 'number', 'sayaçlar raporlanmadı');
        assert.equal(
          read.catalogue.repairs.find((row) => row.id === 'hosts-check').last?.status,
          'done',
          'katalog son çalışmayı taşımıyor',
        );
      }

      /* A report is shown, not archived: the engine clips what the tool printed before it lands. */
      const fat = repair.summarise('hosts-check', {
        status: 'done',
        code: 0,
        lines: new Array(60).fill('çıktı satırı'),
        findings: new Array(99).fill({ label: 'a', value: 1 }),
      }, Date.now() - 3);
      assert.equal(fat.lines.length, 14, 'komut çıktısı kırpılmıyor');
      assert.equal(fat.findings.length, 24, 'bulgu listesi kırpılmıyor');

      assert.equal(typeof (await repair.runSafe({})).error, 'string', 'toplu çalışma onaysız geçti');
      const bulk = await repair.runSafe({ confirm: true });
      assert.equal(bulk.ok, true);
      assert.ok(bulk.total >= 1, 'deneme modunda koşabilecek tek bir güvenli adım yok');
      assert.equal(bulk.reports.length, bulk.total, 'güvenli adımların raporu eksik');
      assert.ok(bulk.done >= 1, `güvenli adımların hiçbiri bitmedi: ${JSON.stringify(bulk.reports.map((entry) => [entry.id, entry.status]))}`);
      for (const entry of bulk.reports) {
        const row = repair.CATALOG.repairs.find((candidate) => candidate.id === entry.id);
        assert.equal(row.risk, 'low', `toplu çalışma riskli satıra dokundu: ${entry.id}`);
        assert.equal(row.admin, false, `toplu çalışma yetki isteyen satıra dokundu: ${entry.id}`);
      }

      const history = await repair.history();
      assert.ok(history.log.length >= 1, 'çalışan onarım günlüğe düşmedi');
      assert.ok(history.log.length <= 40, 'geçmiş sınırı aşıldı');
      assert.ok(history.log.some((entry) => entry.id === 'olecek-bir-id-yok'), 'red günlüğe yazılmadı');
      assert.ok(history.log.every((entry, index) => index === 0 || history.log[index - 1].at >= entry.at), 'geçmiş sırası bozuk');
      for (const entry of history.log) {
        assert.ok(entry.lines.length <= 14 && entry.findings.length <= 24, 'ham çıktı diske yazılıyor');
        assert.ok(JSON.stringify(entry).length < 8000, `geçmiş satırı şişti: ${entry.id}`);
      }
      assert.equal(JSON.parse(fs.readFileSync(store.file, 'utf8')).repairLog.length, history.log.length, 'onarım geçmişi kalıcı değil');

      /* The catalogue copy follows the stored language, which is why it lives inline in two fields. */
      const sample = repair.CATALOG.repairs[0];
      store.setSettings({ lang: 'en' });
      assert.equal((await repair.list()).repairs.find((row) => row.id === sample.id).title, sample.en, 'katalog dili izlemiyor');
      store.setSettings({ lang: 'tr' });
      assert.equal((await repair.list()).repairs.find((row) => row.id === sample.id).title, sample.tr, 'katalog Türkçeye dönmedi');

      const cleared = await repair.clearHistory();
      assert.deepEqual(cleared.log, [], 'silinen geçmiş yanıtta duruyor');
      assert.equal(store.get().repairLog.length, 0, 'geçmiş silinmedi');
      assert.ok((await repair.list()).repairs.every((row) => row.last === null), 'silinen geçti katalogda görünüyor');
    } finally {
      store.setSettings({ lang: previousLang });
      store.update((data) => {
        data.repairLog = previousLog;
      });
    }
  });

  /*
    1.2.0: the restore point offered for the four high-risk repairs. The helpers are pure, the
    harness refuses before anything could touch System Restore, and the report row carries the
    checkpoint outcome next to the risk it belongs to.
  */
  await check('repair checkpoint: ascii description, guarded run and report fields', async () => {
    const previousLog = store.get().repairLog ?? [];
    try {
      assert.equal(repair.checkpointDescription(''), 'Novus repair checkpoint', 'boş başlık varsayılan açıklamayı bozdu');
      const desc = repair.checkpointDescription("Sistem Onarımı: 'ağ' sıfırlama");
      assert.ok(desc.startsWith('Novus repair checkpoint - '), `açıklama öneki yok: ${desc}`);
      assert.match(desc, /^[\x20-\x7E]+$/, `açıklama ASCII değil: ${desc}`);
      assert.ok(/Sistem Onarimi/.test(desc) && /sifirlama/.test(desc), `Türkçe harfler sadeleşmedi: ${desc}`);
      assert.ok(repair.checkpointDescription('x'.repeat(300)).length <= 106, 'açıklama sınırlanmadı');

      const script = repair.checkpointScript("Ali'nin noktası");
      assert.ok(script.includes('Checkpoint-Computer'), 'betik Checkpoint-Computer çağırmıyor');
      assert.ok(script.includes("'MODIFY_SETTINGS'"), 'betik geri yükleme türünü taşımıyor');
      assert.ok(script.includes("'Ali''nin noktası'"), `tek tırnak kaçırılmadı: ${script}`);

      const point = await repair.checkpoint({ title: 'Deneme' });
      assert.equal(point.ok, false, 'deneme modunda geri yükleme noktası oluşturuldu');
      assert.equal(point.reason, 'harness', `deneme modu gerekçesi yanlış: ${point.reason}`);

      const high = repair.CATALOG.repairs.find((row) => row.risk === 'high');
      assert.ok(high, 'riskli onarım satırı kalmadı');
      assert.ok(repair.CATALOG.repairs.filter((row) => row.risk === 'high').length >= 4, 'riskli satır sayısı azaldı');

      const refused = await repair.run({ id: high.id, confirm: true, ack: true, checkpoint: true });
      assert.equal(refused.reason, 'harness', `riskli satır deneme modunda geçti: ${refused.reason}`);
      assert.equal(refused.report.checkpoint, null, 'reddedilen satır geri yükleme noktası yazdı');
      assert.equal(refused.report.risk, 'high', 'ret satırı risk seviyesini taşımıyor');

      const done = repair.summarise(high.id, { status: 'done', code: 0, checkpoint: { ok: true, reason: null, at: 1, description: 'Novus repair checkpoint - x', error: '' } }, Date.now() - 5);
      assert.equal(done.risk, 'high', 'rapor risk seviyesini taşımıyor');
      assert.equal(done.checkpoint?.ok, true, 'rapor geri yükleme noktasını taşımıyor');
      const plain = repair.summarise('hosts-check', { status: 'done', code: 0 }, Date.now());
      assert.equal(plain.checkpoint, null, 'noktasız rapor checkpoint alanı uydurdu');
      assert.equal(plain.risk, 'low', 'salt okunur satır riski yanlış');
    } finally {
      store.update((data) => {
        data.repairLog = previousLog;
      });
    }
  });

  /*
    ---------------------------------------------------------------- 1.1.0 (madde 8): Güvenlik Taraması
    The scan is the one place where the app reads a file name somebody else chose. Every judgement is
    therefore a pure function over the compiled signature pack, and the pack is checked first: a
    silently emptied table would turn the whole scan into a reassuring "clean" report.
  */
  await check('security pack: the compiled signatures are complete and bilingual', () => {
    const sig = security.SIG;
    assert.ok(/^\d{4}\.\d{2}-\d+$/.test(String(sig.version)), `imza seti sürümü biçimsiz: ${sig.version}`);
    assert.ok(Array.isArray(sig._note) && sig._note.length >= 4, 'imza setinin kaynağı açıklanmamış');
    assert.ok(sig.extensions.risky.length >= 20, 'şüpheli uzantı listesi kısalmış');
    for (const ext of ['exe', 'dll', 'sys', 'scr']) {
      assert.ok(sig.extensions.risky.includes(ext), `madde 8in istediği uzantı yok: ${ext}`);
    }
    assert.ok(sig.masquerades.length >= 12, 'sistem ikilisi takibi azalmış');
    assert.ok(sig.typos.length >= 10, 'bozuk yazım listesi azalmış');
    assert.ok(sig.knownNames.length >= 25, 'bilinen zararlı/risk aracı adı azalmış');
    assert.ok(sig.ransomNotes.length >= 15, 'fidye notu adları azalmış');
    assert.ok(sig.registry.length >= 12, 'kalıcılık anahtarı azalmış');
    assert.ok(sig.posture.length >= 12, 'duruş denetimi azalmış');
    assert.ok(sig.processes.windows.length >= 80, 'stok Windows süreç listesi kısalmış');
    assert.ok(sig.processes.apps.length >= 80, 'bilinen uygulama listesi kısalmış');
    assert.ok(sig.processes.security.length >= 20, 'güvenlik ürünü süreçleri kısalmış');
    /* Nothing unverifiable ships: the hash list is the paste-in extension point, not a data source. */
    assert.equal(sig.knownBadHashes.length, 0, 'doğrulanamayan hash derlenmiş');
    const dups = (label, list) => assert.equal(new Set(list.map((row) => String(row).toLowerCase())).size, list.length, `tekrarlanan ${label}`);
    dups('yazım hatası', sig.typos);
    dups('fidye notu', sig.ransomNotes);
    dups('imza adı', sig.knownNames.map((row) => row.name));
    dups('duruş kimliği', sig.posture.map((row) => row.id));
    dups('kalıcılık kimliği', sig.registry.map((row) => row.id));
    dups('katman kimliği', [...sig.patterns.map((row) => row.id), ...sig.taskHints.map((row) => row.id)]);
    for (const row of sig.masquerades) {
      assert.ok(row.name.endsWith('.exe'), `taklit satırı uzantısız: ${row.name}`);
      assert.ok(Array.isArray(row.expect) && row.expect.length >= 1, `${row.name} beklenen yolu yok`);
      assert.ok(['low', 'medium', 'high'].includes(row.severity), `${row.name} ağırlığı geçersiz`);
      for (const code of ['tr', 'en']) assert.ok(String(row.why?.[code] ?? '').length > 12, `${row.name} gerekçesi eksik (${code})`);
    }
    for (const row of sig.knownNames) {
      assert.ok(row.family, `${row.name} ailesi yok`);
      for (const code of ['tr', 'en']) assert.ok(String(row.why?.[code] ?? '').length > 8, `${row.name} gerekçesi eksik (${code})`);
    }
    for (const row of sig.posture) {
      for (const code of ['tr', 'en']) {
        assert.ok(String(row.title?.[code] ?? '').length > 4, `${row.id} başlığı eksik (${code})`);
        assert.ok(String(row.why?.[code] ?? '').length > 12, `${row.id} açıklaması eksik (${code})`);
      }
    }
    for (const row of sig.patterns) assert.doesNotThrow(() => new RegExp(row.regex, 'i'), `kalıp derlenmiyor: ${row.id}`);
    for (const row of sig.taskHints) {
      const known = new Set(sig.patterns.map((pattern) => pattern.id));
      assert.ok(row.regex || known.has(row.hint), `${row.id} kalıbı tanınmıyor`);
    }
    for (const row of sig.registry) assert.ok(/^HK(CU|LM)\\/i.test(row.key), `kayıt yolu biçimsiz: ${row.key}`);
    assert.equal(security.LAYER_IDS.length, 6, 'katman sayısı altı değil');
    assert.deepEqual(Object.keys(security.LAYER_RUNNERS).sort(), [...security.LAYER_IDS].sort(), 'katman çalıştırıcısı eksik');
    assert.ok(security.BUDGET.files > 0 && security.BUDGET.storedFindings > 0, 'tarama bütçesi tanımsız');
  });

  /* Every mapper runs on canned input: what a Windows answer nobody expected must not do is throw. */
  await check('security mappers: names, commands, hosts, processes and verdicts on canned input', () => {
    const win = process.env.SystemRoot || 'C:\\Windows';
    const temp = process.env.TEMP || path.join(win, 'Temp');
    assert.equal(security.expand('%SystemRoot%\\System32'), path.join(win, 'System32'), 'değişgen açılmadı');
    assert.equal(security.expand('%TOOPLEM%\\x'), '%TOOPLEM%\\x', 'bilinmeyen değişgen bozuldu');
    assert.equal(security.pathTrust(path.join(win, 'System32', 'svchost.exe')), 'windows', 'System32 windows sayılmadı');
    assert.equal(security.pathTrust(path.join(temp, 'x.exe')), 'low', 'Temp düşük güvenilen sayılmadı');
    assert.equal(security.pathTrust(path.join(win, 'Temp', 'x.exe')), 'low', 'System32\\Temp sistem klasörü sayıldı');
    assert.equal(security.pathTrust(path.join(process.env.LOCALAPPDATA || '', 'Programs', 'app.exe')), 'exempt', 'meşru kurulum muaflığı işlemedi');
    assert.equal(security.pathTrust(''), 'unknown', 'boş yol bir yere bağlandı');
    assert.ok(security.entropy('aaaaaaaaaa') < security.entropy('kq3z1x9f'), 'entropi sıralaması bozuk');
    assert.equal(security.looksRandom('notepad.exe'), false, 'bildik ad rastgele sayıldı');
    assert.equal(security.looksRandom('kq3z1x9f.exe'), true, 'rastgele ad kaçtı');

    const typo = security.matchName('scvhost.exe', win);
    assert.equal(typo.hit, true, 'bozuk yazım adı bulunamadı');
    assert.equal(typo.severity, 'high', 'yazım hatasının ağırlığı yüksek değil');
    const spoof = security.matchName('svchost.exe', temp);
    assert.equal(spoof.hit, true, 'Temp içindeki svchost taklit sayılmadı');
    assert.equal(spoof.severity, 'high', `düşük güvenilen taklidin ağırlığı: ${spoof.severity}`);
    const legit = security.matchName('svchost.exe', path.join(win, 'System32'));
    assert.equal(legit.hit, false, 'meşru svchost bulgu oldu');
    assert.equal(legit.expected, true, 'beklenen yol ayrımı kaybolmuş');
    assert.equal(security.matchName('fatura.pdf.exe', temp).sig, 'pattern:double-ext', 'çift uzantı kaçtı');
    assert.equal(security.matchName('how_to_decrypt.txt', process.env.USERPROFILE || win).sig, 'ransom-note', 'fidye notu kaçtı');
    assert.equal(security.matchName('mimikatz.exe', temp).family, 'Hacktool/Mimikatz', 'bilinen araç ailesi yanlış');
    assert.equal(security.matchName('cleanmgr.exe', path.join(win, 'System32')).hit, false, 'meşru sistem aracı imzaya yakalandı');

    const quoted = security.parseCommandline('"C:\\Program Files\\a b\\x.exe" --run now');
    assert.equal(quoted.exe, 'C:\\Program Files\\a b\\x.exe', 'tırnaklı yol bölündü');
    assert.equal(quoted.args, '--run now', 'parametreler ayrılmadı');
    assert.equal(security.parseCommandline('C:\\x\\y.exe -q').exe, 'C:\\x\\y.exe', 'düz yol bölündü');
    const alone = security.parseCommandline('"C:\\a b\\x.exe"');
    assert.equal(alone.exe, 'C:\\a b\\x.exe', 'tırnaklı tek yol açılamadı');
    assert.equal(alone.args, '', 'tırnaklı tek yol parametre uydurdu');
    assert.deepEqual(security.parseCommandline(''), { exe: '', args: '', raw: '' }, 'boş komut patladı');

    const planted = security.checkCommand('guncelleyici', `"${path.join(temp, 'kq3z1x9f.exe')}"`, { layer: 'startup', source: 'run' });
    assert.ok(planted.some((row) => row.sig === 'random-low-trust'), 'düşük güvenilen rastgele ikili kaçtı');
    assert.ok(planted.some((row) => row.path.endsWith('kq3z1x9f.exe')), 'tırnaklı hedef yolu bozuk bırakıldı');
    /* The same line with a space inside the folder name is what a quoted Run value really looks like. */
    const spaced = security.checkCommand('tray', `"${path.join(temp, 'arac kutusu', 'kq3z1x9f.exe')}" -gizli`, { layer: 'startup' });
    assert.ok(spaced.some((row) => row.sig === 'random-low-trust'), 'tırnaklı düşük güvenilen ikili kaçtı');
    const encoded = security.checkCommand('ps', 'powershell.exe -enc SQBFAFgAVERAQUFE', { layer: 'startup' });
    assert.ok(encoded.some((row) => row.sig === 'pattern:encoded-power'), 'kodlanmış powershell kaçtı');
    const lolbin = security.checkCommand('r', `${path.join(win, 'System32', 'certutil.exe')} -urlcache -f http://a/b.exe`, { layer: 'startup' });
    assert.ok(lolbin.some((row) => row.sig === 'pattern:lolbin'), 'yaşam belirtisi aracı kaçtı');
    const hijack = security.checkCommand('bg', `"${path.join(process.env.APPDATA || win, 'babylon.exe')}" -run`, { layer: 'startup' });
    assert.ok(hijack.some((row) => row.sig === 'pattern:browser-hijack'), 'tarayıcı kaçırıcı kaçtı');
    assert.equal(security.checkCommand('ok', path.join(win, 'System32', 'cleanmgr.exe'), { layer: 'startup' }).length, 0, 'meşru satır bulgu üretti');

    const hosts = security.diffHosts([
      '# Copyright (c) 1993-2009 Microsoft Corp.',
      '127.0.0.1       localhost',
      '0.0.0.0       www.baidu.com',
      '203.0.113.9   www.paypal.com',
    ].join('\r\n'), { file: 'hosts', size: 132 });
    assert.equal(hosts.entries, 3, 'hosts satır sayısı yanlış');
    assert.equal(hosts.lines, 4, 'hosts ham satır sayısı yanlış');
    assert.equal(hosts.blocked, 2, 'engelleme sayacı yanlış');
    assert.deepEqual(hosts.hijacks, ['www.paypal.com → 203.0.113.9'], 'hassas ad yönlendirmesi kaçtı');
    assert.ok(hosts.findings.some((row) => row.sig === 'hosts-sensitive-redirect' && row.severity === 'high'), 'hosts kaydırma bulgusu üretilmedi');
    const cleanHosts = security.diffHosts('# Copyright (c) 1993-2009 Microsoft Corp.\r\n127.0.0.1 localhost\r\n');
    assert.equal(cleanHosts.findings.length, 0, 'normal hosts bulgu üretti');
    assert.equal(security.diffHosts('').findings.length, 0, 'boş hosts bulgu üretti');

    const net = security.parseNetstat([
      '  Proto  Local Address          Foreign Address        State           PID',
      '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1024',
      '  TCP    127.0.0.1:54321        0.0.0.0:0              LISTENING       4321',
      '  TCP    10.0.0.5:443           93.184.216.34:80       ESTABLISHED     99',
      '  UDP    0.0.0.0:5353           *:*                                    777',
      '  bogus line',
    ].join('\n'));
    assert.ok(net.listening.has(1024) && net.listening.has(4321), 'dinleyen port kaçtı');
    assert.equal(net.listening.has(99), false, 'kurulmuş bağlantı dinleme sayıldı');
    assert.ok(net.listening.has(777), 'udp dinlemesi sayılmadı');

    const fakeHost = security.classifyProcess({ name: 'svchost', pid: 4321, path: path.join(temp, 'svchost.exe') }, { listening: net.listening });
    assert.ok(fakeHost.findings.some((row) => row.sig === 'masquerade:svchost.exe'), 'taklit süreç bulunmadı');
    assert.ok(fakeHost.known && /low-trust/.test(fakeHost.bucket), 'sistem sürecinin sınıfı yanlış');
    const ghost = security.classifyProcess({ name: 'zoomer', pid: 4321, path: path.join(temp, 'zoomer.exe'), missing: true }, { listening: net.listening });
    assert.ok(ghost.findings.some((row) => row.sig === 'ghost-process'), 'hayalet süreç bulunmadı');
    assert.ok(ghost.findings.some((row) => row.sig === 'unmatched-listener'), 'dinleyen yabancı süreç kaçtı');
    assert.equal(ghost.bucket, 'unmatched', 'eşi benzeri olmayan süreç sınıflandırılmadı');
    const browser = security.classifyProcess({ name: 'chrome', pid: 9, path: path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe') }, { listening: net.listening });
    assert.equal(browser.known, true, 'bilinen tarayıcı yabancı sayıldı');
    assert.equal(browser.bucket, 'app', `bilinen süreç sınıfı: ${browser.bucket}`);
    assert.equal(browser.findings.length, 0, 'bilinen ve yerinde bir süreç bulgu üretti');
    assert.equal(security.classifyProcess({}, {}).bucket, 'unknown', 'kimliksiz satır patladı');

    /* ConvertTo-Json escapes the backslashes, so the fixture has to carry a real JSON string. */
    assert.deepEqual(
      security.parseSignatureList('[{"path":"C:\\\\a.exe","status":"Valid","signer":"CN=Microsoft Windows, OU=X"},{"path":"C:\\\\b.exe","status":"NotSigned","signer":""}]'),
      {
        'c:\\a.exe': { status: 'Valid', signer: 'Microsoft' },
        'c:\\b.exe': { status: 'NotSigned', signer: '' },
      },
      'imza çıktısı yanlış çözüldü',
    );
    assert.deepEqual(security.parseSignatureList('[{"status":"Valid"}]'), {}, 'yolsuz satır kimlik kazandı');
    assert.deepEqual(security.parseSignatureList('bu json değil'), {}, 'bozuk imza çıktısı patladı');
    const hashes = security.parseHashInput(`bir açıklama satırı\n${'a'.repeat(64)} Trojan.Gen\n${'b'.repeat(32)}, Sahte\n`);
    assert.equal(hashes.length, 2, 'hash listesi yanlış çözüldü');
    assert.equal(hashes[0].hash, 'a'.repeat(64), 'hash küçültülmedi');
    assert.equal(hashes[0].severity, 'high', 'içe aktarılan imzanın ağırlığı high değil');
    assert.ok(hashes[1].family.includes('Sahte'), 'açıklama alanı düştü');
    assert.equal(security.parseHashInput('zz-64-karakter-degil').length, 0, 'çöp giriş geçti');

    const scored = security.verdictFor([{ severity: 'high' }, { severity: 'medium' }, { severity: 'medium' }, { severity: 'medium' }, { severity: 'low' }]);
    assert.equal(scored.verdict, 'severe', 'ağır bulgu kararı etkilemedi');
    assert.equal(scored.total, 5);
    assert.equal(scored.score, 100 - 26 - 3 * 9 - 3, 'ağırlık toplamı sapmış');
    assert.equal(security.verdictFor([]).verdict, 'clean', 'boş liste temiz değil');
    assert.equal(security.verdictFor([{ severity: 'medium' }]).verdict, 'caution', 'tek orta bulgu dikkat istemiyor');
    assert.equal(security.verdictFor([{ severity: 'low' }, { severity: 'low' }, { severity: 'low' }, { severity: 'low' }, { severity: 'low' }, { severity: 'low' }]).verdict, 'caution', 'birikmiş düşük bulgu görünmüyor');
    assert.equal(security.verdictFor([{ severity: 'info' }, { severity: 'info' }]).score, 100, 'bilgi satırı puanı düşürüyor');
    assert.equal(security.verdictFor(new Array(9).fill({ severity: 'high' })).score, 0, 'puç negatif sınıra iniyor');
    assert.equal(security.verdictFor([{ severity: 'garip' }]).low, 1, 'tanınmayan şiddet sayılmadı');

    const key = security.signatureOf({ layer: 'files', sig: 'x', path: 'C:\\Temp\\a\\' });
    assert.equal(key, 'files|x|c:\\temp\\a', 'bulgu kimliği kararlı değil');
    assert.equal(security.signatureOf({ layer: 'files', sig: 'x', path: 'C:\\Temp\\a' }), key, 'aynı bulgu iki kimlik taşıyor');
    const fat = security.shrink({
      id: 'scan-1', at: Date.now(), durationMs: 10, deep: true, partial: true, verdict: 'risk', score: 40,
      high: 1, medium: 6, low: 3, info: 2, total: 12,
      layers: new Array(9).fill({ id: 'files', status: 'done', ms: 1, count: 3, error: 'x'.repeat(400) }),
      findings: new Array(200).fill({ layer: 'files', severity: 'high', key: 'files|x|c:\\temp\\a', sig: 's', title: 't', detail: 'd'.repeat(900), path: 'p'.repeat(600), evidence: ['e'.repeat(900)], hint: 'h'.repeat(900) }),
      ignored: 4,
    });
    assert.equal(fat.findings.length, security.BUDGET.storedFindings, 'diske yazılan bulgu kırpılmıyor');
    assert.equal(fat.layers.length, 9);
    assert.ok(fat.findings[0].detail.length <= 180 && fat.findings[0].path.length <= 240, 'bulgu alanları kısalıyor değil');
    assert.deepEqual(fat.counts, { high: 1, medium: 6, low: 3, info: 2, total: 12 }, 'karar sayaçları düşmedi');
    assert.equal(fat.deep, true);
    assert.ok(JSON.stringify(fat).length < 40000, 'geçmiş satırı şişiyor');
    /* A trimmed history has to keep the worst rows, not the first rows it was handed. */
    const crowded = security.shrink({
      id: 'scan-2', at: 1,
      findings: [{ severity: 'info', sig: 'i' }, { severity: 'low', sig: 'l' }, { severity: 'high', sig: 'h' }, ...new Array(30).fill({ severity: 'medium', sig: 'm' })],
    });
    assert.equal(crowded.findings.length, security.BUDGET.storedFindings, 'geçmiş bulgu sınırı işlemedi');
    assert.deepEqual(crowded.findings.slice(0, 4).map((row) => row.severity), ['high', 'medium', 'medium', 'medium'], 'geçmiş en kötü satırları tutmuyor');
    assert.ok(!crowded.findings.some((row) => row.severity === 'info'), 'bilgi satırı ağır bulguyu sıkıştırdı');

    const snap = {
      mp: { rtp: false, behavior: true, updated: new Date(Date.now() - 40 * 86400000).toISOString(), set: '1.435.0' },
      av: [{ name: 'Üçüncü parti', state: 0x11 }],
      fw: [{ name: 'Domain', on: true }, { name: 'Public', on: false }],
      smb: true, guest: 'True',
      reg: { EnableLUA: 0, ConsentPromptBehaviorAdmin: 0, UseLogonCredential: 1, RunAsPPL: 0, fDenyTSConnections: 0, HideFileExt: 1, AUOptions: 1 },
    };
    assert.equal(security.postureState('defender-rtp', snap).bad, true, 'kapalı gerçek zamanlı koruma kaçtı');
    assert.equal(security.postureState('defender-behavior', snap).bad, false, 'açık davranış izleme bulgu oldu');
    assert.equal(security.postureState('defender-definitions', snap).bad, true, 'kırk günlük imza sayılmadı');
    assert.equal(security.postureState('defender-definitions', { ...snap, mp: { ...snap.mp, updated: new Date().toISOString() } }).bad, false, 'taze imza bulgu oldu');
    assert.equal(security.postureState('defender-definitions', { mp: null, reg: {} }).bad, null, 'yanıt vermeyen denetim sayı olamadı');
    assert.equal(security.postureState('av-registered', snap).bad, false, 'kayıtlı antivirus görünmedi');
    assert.equal(security.postureState('firewall-profiles', snap).bad, true, 'kapalı profil kaçtı');
    assert.equal(security.postureState('uac-enabled', snap).bad, true, 'kapalı UAC kaçtı');
    assert.equal(security.postureState('wdigest', snap).bad, true, 'açık wdigest kaçtı');
    assert.equal(security.postureState('lsa-ppl', snap).bad, true, 'kapalı PPL kaçtı');
    assert.equal(security.postureState('hide-file-ext', snap).bad, true, 'gizli uzantılar kaçtı');
    assert.equal(security.postureState('rdp', snap).bad, true, 'açık uç masaüstü kaçtı');
    assert.equal(security.postureState('guest', snap).bad, true, 'açık misafir hesabı kaçtı');
    assert.equal(security.postureState('smb1', snap).bad, true, 'SMBv1 kaçtı');
    assert.equal(security.postureState('olmayan-denetim', snap).bad, null, 'tanınmayan denetim bulgu sayıldı');
    const healthy = security.postureState('defender-rtp', { mp: { rtp: true }, av: [], fw: [], reg: {} });
    assert.equal(healthy.bad, false, 'açık koruma bulgu oldu');
    assert.ok(/RealTimeProtection=true/.test(healthy.detail), 'kanıt satırı rapora düşmedi');
  });

  /*
    The real pass, end to end, in trial mode. Two things are pinned here that the UI cannot check on its
    own: the scan must not write anything except its own two store keys, and a second request has to
    join the running one instead of walking the disk twice.
  */
  await check('security scan: six read-only layers, a stored report and the hide list', async () => {
    const previousLog = store.get().securityLog ?? [];
    const previousRules = store.get().securityRules ?? null;
    const previousLang = store.get().settings.lang;
    /* "Read-only" has to mean something checkable: the engine may only touch its own two store keys and
       exactly one PowerShell scratch file. Everything else would be a change, not a report. */
    const withoutLog = () => JSON.stringify(Object.fromEntries(Object.entries(store.get()).filter(([key]) => !['securityLog', 'securityRules'].includes(key))));
    const before = withoutLog();
    try {
      store.update((data) => {
        data.securityLog = [];
        data.securityRules = { hashes: [], ignored: [] };
      });
      /* The scan is a reader: nothing it exports may be named like a change. */
      for (const name of Object.keys(security)) {
        assert.ok(!/^(kill|delete|remove|quarantine|apply|write|fix|patch|disable)/.test(name), `tarama yazan bir işlev dışa aktarıyor: ${name}`);
      }
      const layers = security.layerList();
      assert.equal(layers.length, 6, 'katman listesi altı değil');
      for (const row of layers) assert.ok(row.id && row.label && row.desc, `katman çevirisi eksik: ${row.id}`);

      const steps = [];
      const res = await security.scan({ onProgress: (step) => steps.push(step) });
      assert.equal(res.ok, true, `tarama bitmedi: ${JSON.stringify(res.report?.layers ?? res)}`);
      assert.equal(res.report.layers.length, layers.length, 'katman raporu eksik');
      assert.ok(steps.length >= layers.length * 2, 'ilerleme olayları akmadı');
      assert.ok(steps.every((row) => row.step >= 1 && row.total === layers.length && row.label), 'ilerleme biçimi bozuk');
      assert.deepEqual([...new Set(steps.map((row) => row.layer))].sort(), [...layers.map((row) => row.id)].sort(), 'katman sırası raporlanmadı');
      assert.ok(['clean', 'caution', 'risk', 'severe'].includes(res.report.verdict), `karar: ${res.report.verdict}`);
      assert.ok(res.report.score >= 0 && res.report.score <= 100, `puç aralık dışında: ${res.report.score}`);
      assert.equal(res.report.total, res.report.findings.length, 'sayaç bulgu listesiyle uyuşmuyor');
      assert.ok(res.report.signature.names >= 25 && res.report.signature.offline === true, 'imza künyesi raporda yok');
      const broken = res.report.layers.filter((row) => row.status === 'failed');
      assert.equal(broken.length, 0, `katman patladı: ${JSON.stringify(broken.map((row) => [row.id, row.error]))}`);
      for (const row of res.report.findings) {
        assert.ok(['high', 'medium', 'low', 'info'].includes(row.severity), `şiddet: ${row.severity}`);
        assert.ok(row.layer && row.sig && row.title, 'bulgu alanı eksik');
        assert.ok(String(row.hint).length > 8, 'bulgu tavsiyesiz çizildi');
        assert.ok(row.key.startsWith(`${row.layer}|`), 'bulgu kimliği katmanı taşımıyor');
        assert.ok(row.detail.length <= 300 && row.path.length <= 260, 'bulgu alanı kırpılmamış');
      }
      /* Only the log is written; the rest of the saved state comes back byte for byte. */
      assert.equal(withoutLog(), before, 'güvenlik taraması bir ayarı değiştirdi');
      const source = fs.readFileSync(path.join(__dirname, 'security.js'), 'utf8');
      assert.ok(!/\bfsp?\.(appendFile|copyFile|mkdir|rename|rmdir|createWriteStream)\b/.test(source), 'tarama dosyaya yazan bir çağrı taşıyor');
      assert.deepEqual(source.match(/\bfsp?\.(writeFile|writeFileSync|unlink|unlinkSync|rm)\b/g) ?? [], ['fsp.writeFile', 'fsp.rm'], 'taramanın yazdığı yerler değişmiş');
      const stored = store.get().securityLog;
      assert.equal(stored.length, 1, 'rapor günlüğe düşmedi');
      assert.ok(stored[0].findings.length <= security.BUDGET.storedFindings, 'günlük bulgu listesi kırpılmamış');
      assert.ok(JSON.stringify(stored[0]).length < 40000, 'geçmiş satırı diske şişiyor');
      assert.equal(JSON.parse(fs.readFileSync(store.file, 'utf8')).securityLog.length, 1, 'tarama geçmişi kalıcı değil');

      /* Two requests, one walk. `posture` waits on PowerShell, so the second call always arrives first. */
      const [first, second] = await Promise.all([security.scan({ ids: ['posture'] }), security.scan({ ids: ['posture'] })]);
      assert.equal(first.report.layers.length, 1, 'tek katman seçeneği işlemedi');
      assert.equal(second.joined, true, 'eşzamanlı istek ikinci bir yürüyüş başlattı');
      assert.equal(second.report.id, first.report.id, 'birleşen istek başka rapor taşıyor');

      /* The hide list is what keeps a known-clean machine readable: ignore one, then re-run its layer. */
      const cheap = await security.scan({ ids: ['hosts'] });
      const sample = cheap.report.findings[0];
      if (sample) {
        assert.equal((await security.ignore(sample.key)).status.rules.ignored, 1, 'gizleme sayılmadı');
        const hidden = await security.scan({ ids: ['hosts'] });
        assert.ok(hidden.report.findings.every((row) => row.key !== sample.key), 'gizlenen bulgu yine listelendi');
        assert.ok(hidden.report.ignored >= 1, 'gizleme sayacı işlemedi');
      } else {
        assert.equal((await security.ignore('hosts|deneme|')).status.rules.ignored, 1, 'gizleme listesi sayılmadı');
      }
      assert.equal((await security.ignore('')).error ? true : false, true, 'kimliksiz gizleme geçti');
      await security.clearIgnored();
      assert.equal(store.get().securityRules.ignored.length, 0, 'gizleme listesi temizlenmedi');

      const added = await security.importHashes(`${'c'.repeat(64)} Deneme.Tr`);
      assert.equal(added.added, 1, 'hash içe aktarılmadı');
      assert.equal(added.status.rules.hashes, 1, 'hash künyeye düşmedi');
      assert.equal((await security.importHashes('bu bir hash değil')).error ? true : false, true, 'çöp giriş geçti');
      await security.clearHashes();
      assert.equal(store.get().securityRules.hashes.length, 0, 'hash listesi silinmedi');

      const history = await security.history();
      assert.ok(history.log.length >= 3, 'her tarama günlüğe düşmedi');
      assert.ok(history.log.every((row, index) => index === 0 || history.log[index - 1].at >= row.at), 'geçmiş sırası bozuk');
      assert.equal((await security.status()).running, false, 'biten tarama meşgul görünüyor');

      /* Layer copy follows the stored language, exactly like the repair catalogue. */
      const seen = {};
      for (const code of ['tr', 'en']) {
        store.setSettings({ lang: code });
        seen[code] = security.layerList().map((row) => row.label).join('|');
      }
      assert.notEqual(seen.tr, seen.en, 'katman adları dili izlemiyor');
      store.setSettings({ lang: previousLang });
      const back = (await security.layerList()).map((row) => row.label).join('|');
      assert.equal(back, seen[previousLang], 'dil geri alınmadı');

      const cleared = await security.clearHistory();
      assert.deepEqual(cleared.log, [], 'silinen geçmiş yanıtta duruyor');
      assert.equal(store.get().securityLog.length, 0, 'geçmiş silinmedi');
    } finally {
      store.setSettings({ lang: previousLang });
      store.update((data) => {
        data.securityLog = previousLog;
        data.securityRules = previousRules ?? { hashes: [], ignored: [] };
      });
    }
  });

  /*
    1.2.0: "since last scan" diff. Pure comparison by finding identity over the layers both scans
    ran; a scan that skipped a layer, or whose layer failed, must not report other findings resolved.
  */
  await check('security diff: new and resolved findings follow the stored scans', async () => {
    const previousLog = store.get().securityLog ?? [];
    const mk = (layer, sig, pathName = '') => {
      const base = { layer, severity: 'low', sig, title: sig, path: pathName };
      return { ...base, key: security.signatureOf(base) };
    };
    const makeReport = (id, at, layers, findings) => ({
      id,
      at,
      layers: layers.map((entry) => (typeof entry === 'string' ? { id: entry, status: 'done' } : entry)),
      findings,
    });
    const a = mk('hosts', 'alpha', 'c:\\windows\\hosts');
    const b = mk('hosts', 'beta', 'c:\\windows\\hosts');
    const c = mk('startup', 'gamma', 'hkcu');

    const alone = security.diffReports(null, makeReport('scan-1', 100, ['hosts'], [a]));
    assert.equal(alone.comparable, false, 'tek tarama diff üretti');
    assert.equal(alone.added, 0, 'öncekisiz tarama yeni bulgu saydı');
    assert.equal(alone.resolved, 0, 'öncekisiz tarama kalkan bulgu saydı');

    const first = makeReport('scan-1', 100, ['hosts'], [a]);
    const second = makeReport('scan-2', 200, ['hosts'], [a, b]);
    const added = security.diffReports(first, second);
    assert.equal(added.comparable, true, 'aynı katmanlı iki tarama karşılaştırılmadı');
    assert.equal(added.added, 1, `yeni bulgu sayılmadı: ${added.added}`);
    assert.equal(added.resolved, 0, 'değişmeyen bulgu kalkmış sayıldı');
    assert.deepEqual(added.newKeys, [b.key], 'yeni bulgu kimliği yanlış');
    assert.equal(added.since, 100, 'önceki tarama zamanı taşınmadı');
    assert.equal(added.latestId, 'scan-2', 'yeni tarama kimliği taşınmadı');
    assert.equal(added.previousId, 'scan-1', 'önceki tarama kimliği taşınmadı');
    assert.deepEqual(added.layers, ['hosts'], 'karşılaştırılan katman listesi yanlış');

    const shrunk = security.diffReports(second, makeReport('scan-3', 300, ['hosts'], [b]));
    assert.equal(shrunk.added, 0, 'daralan tarama yeni bulgu uydurdu');
    assert.equal(shrunk.resolved, 1, 'kalkan bulgu sayılmadı');
    assert.deepEqual(shrunk.resolvedKeys, [a.key], 'kalkan bulgu kimliği yanlış');

    const wider = security.diffReports(first, makeReport('scan-4', 400, ['hosts', 'startup'], [a, b, c]));
    assert.equal(wider.comparable, true, 'ortak katmanlı tarama karşılaştırılmadı');
    assert.equal(wider.added, 1, 'yalnız ortak katmandaki yeni bulgu sayılmalıydı');
    assert.deepEqual(wider.newKeys, [b.key], 'yeni katmanın bulgusu diff\'e sızdı');
    assert.deepEqual(wider.layers, ['hosts'], 'ortak olmayan katman listeye girdi');

    const disjoint = security.diffReports(first, makeReport('scan-5', 500, ['startup'], [c]));
    assert.equal(disjoint.comparable, false, 'ayrık katmanlar karşılaştırıldı');
    assert.equal(disjoint.added + disjoint.resolved, 0, 'ayrık katman diff sayacı üretti');

    const broken = security.diffReports(first, makeReport('scan-6', 600, [{ id: 'hosts', status: 'failed' }], [b]));
    assert.equal(broken.comparable, false, 'patlayan katman karşılaştırıldı');
    assert.equal(broken.resolved, 0, 'patlayan katman bulguları kalkmış saydı');

    /* Through the real store: two cheap scans in a row produce a comparable status diff. */
    try {
      store.update((data) => {
        data.securityLog = [];
      });
      assert.equal(security.status().diff.comparable, false, 'boş günlükte diff karşılaştırılabilir göründü');
      const one = await security.scan({ ids: ['hosts'] });
      assert.equal(security.status().diff.comparable, false, 'tek taramada diff karşılaştırılabilir göründü');
      const two = await security.scan({ ids: ['hosts'] });
      const st = security.status();
      assert.equal(st.diff.comparable, true, 'gerçek iki tarama karşılaştırılmadı');
      assert.equal(st.diff.latestId, two.report.id, 'diff yeni taramayı göstermiyor');
      assert.equal(st.diff.previousId, one.report.id, 'diff önceki taramayı göstermiyor');
      assert.equal(st.diff.since, one.report.at, 'diff zamanı önceki taramanın değil');
      assert.equal(st.diff.added, 0, `değişmeyen makinede yeni bulgu çıktı: ${st.diff.added}`);
      assert.equal(st.diff.resolved, 0, `değişmeyen makinede bulgu kalktı: ${st.diff.resolved}`);
      assert.deepEqual(st.diff.layers, ['hosts'], 'gerçek diff katmanları yanlış');
      assert.ok(two.report.findings.every((entry) => !st.diff.newKeys.includes(entry.key)), 'ilk taramanın bulguları yeni işaretlendi');
    } finally {
      store.update((data) => {
        data.securityLog = previousLog;
      });
    }
  });

  /*
    Madde 7: Performans became an information panel. One call assembles five independent sources, and
    the module that answers it must not own a single mutating function — that is the whole difference
    between the old page and the new one, so it is pinned here rather than left to the UI.
  */
  await check('info panel: one payload, five sources, nothing writable', async () => {
    for (const name of Object.keys(boost)) {
      assert.ok(!/^(clean|kill|apply|set|write|remove|reset|stop|start)/.test(name), `bilgi paneli yazan bir işlev dışa aktarıyor: ${name}`);
    }

    /* `os.loadavg()` is a constant zero on Windows, so the percent has to come from two cpu ticks. */
    const percent = await boost.cpuUsage(120);
    assert.ok(percent === null || (typeof percent === 'number' && percent >= 0 && percent <= 100), `CPU yüzdesi aralık dışında: ${percent}`);

    const stats = await boost.systemStats();
    assert.ok(stats.cpu.cores >= 1, 'çekirdek sayısı okunamadı');
    assert.ok(stats.cpu.percent === null || typeof stats.cpu.percent === 'number', 'CPU yüzdesi alanı yok');
    assert.equal(stats.memory.used, stats.memory.total - stats.memory.free, 'RAM toplamı yanlış');
    assert.ok(stats.memory.percent >= 0 && stats.memory.percent <= 100, 'RAM yüzdesi aralık dışında');
    assert.ok(stats.hostname && stats.arch && stats.release, 'sistem kimliği eksik');
    assert.ok(stats.uptimeSeconds > 0, 'açık kalma süresi okunamadı');

    const network = await boost.networkInfo();
    assert.ok(Array.isArray(network.adapters), 'bağdaştırıcı listesi dizi değil');
    for (const adapter of network.adapters) {
      assert.ok(adapter.name, 'bağdaştırıcı adsız');
      for (const key of ['ipv4', 'gateway', 'dns', 'state']) {
        assert.equal(typeof adapter[key], 'string', `${adapter.name}: ${key} alanı metin değil`);
      }
    }

    const panel = await boost.infoPanel();
    assert.equal(typeof panel.takenAt, 'number', 'panel damgası yok');
    assert.ok(panel.stats?.cpu && panel.stats?.memory, 'panel çekirdek ölçümlerini taşımıyor');
    assert.ok(panel.network, 'panelde ağ bölümü yok');
    for (const key of ['drives', 'disks', 'gpus']) assert.ok(Array.isArray(panel[key]), `${key} dizi değil`);
    for (const drive of panel.drives) {
      assert.ok(/^[A-Z]:$/.test(drive.letter), `sürücü adı beklenmedik: ${drive.letter}`);
      assert.ok(drive.total > 0 && drive.free >= 0 && drive.free <= drive.total, `${drive.letter} boyutları tutarsız`);
      assert.ok(drive.percent >= 0 && drive.percent <= 100, `${drive.letter} dolum yüzdesi aralık dışında`);
    }
    for (const disk of panel.disks) assert.ok(disk.model && typeof disk.size === 'number', 'disk satırı eksik');
    assert.ok(panel.battery === null || typeof panel.battery === 'object', 'batarya alanı çöp');

    /* The moved half: everything that *does* something is reached through its own guarded module, so
       a panel that only reads cannot accidentally gain a verb later on. */
    const ipc = fs.readFileSync(path.join(__dirname, 'ipc.js'), 'utf8');
    assert.ok(ipc.includes("ipcMain.handle('boost:panel'"), 'boost:panel köprüsü yok');
    for (const name of ['repair:list', 'repair:run', 'repair:runSafe', 'repair:history', 'repair:clearHistory', 'repair:stats']) {
      assert.ok(ipc.includes(`ipcMain.handle('${name}'`), `köprü eksik: ${name}`);
    }
    const preload = fs.readFileSync(path.join(__dirname, '..', 'preload', 'index.js'), 'utf8');
    assert.ok(/repair:\s*\{/.test(preload), 'preload onar alanı yok');
  });

  /* 1.2.0: downloads manager. A real transfer through the shared session is the only proof the
     will-download hook is armed: a local server streams the bytes, the item is paused, resumed,
     cancelled, and the finished rows land in the store. Nothing leaves 127.0.0.1. */
  await check('downloads: will-download saves, pauses, resumes, cancels and keeps history', async () => {
    const root = path.join(os.tmpdir(), 'novus-selftest-downloads');
    wipe(root);
    fs.mkdirSync(root, { recursive: true });
    const quickBody = Buffer.from('novus indirme testi');
    const slowBody = Buffer.alloc(768 * 1024);
    for (let i = 0; i < slowBody.length; i += 1) slowBody[i] = i % 251;

    const serve = (req, res, body, type) => {
      const range = /^bytes=(\d+)-/.exec(req.headers.range ?? '');
      const start = range ? Math.min(Number(range[1]) || 0, body.length) : 0;
      const headers = {
        'Content-Type': type,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(body.length - start),
        ETag: '"novus-dl-test"',
        'Last-Modified': new Date(Date.now() - 60000).toUTCString(),
      };
      if (range) headers['Content-Range'] = `bytes ${start}-${body.length - 1}/${body.length}`;
      res.writeHead(range ? 206 : 200, headers);
      let offset = start;
      const tick = () => {
        if (res.destroyed || res.writableEnded) return;
        if (offset >= body.length) { res.end(); return; }
        const take = Math.min(32768, body.length - offset);
        res.write(body.subarray(offset, offset + take));
        offset += take;
        if (offset < body.length) setTimeout(tick, body === slowBody ? 60 : 0);
        else res.end();
      };
      tick();
    };
    const server = http.createServer((req, res) => {
      if (req.url === '/quick.txt') return serve(req, res, quickBody, 'text/plain; charset=utf-8');
      if (req.url === '/slow.bin') return serve(req, res, slowBody, 'application/octet-stream');
      res.writeHead(404);
      res.end('nope');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const waitFor = async (fn, ms = 15000) => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        const value = fn();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      return null;
    };
    const beforeHistory = JSON.parse(JSON.stringify(store.get().downloads ?? []));
    downloads.setBaseDir(root);
    try {
      downloads.clear();
      const rowOf = (id) => downloads.list().items.find((row) => row.id === id) ?? null;
      const byUrl = (suffix) => downloads.list().items.filter((row) => row.url.endsWith(suffix));

      session.defaultSession.downloadURL(`${base}/quick.txt`);
      const quick = await waitFor(() => { const row = byUrl('/quick.txt').find((r) => r.state === 'completed'); return row ?? null; });
      assert.ok(quick, `hızlı indirme tamamlanmadı: ${JSON.stringify(downloads.list().items)}`);
      assert.equal(quick.savePath, path.join(root, 'quick.txt'), 'indirme seçilen klasöre yazılmadı');
      assert.equal(fs.readFileSync(quick.savePath, 'utf8'), quickBody.toString('utf8'), 'dosya içeriği bozuk');
      assert.ok(quick.totalBytes === quickBody.length && quick.receivedBytes === quickBody.length, 'bayt sayaçları tutmuyor');
      const savedRow = (store.get().downloads ?? []).find((row) => row.id === quick.id);
      assert.equal(savedRow?.state, 'completed', 'biten indirme geçmişe yazılmadı');
      assert.equal(savedRow?.savePath, quick.savePath, 'geçmiş satırı yolu taşımıyor');
      assert.ok((await downloads.open('dl-yok')).error, 'olmayan indirme açılabildi');
      assert.ok(downloads.reveal('dl-yok').error, 'olmayan indirme klasörde gösterilebildi');
      assert.ok(downloads.pause(quick.id).error, 'biten indirme duraklatılabildi');
      assert.ok(downloads.cancel(quick.id).error, 'biten indirme iptal edilebildi');

      /* Same name a second time: the existing file must not be overwritten. */
      session.defaultSession.downloadURL(`${base}/quick.txt`);
      const twin = await waitFor(() => {
        const row = byUrl('/quick.txt').find((r) => r.id !== quick.id && r.state === 'completed');
        return row ?? null;
      });
      assert.ok(twin, 'ikinci kopya tamamlanmadı');
      assert.equal(path.basename(twin.savePath), 'quick (1).txt', `ada çakışma çözülmedi: ${twin.savePath}`);
      assert.equal(fs.readFileSync(twin.savePath, 'utf8'), quickBody.toString('utf8'), 'ikinci kopya bozuk');

      /* Slow transfer: watch progress, pause it, resume it and let it land. */
      session.defaultSession.downloadURL(`${base}/slow.bin`);
      const moving = await waitFor(() => {
        const row = byUrl('/slow.bin').find((r) => r.state === 'progressing' && r.receivedBytes > 0 && r.receivedBytes < slowBody.length);
        return row ?? null;
      });
      assert.ok(moving, 'yavaş indirme ilerleme satırı üretmedi');
      downloads.pause(moving.id);
      const pausedRow = rowOf(moving.id);
      assert.equal(pausedRow?.state, 'paused', `duraklatma durumu yazılmadı: ${JSON.stringify(pausedRow)}`);
      assert.equal(pausedRow?.paused, true, 'duraklatma bayrağı kapalı');
      const resumedList = downloads.resume(moving.id);
      assert.ok(!resumedList.error, `sürdürme reddedildi: ${resumedList.error}`);
      const resumedRow = rowOf(moving.id);
      assert.ok(resumedRow && resumedRow.state !== 'paused', `sürdürme durumu değiştirmedi: ${JSON.stringify(resumedRow)}`);
      const finished = await waitFor(() => { const row = rowOf(moving.id); return row?.state === 'completed' ? row : null; }, 25000);
      assert.ok(finished, `sürdürülen indirme tamamlanmadı: ${JSON.stringify(rowOf(moving.id))}`);
      assert.equal(fs.statSync(finished.savePath).size, slowBody.length, 'sürdürülen dosya yarım');
      assert.ok(fs.readFileSync(finished.savePath).equals(slowBody), 'sürdürülen dosya bayt bayt aynı değil');

      /* Cancel: the row must say so and never claim success. */
      session.defaultSession.downloadURL(`${base}/slow.bin`);
      const doomed = await waitFor(() => {
        const row = byUrl('/slow.bin').find((r) => r.state === 'progressing' && r.id !== moving.id);
        return row ?? null;
      });
      assert.ok(doomed, 'iptal için ikinci yavaş indirme başlamadı');
      assert.equal(path.basename(doomed.savePath), 'slow (1).bin', `ikinci yavaş dosya adı çakıştı: ${doomed.savePath}`);
      downloads.cancel(doomed.id);
      const cancelled = await waitFor(() => { const row = rowOf(doomed.id); return row?.state === 'cancelled' ? row : null; });
      assert.ok(cancelled, `iptal durumu gelmedi: ${JSON.stringify(rowOf(doomed.id))}`);

      const removed = downloads.remove(doomed.id);
      assert.ok(!removed.items.some((row) => row.id === doomed.id), 'kaldırılan satır listede kaldı');
      assert.ok(!(store.get().downloads ?? []).some((row) => row.id === doomed.id), 'kaldırılan satır geçmişte kaldı');
      const cleared = downloads.clear();
      assert.equal(cleared.items.length, 0, `temizleme sonrası satır kaldı: ${cleared.items.length}`);
      assert.equal((store.get().downloads ?? []).length, 0, 'temizleme geçmişi boşaltmadı');
      assert.equal(cleared.active, 0, 'temizleme sonrası süren indirme var');
    } finally {
      downloads.clear();
      downloads.setBaseDir(null);
      server.close();
      store.update((data) => { data.downloads = beforeHistory; });
      wipe(root);
    }
  });

  await check('renderer bundle is built', () => {
    const index = path.join(__dirname, '..', '..', 'dist', 'renderer', 'index.html');
    assert.ok(fs.existsSync(index), `eksik: ${index} → npm run build:renderer`);
    const html = fs.readFileSync(index, 'utf8');
    assert.ok(html.includes('assets/novus.js'), 'bundle referenced with the wrong name');
    assert.ok(!/\.\/js\//.test(html), 'legacy vanilla scripts are still referenced');
  });

  await check('renderer shell mounted (React via app://)', () => {
    assert.ok(mounted, '[data-page] bulunamadı — arayüz ayağa kalkmadı');
  });

  /* ---------------------------------------------------------------- i18n (0.9.0)
   * Two dictionaries and one rule: they must never drift. A missing English key would fall
   * back to Turkish and look fine until someone notices half the menu is still Turkish, and a
   * drifted `{placeholder}` would silently print the raw brace instead of a name. */
  await check('i18n: tr/en key sets and placeholders are identical', () => {
    const tr = require('../shared/locales/tr.json');
    const en = require('../shared/locales/en.json');
    const trKeys = Object.keys(tr).sort();
    const enKeys = Object.keys(en).sort();
    const onlyTr = trKeys.filter((key) => !enKeys.includes(key));
    const onlyEn = enKeys.filter((key) => !trKeys.includes(key));
    assert.deepEqual([onlyTr, onlyEn], [[], []], 'anahtarlar aynı değil');
    const holes = trKeys.filter((key) => !String(tr[key]).trim() || !String(en[key]).trim());
    assert.deepEqual(holes, [], 'boş çeviri var');
    const shapes = (text) => (String(text).match(/\{\w+\}/g) ?? []).sort().join(',');
    const drift = trKeys.filter((key) => shapes(en[key]) !== shapes(tr[key]));
    assert.deepEqual(drift, [], 'yer tutucular uyuşmuyor');
    assert.ok(trKeys.length >= 260, `sözlük küçülmüş: ${trKeys.length}`);
    // Endonyms are the one thing that must read identically in both files.
    for (const code of ['tr', 'en']) {
      assert.equal(en[`lang.name.${code}`], tr[`lang.name.${code}`], `${code} endonimi çevrilmiş`);
    }
    assert.equal(tr['lang.name.tr'], 'Türkçe');
    assert.equal(tr['lang.name.en'], 'English');
  });

  /* Every string the code asks the dictionary for has to exist. A typo here is invisible on
     screen — the callers all have a fallback — which is exactly why it is checked statically. */
  await check('i18n: every dictionary key used in the source exists', () => {
    const keys = Object.keys(require('../shared/locales/tr.json'));
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === 'locales' ? [] : walk(full);
      return /\.(js|jsx)$/.test(entry.name) && entry.name !== 'selftest.js' ? [full] : [];
    });
    const missing = [];
    const orphans = [];
    for (const file of walk(path.join(__dirname, '..'))) {
      const text = fs.readFileSync(file, 'utf8');
      const at = (whole, key) => `${key} ← ${path.basename(file)}`;
      for (const match of text.matchAll(/\b(?:lang\.)?t(?:Now)?\(\s*(['"])([a-z][\w-]*(?:\.[\w-]+)*)\1/g)) {
        if (!keys.includes(match[2])) missing.push(at(match[0], match[2]));
      }
      for (const match of text.matchAll(/\b(?:lang\.)?t(?:Now)?\(\s*`([a-z][\w-]*(?:\.[\w-]+)*)\.\$\{/g)) {
        const prefix = `${match[1]}.`;
        if (!keys.some((key) => key.startsWith(prefix))) orphans.push(at(match[0], prefix));
      }
    }
    assert.deepEqual(missing, [], 'sözlükte olmayan anahtar kullanılıyor');
    assert.deepEqual(orphans, [], 'çözümlenen anahtar ailesi boş');
  });

  /*
    1.0.0 (çeviriyi derinleştir): the interface has no words of its own any more. Everything visible
    in src/renderer and src/preload is looked up in the dictionaries, which is what makes the tray
    balloons and the report headings switch together with the pages.

    Comments stay Turkish on purpose — they explain the product to the people building it. The four
    files below are the whole exception list, each for a reason that is not copy:
      · lib/nav.js    last-resort route titles, used only if a dictionary entry is ever missing
      · lib/i18n.js   endonyms: "Türkçe" is what Turkish calls itself, in Turkish
      · lib/fuzzy.js  the Turkish→ASCII folding table, which is search data
      · main.jsx      boot diagnostics logged before the language store exists
    `components/icons/novus-set.js` is the 500-row icon catalogue: its labels and keywords are
    searchable data and belong to the documented `rd.mainTexts` follow-up.
  */
  await check('i18n: the interface carries no hardcoded copy', () => {
    const TR = /[ğüşöçıĞÜŞÖÇİ]/;
    /* lib/settings-search.js (1.3.0) holds the settings search synonyms in both languages —
       search data like the folding table, never painted on screen. */
    const SKIP = ['lib/nav.js', 'lib/i18n.js', 'lib/fuzzy.js', 'main.jsx', 'lib/settings-search.js'];
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(full) : [full];
    });
    const offenders = [];
    for (const area of ['renderer', 'preload']) {
      const base = path.join(__dirname, '..', area);
      for (const file of walk(base)) {
        if (!/\.(js|jsx)$/.test(file)) continue;
        const rel = path.relative(base, file).split(path.sep).join('/');
        if (SKIP.includes(rel) || rel === 'components/icons/novus-set.js') continue;
        /* Blank block comments in place — dropping them would shift every reported line number. */
        const text = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '));
        text.split(/\r?\n/).forEach((line, index) => {
          const code = line.replace(/^\s*\/\/.*$/, '');
          if (!TR.test(code)) return;
          offenders.push(`${rel}:${index + 1}: ${code.trim().slice(0, 70)}`);
        });
      }
    }
    assert.deepEqual(offenders, [], 'sözlük dışında kalmış arayüz metni');
  });

  /*
    1.0.0 (paketleme): packaging is a product surface, not a build accident. One installer exe,
    a named shortcut the user can find, and a signing setup that only waits for a certificate.
    Deliberately no certificate here: `npm run dist` reads CSC_LINK / CSC_KEY_PASSWORD from the
    environment, so nothing secret is ever committed. What IS pinned is the timestamp server —
    without it a signed build stops verifying the day the certificate expires.
  */
  await check('packaging: installer, shortcut and signing contract', () => {
    const root = path.join(__dirname, '..', '..');
    const pkg = require(path.join(root, 'package.json'));

    /*
      Run from a packaged build there is no repository on disk — `root` is the archive itself and
      the manifest inside it no longer carries a `build` block. What can still be proved is the
      shipped shape, which is the part that used to break: a half-written asar entry has the right
      length and the wrong bytes, so the main process dies on line 1 before any window appears.
    */
    if (app.isPackaged) {
      const base = app.getAppPath();
      assert.match(pkg.version, /^\d+\.\d+\.\d+$/, `paketlenmiş sürüm semver değil: ${pkg.version}`);
      assert.equal(pkg.main, 'src/main/index.js', 'paketlenmiş giriş noktası farklı');
      assert.equal(pkg.productName, 'Novus', 'paketlenmiş ürün adı farklı');
      assert.ok(base.includes('app.asar'), `uygulama asar içinde değil: ${base}`);
      assert.equal(app.getVersion(), pkg.version, 'app.getVersion paketlenmiş manifesti söylemiyor');
      for (const rel of ['src/main/index.js', 'src/main/ipc.js', 'src/main/store.js', 'src/main/tabs.js',
        'src/main/update.js', 'src/main/lang.js', 'src/main/tray.js', 'src/preload/index.js']) {
        const text = fs.readFileSync(path.join(base, rel), 'utf8');
        // eslint-disable-next-line no-new
        new vm.Script(text, { filename: rel });
      }
      for (const rel of ['src/shared/locales/tr.json', 'src/shared/locales/en.json']) {
        const doc = JSON.parse(fs.readFileSync(path.join(base, rel), 'utf8'));
        assert.ok(Object.keys(doc).length > 1000, `paketlenmiş sözlük eksik: ${rel}`);
      }
      /* Minimum sizes, not exact ones: a truncated write keeps the entry and loses the tail, and
         `index.html` is legitimately tiny while the bundle is a megabyte. */
      const served = {
        'dist/renderer/index.html': 400,
        'dist/renderer/assets/novus.js': 200000,
        'dist/renderer/assets/novus.css': 20000,
        'dist/renderer/brand/novus-stream.png': 10000,
      };
      for (const [rel, min] of Object.entries(served)) {
        const size = fs.statSync(path.join(base, rel)).size;
        assert.ok(size > min, `paketlenmiş arayüz dosyası yarım: ${rel} (${size}B)`);
      }
      assert.ok(fs.readFileSync(path.join(base, 'dist/renderer/index.html'), 'utf8').includes('novus.js'),
        'paketlenmiş index.html bundle’ı bağlamıyor');
      /* PowerShell cannot read through an asar, so the elevated helper must live in the twin. */
      const helper = path.join(base.replace('app.asar', 'app.asar.unpacked'), 'src', 'main', 'win', 'clean-elevated.ps1');
      assert.ok(fs.existsSync(helper), `yükseltilmiş betik asar dışında değil: ${helper}`);
      assert.ok(fs.existsSync(path.join(path.dirname(process.execPath), 'resources', 'app.asar')), 'paketlenmiş arşiv yok');
      return;
    }

    const build = pkg.build ?? {};
    assert.match(pkg.version, /^\d+\.\d+\.\d+$/, `sürüm semver değil: ${pkg.version}`);
    assert.equal(pkg.main, 'src/main/index.js', 'giriş noktası paketlenmiş yola uymuyor');
    assert.equal(build.appId, 'com.novus.control');
    assert.equal(build.productName, pkg.productName, 'builder adı ile paket adı ayrıştı');
    assert.equal(build.asar, true, 'dağıtım asarsız');
    assert.ok(build.asarUnpack.includes('src/main/win/**'), 'yükseltilmiş PowerShell betiği asar dışında değil');
    assert.ok(build.files.includes('!node_modules/**'), 'bağımlılıklar paketin içine giriyor');
    assert.ok(build.files.includes('dist/renderer/**/*'), 'derlenmiş arayüz pakete girmiyor');
    assert.ok(fs.existsSync(path.join(root, 'src/main/win/clean-elevated.ps1')), 'clean-elevated.ps1 yok');

    // Artefacts stay out of the repository, and the archive is read from the folder these scripts write.
    assert.equal(build.directories.output, 'release', 'çıktı klasörü beklenenden farklı');
    const ignored = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
    for (const entry of ['dist/', 'release/', '.tmp/']) {
      assert.ok(ignored.includes(entry), `.gitignore ${entry} satırını içermiyor`);
    }
    assert.ok(fs.existsSync(path.join(root, 'scripts/check-dist.cjs')), 'paket doğrulama betiği yok');
    for (const [name, flag] of [['dist', '--win nsis'], ['dist:portable', '--win portable'], ['dist:dir', '--dir']]) {
      const script = String(pkg.scripts[name] ?? '');
      assert.ok(script.includes(flag), `${name} doğru hedefi üretmiyor: ${script}`);
      /* An installer that was never rebuilt or never opened is the exact bug this script exists for. */
      assert.ok(script.includes('build:renderer'), `${name} arayüzü derlemeden paketleniyor`);
      assert.ok(script.includes('check:dist'), `${name} paketi açmadan geçiyor`);
      /* Building a package is not publishing it: a local run must never upload, and it still has
         to be told which feed it belongs to, because that is what makes electron-builder write
         `latest.yml` next to the installer at all. */
      assert.ok(script.includes('--publish never'), `${name} paketi kendiliğinden yayınlıyor: ${script}`);
    }
    assert.ok(String(pkg.scripts['dist:publish'] ?? '').includes('--publish always'), 'dist:publish yayınlamıyor');

    assert.equal(build.nsis.oneClick, false, 'tek tıklama kurulumu klasör seçtirmiyor');
    assert.equal(build.nsis.allowToChangeInstallationDirectory, true, 'kurulum klasörü seçilemiyor');
    assert.equal(build.nsis.perMachine, false, 'kurulum makineye yazılmaya çalışıyor');
    assert.equal(build.nsis.createDesktopShortcut, true, 'masaüstü kısayolu yok');
    assert.equal(build.nsis.createStartMenuShortcut, true, 'başlat menüsü kısayolu yok');
    assert.equal(build.nsis.shortcutName, 'Novus', 'kısayol adı ürün adından farklı');
    assert.equal(build.nsis.uninstallDisplayName, 'Novus', 'kaldırma listesi adı farklı');
    assert.equal(build.nsis.artifactName, 'Novus-Setup-${version}.${ext}');
    assert.equal(build.portable.artifactName, 'Novus-Portable-${version}.${ext}');
    const publish = Array.isArray(build.publish) ? build.publish[0] : build.publish;
    assert.equal(publish?.provider, 'github', 'güncelleme akışı bir depoya bağlanmamış');
    assert.equal(publish?.releaseType, 'release', 'yayın taslak (draft) olarak bırakılmış');
    const feed = `${publish.owner}/${publish.repo}`;
    assert.match(feed, /^[\w.-]+\/[\w.-]+$/, `yayın adresi owner/repo değil: ${feed}`);
    const declared = String(pkg.repository?.url ?? '').match(/github\.com[:/]([^/]+\/[^/.]+)/)?.[1] ?? '';
    assert.equal(feed, declared, `publish adresi ${feed} ile repository ${declared} ayrıştı`);
    assert.equal(feed, store.defaultSettings().updateRepo, 'paket yayını ile kartın varsayılan deposu farklı');

    const signtool = build.win.signtoolOptions ?? {};
    assert.match(String(signtool.timeStampServer), /^http/, 'imza zaman damgası ayarlanmamış');
    assert.match(String(signtool.rfc3161TimeStampServer), /^http/, 'RFC3161 zaman damgası ayarlanmamış');
    assert.ok(!/certificate(File|Password|Sha1)/i.test(JSON.stringify(build.win)), 'sertifika ayarlara gömülmüş');

    for (const icon of [build.win.icon, 'build/icon.png', 'build/icon-16.png', 'build/icon-32.png']) {
      assert.ok(fs.existsSync(path.join(root, icon)), `builder simgesi eksik: ${icon}`);
    }
  });

  /* main reads the same dictionary for the native menu; `lang.t` must follow the stored
     preference without a rebuild, or the menu would stay Turkish behind an English UI. */
  await check('i18n: main follows the stored language and normalises junk', () => {
    const previous = store.get().settings.lang;
    try {
      assert.equal(lang.normalizeLang('en'), 'en');
      assert.equal(lang.normalizeLang('de'), 'tr', 'bilinmeyen dil varsayılana düşmüyor');
      assert.equal(lang.normalizeLang(undefined), 'tr');
      store.setSettings({ lang: 'en' });
      assert.equal(lang.currentLang(), 'en');
      assert.equal(lang.t('menu.palette'), 'Command palette');
      store.setSettings({ lang: 'tr' });
      assert.equal(lang.t('menu.palette'), 'Komut paleti');
      assert.equal(lang.t('lang.applied', { name: 'English' }), 'Arayüz dili: English');
      assert.equal(lang.t('lang.applied'), 'Arayüz dili: {name}', 'yer tutucu yokken siliniyor');
      assert.equal(lang.t('definitely.not.a.key'), null, 'bilinmeyen anahtar sessizce geçti');
    } finally {
      store.setSettings({ lang: previous });
    }
  });

  /* ------------------------------------------------------- update flow (0.9.0)
   * Parsing is checked against both manifest dialects in the wild, and every install gate is
   * walked in order. Only the last one actually launches something, and it launches a file
   * this test wrote by hand, so no real installer is ever started. */
  await check('update: manifests, source order, digests and install gates', async () => {
    const previous = { ...store.get().settings };
    const root = path.join(os.tmpdir(), `novus-feed-${process.pid}`);
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
    try {
      const yml = update.parseManifestText([
        '# üst yorum',
        'version: 9.9.9',
        'files:',
        '  - url: Novus Setup 9.9.9.exe',
        '    sha512: zz',
        '    size: 12',
        'notes: |',
        '  ilk satır',
        '  ikinci satır',
        '  ## Başlık',
        '',
        '  - madde',
      ].join('\n'));
      assert.equal(yml.version, '9.9.9');
      assert.equal(yml.files.length, 1, 'files listesi okunmadı');
      assert.equal(yml.files[0].url, 'Novus Setup 9.9.9.exe');
      assert.equal(yml.files[0].sha512, 'zz');
      assert.equal(yml.files[0].size, 12);
      assert.match(yml.notes, /ilk satır[\s\S]*ikinci satır/, 'notes bloğu okunmadı');
      assert.ok(yml.notes.includes('## Başlık'), 'markdown başlığı notlardan düştü');
      assert.ok(/\n\s*\n/.test(yml.notes), 'notlardaki paragraf arası korunmadı');
      assert.ok(/-\s*madde/.test(yml.notes), 'notlardaki madde düştü');

      const json = update.parseManifestText(JSON.stringify({ version: 'v10.0.0', path: 'x.zip', sha512: 'q', size: '5' }), { json: true });
      assert.equal(json.version, '10.0.0', 'v öneki temizlenmedi');
      assert.equal(json.files[0].url, 'x.zip');
      assert.equal(json.files[0].size, 5);

      assert.equal(update.compareVersions('0.9.0', '0.8.9'), 1);
      assert.equal(update.compareVersions('0.8.0', '0.8.0'), 0);
      assert.ok(update.compareVersions('0.8.1', '0.9.0') < 0);

      assert.equal(update.pickArtifact([{ url: 'a.zip' }, { url: 'b.exe' }]).url, 'b.exe', 'kurulum paketi tercih edilmedi');
      assert.equal(update.pickArtifact([{ url: 'notes.txt' }, { url: 'latest.yml' }]), null, 'arşiv olmayan şey seçildi');

      const gh = update.fromGitHubRelease({
        tag_name: 'v1.2.3', body: 'not', prerelease: false, published_at: 'x',
        assets: [{ name: 'Novus-1.2.3.exe', browser_download_url: 'https://d/1.exe', size: 3, digest: `sha512-${'AA'}` }],
      });
      assert.equal(gh.version, '1.2.3');
      assert.equal(gh.files[0].sha512, 'AA', 'digest algoritma öneki silinmedi');
      assert.equal(gh.files[0].algo, 'sha512', 'etiketsiz özet yanlış algoritmaya düştü');
      assert.equal(gh.files[0].hex, true);
      assert.equal(update.fromGitHubRelease({ tag_name: 'v2.0.0-beta.1', prerelease: true }), null, 'ön sürüm kararlı kanala girdi');
      assert.ok(update.fromGitHubRelease({ tag_name: 'v2.0.0-beta.1', prerelease: true }, { channel: 'early' }), 'ön sürüm erken kanalda yok');

      /* The shape the release feed actually answers with, copied from the published v1.0.0 asset:
         GitHub names the algorithm with a colon and gives sha256, while electron-builder writes a
         bare sha512. Read `sha256:...` as if it were sha512 and a perfectly good installer fails
         the checksum gate — which is the only gate standing between the feed and `spawn`. */
      const bytes = Buffer.from('kurulum paketi');
      const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      const labelled = update.fromGitHubRelease({
        tag_name: 'v1.0.0',
        assets: [
          { name: 'latest.yml', browser_download_url: 'https://d/latest.yml', size: 339, digest: 'sha256:c190' },
          { name: 'Novus-Setup-1.0.0.exe', browser_download_url: 'https://d/Novus-Setup-1.0.0.exe', size: bytes.length, digest: `sha256:${sha256}` },
        ],
      });
      assert.equal(labelled.files[1].algo, 'sha256', 'GitHub özeti algoritmasız okundu');
      assert.equal(labelled.files[1].sha512, sha256, 'algoritma etiketi özete karıştı');
      assert.equal(update.pickArtifact(labelled.files).name, 'Novus-Setup-1.0.0.exe', 'manifest paketi seçildi');
      assert.equal(update.digestMatches(labelled.files[1].sha512, crypto.createHash('sha256').update(bytes).digest()), true, 'sha256 özeti doğrulanamadı');
      assert.equal(update.digestMatches(labelled.files[1].sha512, crypto.createHash('sha512').update(bytes).digest()), false, 'sha256 özeti sha512 ile doğrulandı');

      // An algorithm this build cannot hash fails closed; it never turns into "no digest".
      const unknown = update.fromGitHubRelease({
        tag_name: 'v3.0.0',
        assets: [{ name: 'a.exe', browser_download_url: 'https://d/a.exe', digest: 'md5:000102030405060708090a0b0c0d0e0f' }],
      });
      assert.equal(unknown.files[0].algo, 'md5');
      assert.equal(update.hashAlgo(unknown.files[0].algo), 'sha512', 'bilinmeyen algoritma seçildi');
      assert.equal(update.digestMatches(unknown.files[0].sha512, crypto.createHash('sha512').update(bytes).digest()), false, 'doğrulanamayan özet geçti');
      assert.equal(update.hashAlgo(undefined), 'sha512', 'manifest kaynağı algoritmasız kaldı');
      assert.equal(update.hashAlgo('SHA384'), 'sha384', 'büyük/küçük harf algoritmayı bozdu');

      assert.equal(update.pickSource({ url: 'u', repo: 'r', dir: 'd' }).kind, 'url', 'sıra: url önce gelmeli');
      assert.equal(update.pickSource({ url: '  ', repo: 'r', dir: 'd' }).kind, 'repo');
      assert.equal(update.pickSource({ dir: 'd' }).kind, 'dir');
      assert.equal(update.pickSource({ url: '', repo: '', dir: '' }), null);

      const digest = crypto.createHash('sha512').update('novus').digest();
      assert.equal(update.digestMatches(digest.toString('base64'), digest), true, 'base64 doğrulanamadı');
      assert.equal(update.digestMatches(digest.toString('base64').replace(/=+$/, ''), digest), true, 'doldurmasız base64 doğrulanamadı');
      assert.equal(update.digestMatches(digest.toString('hex'), digest), true, 'hex doğrulanamadı');
      assert.equal(update.digestMatches('', digest), true, 'digest yokken red verildi');
      assert.equal(update.digestMatches('AAAA', digest), false, 'yanlış digest geçti');

      // A folder source needs no network: version, artifact, verification, then the gates.
      const zip = Buffer.from('not really a zip');
      fs.writeFileSync(path.join(root, 'novus-9.9.9.zip'), zip);
      fs.writeFileSync(path.join(root, 'latest.yml'), `version: 9.9.9\nfiles:\n  - url: novus-9.9.9.zip\n    sha512: ${crypto.createHash('sha512').update(zip).digest('base64')}\n`);
      store.setSettings({ updateUrl: '', updateRepo: '', updateDir: root, updateChannel: 'stable', updateArmed: false });

      // The card reads status() before it has ever denetlenmiş; the chosen source must already
      // be named there, otherwise the shell shows "ayarlanmadı" over a saved manifest.
      const pre = update.status();
      assert.equal(pre.source, 'dir', `status kaynağı söylemiyor: ${JSON.stringify(pre)}`);
      assert.equal(pre.sourceValue, root, 'status kaynak değerini söylemiyor');
      assert.ok(pre.settings && typeof pre.current === 'string', 'status ayar/sürüm taşımıyor');

      const found = await update.check();
      assert.equal(found.ok, true, `yerel klasör denetimi: ${JSON.stringify(found)}`);
      assert.equal(found.available, true);
      assert.equal(found.source, 'dir');
      assert.equal(found.version, '9.9.9');
      assert.equal(found.artifact.localPath, path.join(root, 'novus-9.9.9.zip'));

      assert.equal((await update.install()).reason, 'unconfirmed', 'onaysız kurulum geçti');
      assert.equal((await update.install({ confirm: 'yes' })).reason, 'unconfirmed', 'onay gevşek doğrulanıyor');
      assert.equal((await update.install({ confirm: true })).reason, 'not-downloaded', 'indirilmeden kurulum geçti');

      const pulled = await update.download();
      assert.equal(pulled.ok, true, `yerel doğrulama: ${JSON.stringify(pulled)}`);
      assert.equal(pulled.verified, true);
      assert.equal((await update.install({ confirm: true })).reason, 'not-executable', 'arşiv kurulum sayıldı');

      // A declared digest that does not match must stop the flow before anything is installable.
      fs.writeFileSync(path.join(root, 'latest.yml'), 'version: 9.9.9\nfiles:\n  - url: novus-9.9.9.zip\n    sha512: AAAA\n');
      assert.equal((await update.check()).available, true);
      const mismatch = await update.download();
      assert.equal(mismatch.ok, false, 'yanlış digest kabul edildi');
      assert.equal(mismatch.reason, 'checksum', `sağlama hatası bildirilmedi: ${JSON.stringify(mismatch)}`);
      assert.equal((await update.install({ confirm: true })).reason, 'not-downloaded', 'doğrulanmamış paket indirilmiş sayıldı');

      /* A manifest is allowed to name its algorithm the way a release feed does. Hashed with
         sha512 anyway, a sha256 declaration is a checksum failure — the label has to reach the
         hasher, not only the parser. */
      fs.writeFileSync(path.join(root, 'latest.yml'), `version: 9.9.9\nfiles:\n  - url: novus-9.9.9.zip\n    sha512: sha256:${crypto.createHash('sha256').update(zip).digest('hex')}\n`);
      const labelledDir = await update.check();
      assert.equal(labelledDir.available, true, `etiketli besleme: ${JSON.stringify(labelledDir)}`);
      assert.equal(labelledDir.artifact.algo, 'sha256', 'manifest algoritma etiketini yitirdi');
      const labelledPull = await update.download();
      assert.equal(labelledPull.ok, true, `etiketli sha256 doğrulaması: ${JSON.stringify(labelledPull)}`);
      assert.equal(labelledPull.verified, true, 'etiketli sha256 doğrulanmadı');

      // Now a real .exe name — but the bytes are text, so the launch must fail, not crash.
      fs.writeFileSync(path.join(root, 'latest.yml'), 'version: 9.9.9\nfiles:\n  - url: Novus Setup 9.9.9.exe\n');
      fs.writeFileSync(path.join(root, 'Novus Setup 9.9.9.exe'), Buffer.from('MZ not an image'));
      assert.equal((await update.check()).artifact.name, 'Novus Setup 9.9.9.exe');
      assert.equal((await update.download()).ok, true);
      const launched = await update.install({ confirm: true });
      assert.equal(launched.ok, false, 'bozuk yürütülebilir dosya kuruldu sayıldı');
      assert.equal(launched.reason, 'spawn', `kurulum hatası bildirilmedi: ${JSON.stringify(launched)}`);

      /*
        1.0.0 (kurulumu kapanışta başlat): the verified package waits for Novus to close instead
        of replacing files under a running app. The promise lives in the store, because the whole
        point is that leaving the app — or losing it — does not lose the user's explicit “kapatınca
        kur”. The quit path is walked with `launch: false`, so no program is ever started here.
      */
      assert.equal((await update.queue()).reason, 'unconfirmed', 'onaysız kurulum kuyruğa alındı');
      assert.equal((await update.queue({ confirm: 'yes' })).reason, 'unconfirmed', 'kuyruk onayı gevşek doğruluyor');
      const queued = await update.queue({ confirm: true });
      assert.equal(queued.ok, true, `kurulum kuyruğa alınmadı: ${JSON.stringify(queued)}`);
      assert.equal(queued.queued, true);
      assert.equal(store.get().pendingInstall?.file, queued.file, 'kuyruk diske yazılmadı');
      assert.equal(update.pendingInstall().name, path.basename(queued.file), 'kuyruk dosya adını söylemiyor');
      assert.equal(update.pendingInstall().missing, false, 'kuyruktaki paket kayıp sayıldı');
      assert.equal(update.status().pending?.queued, true, 'kart bekleyen kurulumu görmüyor');
      /* The queue is worthless if nothing consumes it: index.js has to drain it while the process
         is still whole, which is what the `before-quit` listener is for. */
      assert.ok(app.listeners('before-quit').some((fn) => /runPending/.test(String(fn))),
        'kapanış bekleyen kurulumu yürütmüyor');

      const dry = await update.runPending({ launch: false });
      assert.equal(dry.ok, true, `kapanış yürütmesi reddetti: ${JSON.stringify(dry)}`);
      assert.equal(dry.dryRun, true, 'kuru yürütme gerçekten yürütüyor');
      assert.equal(dry.file, queued.file, 'kuru yürütme başka paketi seçti');
      assert.equal(update.pendingInstall().queued, true, 'kuru yürütme kuyruğu sildi');

      /* A real run clears the record *before* spawning, so a crash cannot install twice; the
         failed spawn then puts it back, because nothing actually ran. */
      const consumed = await update.runPending();
      assert.equal(consumed.ok, false, 'bozuk paket kapanışta kuruldu sayıldı');
      assert.equal(consumed.reason, 'spawn', `kapanış kurulumu hata bildirmedi: ${JSON.stringify(consumed)}`);

      update.cancelQueue();
      assert.equal(update.pendingInstall().queued, false, 'kuyruk iptal edilmedi');
      assert.equal((await update.runPending({ launch: false })).reason, 'none', 'iptal edilen kuyruk yürütüldü');

      // A queue whose file was deleted meanwhile is reported and dropped, never attempted.
      store.update((data) => { data.pendingInstall = { file: path.join(root, 'buzdolabi.exe'), version: '9.9.9', at: Date.now() }; });
      assert.equal(update.pendingInstall().missing, true, 'silinmiş paket bildirilmedi');
      const stale = await update.runPending({ launch: false });
      assert.equal(stale.reason, 'missing', 'silinmiş paketi yürütmeye çalıştı');
      assert.equal(update.pendingInstall().queued, false, 'bozuk kuyruk temizlenmedi');

      // A dead source degrades to a reason, never to a thrown promise or a blank card.
      store.setSettings({ updateUrl: 'http://127.0.0.1:1/latest.yml', updateDir: '' });
      const dead = await update.check();
      assert.equal(dead.ok, false);
      assert.equal(dead.reason, 'network', `ağ hatası_reason_ değil: ${JSON.stringify(dead)}`);
      assert.ok(dead.error && dead.error !== 'network', 'hata metni üretilmedi');

      store.setSettings({ updateUrl: '', updateRepo: '' });
      const none = await update.check();
      assert.equal(none.reason, 'not-configured');
      assert.equal(update.status().reason, 'not-configured', 'kart son durumu okumuyor');
      assert.equal(update.status().source, 'none', 'boş kaynak statusta görünmeye devam ediyor');
    } finally {
      update.cancelQueue();
      store.setSettings({
        updateUrl: previous.updateUrl ?? '',
        updateRepo: previous.updateRepo ?? '',
        updateDir: previous.updateDir ?? '',
        updateChannel: previous.updateChannel ?? 'stable',
        updateArmed: false,
      });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  /*
    1.3.0: göz atma geçmişi deposu. Kayıt yalnızca http(s) adreslerini alır, en yeni ziyaret tekrar
    edilince yeni satır açmaz, `retitle` var olan satırı tamamlar, arama büyük/küçük harf duyarsız
    süzer ve liste MAX_ENTRIES ile kırpılır. Hepsi store'a yazdığı için önceki satırlar saklanır.
  */
  await check('history store records, dedupes, retitles, searches and trims', async () => {
    const saved = JSON.parse(JSON.stringify(store.get().history ?? []));
    try {
      history.clear();
      assert.equal(history.record('javascript:alert(1)'), null, 'javascript: adresi kaydedildi');
      assert.equal(history.record('about:blank'), null, 'about:blank kaydedildi');
      assert.equal(history.record(''), null, 'boş adres kaydedildi');
      assert.deepEqual(history.list(), { items: [], total: 0 }, 'temizlenen geçmiş boş değil');

      const first = history.record('https://novus.invalid/a', '  İlk\tbaşlık  ');
      assert.ok(first?.id?.startsWith('h-'), `kimlik üretilmedi: ${JSON.stringify(first)}`);
      assert.equal(first.title, 'İlk başlık', 'başlık temizlenmedi');
      const second = history.record('https://novus.invalid/b', 'İkinci');
      assert.ok(second?.id && second.id !== first.id, 'ikinci kayıt ayrı kimlik almadı');
      const secondAt = second.at;
      const listed = history.list();
      assert.equal(listed.total, 2, 'iki kayıt sayılmadı');
      assert.deepEqual(listed.items.map((row) => row.url), ['https://novus.invalid/b', 'https://novus.invalid/a'], 'en yeni üstte değil');

      await new Promise((resolve) => setTimeout(resolve, 6));
      const repeat = history.record('https://novus.invalid/b', '');
      assert.equal(repeat.id, second.id, 'aynı adres yeni satır açtı');
      /* `record` mutates the stored row in place, so `second` and `repeat` are the same object:
         compare against the timestamp captured before the revisit, not the live alias. */
      assert.ok(repeat.at > secondAt, 'tekrar ziyaret zamanı ilerlemedi');
      assert.equal(repeat.title, 'İkinci', 'boş başlık eski başlığı sildi');
      assert.equal(history.list().total, 2, 'tekrar ziyaret satır sayısını büyüttü');

      assert.equal(history.retitle('https://novus.invalid/a', 'Yeni Başlık'), true, 'başlık güncellenmedi');
      assert.equal(history.retitle('https://novus.invalid/a', 'Yeni Başlık'), false, 'aynı başlık yeniden yazıldı');
      assert.equal(history.retitle('https://novus.invalid/yok', 'X'), false, 'olmayan adres başlıklandı');
      assert.equal(history.retitle('ftp://novus.invalid/a', 'X'), false, 'http dışı adres başlıklandı');

      const byTitle = history.list('başlık');
      assert.equal(byTitle.items.length, 1, 'başlık araması süzmedi');
      assert.equal(byTitle.total, 2, 'arama toplamı daralttı');
      const byUrl = history.list('NOVUS.INVALID/B');
      assert.equal(byUrl.items.length, 1, 'adres araması süzmedi');
      assert.equal(byUrl.items[0].url, 'https://novus.invalid/b', 'adres araması yanlış satırı getirdi');

      const removed = history.remove(second.id);
      assert.equal(removed.ok, true, 'kayıt silinmedi');
      assert.equal(removed.total, 1, 'silme sonrası toplam yanlış');
      assert.equal(history.remove('yok').ok, false, 'olmayan kayıt silindi sayıldı');

      store.update((data) => {
        data.history = Array.from({ length: history.MAX_ENTRIES }, (_, i) => ({
          id: 'seed-' + i,
          url: 'https://novus.invalid/seed/' + i,
          title: '',
          at: Date.now() - i,
        }));
      });
      history.record('https://novus.invalid/son', 'Son');
      const capped = history.list();
      assert.equal(capped.total, history.MAX_ENTRIES, 'liste sınıra kırpılmadı');
      assert.equal(capped.items[0].url, 'https://novus.invalid/son', 'yeni kayıt başa gelmedi');
      assert.ok(!capped.items.some((row) => row.url === 'https://novus.invalid/seed/' + (history.MAX_ENTRIES - 1)), 'en eski kayıt düşmedi');
      assert.deepEqual(history.clear(), { ok: true, items: [], total: 0 }, 'clear beklenen yanıtı vermedi');
    } finally {
      store.update((data) => { data.history = saved; });
    }
  });

  /* 1.3.0: çalışma alanları. Ad boşlukları kırpılır, aynı ad (harf duyarsız) yeni satır açmaz,
     açılamayan adresler düşer, 12 sekme ve 20 küme sınırı uygulanır. */
  await check('workspaces validate names, update by name and cap tabs', () => {
    const saved = JSON.parse(JSON.stringify(store.get().workspaces ?? []));
    try {
      store.update((data) => { data.workspaces = []; });
      assert.equal(workspaces.save('   ', [{ url: 'https://novus.invalid/a' }]).error, lang.t('ws.errName'), 'boş ad kabul edildi');
      assert.equal(workspaces.save('Boş', [{ url: 'javascript:alert(1)' }, { url: 'file:///C:/x' }]).error, lang.t('ws.errEmpty'), 'açılamayan sekmelerden küme kuruldu');
      assert.deepEqual(workspaces.list(), { ok: true, items: [], total: 0 }, 'geçersiz kayıtlar liste bıraktı');

      const many = Array.from({ length: workspaces.MAX_TABS + 3 }, (_, i) => ({
        url: `https://novus.invalid/t/${i}`,
        title: `Sekme ${i}`,
        pinned: i === 0,
      }));
      const created = workspaces.save('  Set   Alfa ', [{ url: 'about:blank', title: 'Boş' }, ...many, { url: 'javascript:0' }]);
      assert.equal(created.ok, true, `küme kaydedilemedi: ${JSON.stringify(created)}`);
      assert.equal(created.updated, false, 'yeni küme güncelleme sayıldı');
      assert.ok(created.item.id.startsWith('ws-'), `küme kimliği yanlış: ${created.item.id}`);
      assert.equal(created.item.name, 'Set Alfa', 'ad boşlukları temizlenmedi');
      assert.equal(created.item.tabs.length, workspaces.MAX_TABS, 'sekme sınırı uygulanmadı');
      assert.equal(created.item.tabs[0].url, 'about:blank', 'about:blank sekmesi düştü');
      assert.equal(created.item.tabs[1].url, 'https://novus.invalid/t/0', 'sıra korunmadı');
      assert.equal(created.item.tabs[1].pinned, true, 'sabit işareti kayboldu');
      assert.ok(created.item.tabs.every((tab) => /^(https?:\/\/|about:blank$)/i.test(tab.url)), 'açılamayan adres kümede kaldı');

      const other = workspaces.save('Diğer', [{ url: 'https://novus.invalid/diger' }]);
      assert.equal(other.ok, true, 'ikinci küme kaydedilemedi');
      assert.equal(other.items.length, 2, 'iki küme sayılmadı');
      assert.equal(other.items[0].name, 'Diğer', 'yeni küme başa gelmedi');

      const updated = workspaces.save('set alfa', [{ url: 'https://novus.invalid/yeni', title: 'Yeni' }]);
      assert.equal(updated.ok, true, 'güncelleme başarısız');
      assert.equal(updated.updated, true, 'aynı ad yeni küme açtı');
      assert.equal(updated.item.id, created.item.id, 'güncelleme kimliği değiştirdi');
      assert.equal(updated.item.name, 'set alfa', 'güncelleme adı yazılmadı');
      assert.equal(updated.items.length, 2, 'güncelleme satır sayısını büyüttü');
      assert.equal(workspaces.get(created.item.id)?.name, 'set alfa', 'get güncel adı okumadı');
      assert.equal(workspaces.get('yok'), null, 'olmayan küme döndü');

      for (let i = updated.items.length; i < workspaces.MAX_WORKSPACES; i += 1) {
        const filled = workspaces.save(`Küme ${i}`, [{ url: `https://novus.invalid/k/${i}` }]);
        assert.equal(filled.ok, true, `doldurma kümesi kaydedilemedi: ${i}`);
      }
      assert.equal(workspaces.list().total, workspaces.MAX_WORKSPACES, 'küme sınırına ulaşılmadı');
      assert.equal(workspaces.save('Fazla', [{ url: 'https://novus.invalid/fazla' }]).error, lang.t('ws.errLimit', { limit: workspaces.MAX_WORKSPACES }), 'küme sınırı aşıldı');
      const renewed = workspaces.save('küme 5', [{ url: 'https://novus.invalid/k/5/yeni' }]);
      assert.equal(renewed.updated, true, 'sınır doluyken aynı ad güncellenemedi');
      assert.equal(renewed.items.length, workspaces.MAX_WORKSPACES, 'sınır doluyken satır sayısı değişti');

      const removed = workspaces.remove(created.item.id);
      assert.equal(removed.ok, true, 'küme silinmedi');
      assert.equal(removed.total, workspaces.MAX_WORKSPACES - 1, 'silme sonrası toplam yanlış');
      assert.equal(workspaces.remove('yok').ok, false, 'olmayan küme silindi sayıldı');
      assert.equal(workspaces.list().total, workspaces.MAX_WORKSPACES - 1, 'liste silmeyi yansıtmadı');
    } finally {
      store.update((data) => { data.workspaces = saved; });
    }
  });

  /* 1.3.0: kurulu uygulamalar. Saf dönüştürücüler burada sınanır: güncelleme/bileşen satırları
     elenir, tarih/sayı alanları normalleşir, MSI /I komutu /x'e çevrilir. Kaldırma kapıları
     kayıt defterine hiç dokunmadan boş kimlik ve onaysız istekte kapanır. */
  await check('installed apps rows filter updates and components, msi command maps to uninstall', async () => {
    const tree = new Map([
      ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\NovusTest', {
        DisplayName: 'Novus Test App',
        DisplayVersion: ' 1.2.3 ',
        Publisher: 'Novus Labs',
        InstallDate: '20240115',
        EstimatedSize: '2048',
        UninstallString: 'MsiExec.exe /I{App}',
      }],
      ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Quiet', {
        DisplayName: 'Sessiz App',
        QuietUninstallString: 'MsiExec.exe /X{Quiet} /qn',
      }],
      ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Exe', {
        DisplayName: 'Düz App',
        UninstallString: 'C:\\Program Files\\Duz\\uninst.exe',
        InstallDate: '20241399',
        EstimatedSize: 512.4,
      }],
      ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Pinned', { DisplayName: 'Kaldırılamaz' }],
      ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Comp', { DisplayName: 'Bileşen', SystemComponent: 1 }],
      ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Nested', { DisplayName: 'Alt Kayıt', ParentKeyName: 'Üst' }],
      ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Patch', { DisplayName: 'Yama', ReleaseType: 'Security Update' }],
      ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Nameless', { Publisher: 'Kimse' }],
    ]);
    const { rows, refs } = installed.rowsFromTree(tree, 'user');
    assert.deepEqual(rows.map((row) => row.name), ['Novus Test App', 'Sessiz App', 'Düz App', 'Kaldırılamaz'], 'satır süzgeci yanlış');
    assert.equal(rows.length, 4, 'satır sayısı yanlış');
    assert.equal(refs.length, 4, 'kaldırma başvuruları eksik');
    assert.ok(rows.every((row) => row.scope === 'user' && row.id.startsWith('inst:')), 'kapsam ya da kimlik yanlış');
    assert.equal(new Set(rows.map((row) => row.id)).size, 4, 'kimlikler çakıştı');
    assert.equal(installed.rowsFromTree(tree).rows[0].scope, 'machine', 'varsayılan kapsam machine değil');
    assert.deepEqual(installed.rowsFromTree(null), { rows: [], refs: [] }, 'boş ağaç satır üretti');
    assert.deepEqual(installed.rowsFromTree({}), { rows: [], refs: [] }, 'entries işlevi olmayan ağaç satır üretti');

    const byName = new Map(rows.map((row) => [row.name, row]));
    const novus = byName.get('Novus Test App');
    assert.equal(novus.version, '1.2.3', 'sürüm kırpılmadı');
    assert.equal(novus.publisher, 'Novus Labs', 'yayıncı okunmadı');
    assert.equal(novus.installDate, '2024-01-15', 'kurulum tarihi çevrilmedi');
    assert.equal(novus.sizeKb, 2048, 'boyut okunmadı');
    assert.equal(novus.kind, 'msi', 'MSI satırı msi değil');
    assert.equal(novus.uninstallable, true, 'kaldırılabilir satır kapalı');
    const exe = byName.get('Düz App');
    assert.equal(exe.installDate, '', 'geçersiz tarih boş dönmedi');
    assert.equal(exe.sizeKb, 512, 'boyut yuvarlanmadı');
    assert.equal(exe.kind, 'exe', 'exe satırı exe değil');
    assert.equal(exe.uninstallable, true, 'exe satırı kaldırılamaz sayıldı');
    const pinned = byName.get('Kaldırılamaz');
    assert.equal(pinned.kind, 'none', 'komutsuz satır none değil');
    assert.equal(pinned.uninstallable, false, 'komutsuz satır kaldırılabilir sayıldı');
    assert.equal(pinned.sizeKb, 0, 'boyutsuz satır sıfır değil');
    const quiet = byName.get('Sessiz App');
    assert.equal(quiet.kind, 'msi', 'sessiz MSI satırı msi değil');

    assert.equal(installed.isoDate('20240115'), '2024-01-15', 'isoDate doğru tarihi çevirmedi');
    assert.equal(installed.isoDate(' 20240115 '), '2024-01-15', 'isoDate boşluk kırpmadı');
    assert.equal(installed.isoDate('20241301'), '', 'isoDate ay 13 kabul etti');
    assert.equal(installed.isoDate('20240132'), '', 'isoDate gün 32 kabul etti');
    assert.equal(installed.isoDate('2024-01-15'), '', 'isoDate tireli tarihi kabul etti');
    assert.equal(installed.isoDate(null), '', 'isoDate null kabul etti');

    const refById = new Map(refs.map((ref) => [ref.id, ref]));
    const msiRef = refById.get(novus.id);
    const quietRef = refById.get(quiet.id);
    const exeRef = refById.get(exe.id);
    assert.equal(msiRef.key, 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\NovusTest', 'başvuru kayıt anahtarını taşımıyor');
    assert.equal(installed.uninstallCommand(msiRef), 'MsiExec.exe /x{App}', 'MSI /I → /x çevrilmedi');
    assert.equal(installed.uninstallCommand(msiRef, true), 'MsiExec.exe /x{App}', 'sessiz tercih boş komutta düşmedi');
    assert.equal(installed.uninstallCommand(quietRef), 'MsiExec.exe /X{Quiet} /qn', 'sessiz komut olduğu gibi kalmadı');
    assert.equal(installed.uninstallCommand(quietRef, true), 'MsiExec.exe /X{Quiet} /qn', 'sessiz tercih /x komutunu değiştirdi');
    assert.equal(installed.uninstallCommand(exeRef), 'C:\\Program Files\\Duz\\uninst.exe', 'exe komutu değiştirildi');
    assert.equal(installed.uninstallCommand({ cmd: '', quiet: '' }), '', 'boş komut boş dönmedi');
    assert.equal(installed.uninstallCommand(null), '', 'null başvuru boş dönmedi');

    assert.equal((await installed.uninstall({ id: '', confirm: true })).error, lang.t('ins.missing'), 'boş kimlik kaldırma kapısından geçti');
    assert.equal((await installed.uninstall({ id: msiRef.id, confirm: false })).error, lang.t('ins.confirmRequired'), 'onaysız kaldırma kapısı açık');
  });

  /* 1.3.0: bağlantı noktaları. Saf normalleştirici geçici TCP durumlarını eler, UDP'yi dinleyici
     sayar, adres/port/pid alanlarını sınırlar ve dinlenenleri port sırasıyla başa alır. */
  await check('port rows drop transient states, normalise udp and sort listeners first', () => {
    const rows = ports.normalizeRows([
      { proto: 'tcp', local: '127.0.0.1', port: 9222, remote: '127.0.0.1', rport: 55000, state: 'Established', pid: 4242, name: 'chrome.exe' },
      { proto: 'tcp', local: '0.0.0.0', port: 135, remote: '0.0.0.0', rport: 0, state: 'Listen', pid: 900, name: 'svchost.exe' },
      { proto: 'tcp', local: '10.0.0.5', port: 50000, remote: '10.0.0.6', rport: 443, state: 'TimeWait', pid: 111, name: 'app.exe' },
      { proto: 'udp', local: '::', port: 5353, remote: '', rport: 0, state: 'Listen', pid: 3210, name: 'svchost.exe' },
      { proto: 'tcp', local: '', port: 99999, state: 'listen', pid: -7, name: '' },
      null,
      'bozuk',
    ]);
    assert.equal(rows.length, 4, 'geçici durum ya da bozuk satır listede kaldı');
    assert.deepEqual(rows.map((row) => `${row.state}:${row.port}`), ['listen:135', 'listen:5353', 'listen:65535', 'established:9222'], 'sıralama ya da süzgeç yanlış');

    const est = rows.find((row) => row.state === 'established');
    assert.equal(est.proto, 'tcp', 'kurulu bağlantı proto yanlış');
    assert.equal(est.name, 'chrome', '.exe uzantısı addan düşmedi');
    assert.equal(est.pid, 4242, 'kurulu bağlantı pid yanlış');
    assert.equal(est.remote, '127.0.0.1', 'uzak adres düşmedi');
    assert.equal(est.rport, 55000, 'uzak port düşmedi');
    assert.equal(est.id, 'tcp:127.0.0.1:9222:127.0.0.1:55000:established:4242', 'kurulu bağlantı kimliği yanlış');

    const listener = rows.find((row) => row.state === 'listen' && row.port === 135);
    assert.equal(listener.remote, '', 'dinleyicide uzak adres kaldı');
    assert.equal(listener.rport, 0, 'dinleyicide uzak port kaldı');
    assert.equal(listener.name, 'svchost', 'dinleyici süreç adı yanlış');
    assert.equal(listener.id, 'tcp:0.0.0.0:135:*:0:listen:900', 'dinleyici kimliği yanlış');

    const udp = rows.find((row) => row.proto === 'udp');
    assert.equal(udp.state, 'listen', 'UDP dinleyici sayılmadı');
    assert.equal(udp.local, '::', 'UDP yerel adres kırpıldı');
    assert.equal(udp.remote, '', 'UDP uzak adres taşıyor');
    assert.equal(udp.rport, 0, 'UDP uzak port taşıyor');

    const wild = rows.find((row) => row.port === 65535);
    assert.equal(wild.local, '0.0.0.0', 'boş yerel adres varsayılana dönmedi');
    assert.equal(wild.pid, 0, 'negatif pid sıfırlanmadı');
    assert.equal(wild.name, '', 'boş süreç adı değişti');
    assert.equal(wild.state, 'listen', 'küçük harfli listen tanınmadı');

    const single = ports.normalizeRows({ proto: 'tcp', local: '127.0.0.1', port: 8080, state: 'listen', pid: 12, name: 'node.exe' });
    assert.equal(single.length, 1, 'tek satır diziye sarılmadı');
    assert.equal(single[0].name, 'node', 'tek satırda süreç adı yanlış');
    assert.equal(single[0].id, 'tcp:127.0.0.1:8080:*:0:listen:12', 'tek satır kimliği yanlış');
    assert.deepEqual(ports.normalizeRows(null), [], 'null satır üretti');
    assert.deepEqual(ports.normalizeRows([]), [], 'boş liste satır üretti');
  });

  /* 1.3.0: Defender hızlı tarama. Ayrıştırıcılar ve günlük satırı saf sınanır; `quickScan` yalnızca
     onay kapısından sınanır ki self test gerçek bir tarama başlatmasın. `diffOf` Defender satırını
     katmanlı taramalardan ayıklar. */
  await check('defender sentinel and exit parsing, log entry shape and diff skip', async () => {
    assert.deepEqual(defender.parseSentinel('NOVUS:OK:0'), { state: 'ok', threats: 0 }, 'temiz işaret okunmadı');
    assert.deepEqual(defender.parseSentinel('önemsiz\nNOVUS:OK:2\n'), { state: 'ok', threats: 2 }, 'çok satırlı işaret okunmadı');
    assert.deepEqual(defender.parseSentinel('NOVUS:OK:-1'), { state: 'ok', threats: null }, 'negatif sayı null olmadı');
    assert.deepEqual(defender.parseSentinel('NOVUS:OK:abc'), { state: 'ok', threats: null }, 'sayı olmayan değer null olmadı');
    assert.deepEqual(defender.parseSentinel('NOVUS:NO_CMD'), { state: 'nocmd' }, 'komut yok işareti okunmadı');
    assert.deepEqual(defender.parseSentinel('NOVUS:ERR:  Erişim reddedildi  '), { state: 'error', message: 'Erişim reddedildi' }, 'hata işareti temizlenmedi');
    assert.deepEqual(defender.parseSentinel('NOVUS:NO_CMD\nson çıktı\nNOVUS:OK:1'), { state: 'ok', threats: 1 }, 'son işaret satırı seçilmedi');
    assert.deepEqual(defender.parseSentinel('hiçbir işaret yok'), { state: 'none' }, 'işaretsiz çıktı none değil');

    assert.deepEqual(defender.interpretMpCmdRun({ timedOut: true }), { error: lang.t('def.timeout') }, 'zaman aşımı eşlenmedi');
    assert.deepEqual(defender.interpretMpCmdRun({ missing: true }), { error: lang.t('def.unavailable') }, 'eksik araç eşlenmedi');
    assert.deepEqual(defender.interpretMpCmdRun({ code: 0, stdout: '', stderr: '' }), { verdict: 'clean', threats: 0 }, 'çıkış 0 temiz değil');
    assert.deepEqual(defender.interpretMpCmdRun({ code: 2, stdout: '', stderr: '' }), { verdict: 'risk', threats: null }, 'çıkış 2 risk değil');
    assert.deepEqual(defender.interpretMpCmdRun({ code: 5, stderr: '\n  Hizmet kapalı  \nbaşka satır', stdout: '' }), { error: lang.t('def.failed', { reason: 'Hizmet kapalı' }) }, 'hata nedeni ilk satırdan gelmedi');
    assert.deepEqual(defender.interpretMpCmdRun({ code: 7, stderr: '', stdout: '' }), { error: lang.t('def.failed', { reason: 'exit 7' }) }, 'boş hata çıkış koduyla yazılmadı');

    const at = 1700000000000;
    const clean = defender.buildEntry({ at, durationMs: 1200, verdict: 'clean', threats: 0, via: 'powershell' });
    assert.deepEqual(clean, {
      id: 'defender-' + at,
      kind: 'defender',
      via: 'powershell',
      at,
      durationMs: 1200,
      threats: 0,
      verdict: 'clean',
      deep: false,
      partial: false,
      ignored: 0,
      layers: [{ id: 'defender', status: 'done', ms: 1200, count: 0, error: null, counts: {} }],
      findings: [],
      counts: { total: 0, high: 0, medium: 0, low: 0, info: 0 },
    }, 'temiz Defender satırı beklenen biçimde değil');
    const risk = defender.buildEntry({ at: at + 1000, durationMs: 800, verdict: 'risk', threats: 3, via: 'mpcmdrun' });
    assert.equal(risk.verdict, 'risk', 'risk kararı düşmedi');
    assert.equal(risk.via, 'mpcmdrun', 'MpCmdRun yolu yazılmadı');
    assert.equal(risk.threats, 3, 'tehdit sayısı taşınmadı');
    assert.equal(risk.layers[0].count, 3, 'katman sayısı tehdit sayısı değil');
    assert.equal(risk.counts.total, 3, 'toplam tehdit sayısı yanlış');
    assert.equal(risk.counts.high, 3, 'yüksek tehdit sayısı yanlış');
    assert.equal(risk.id, 'defender-' + (at + 1000), 'risk satırı kimliği yanlış');
    const caution = defender.buildEntry({ at: at + 2000, durationMs: 900, verdict: 'caution', threats: null, via: 'bilinmeyen' });
    assert.equal(caution.verdict, 'caution', 'temkinli karar düşmedi');
    assert.equal(caution.via, 'powershell', 'bilinmeyen yol powershell sayılmadı');
    assert.equal(caution.threats, null, 'bilinmeyen tehdit null olmadı');
    assert.equal(caution.counts.total, 0, 'bilinmeyen tehdit sıfır sayılmadı');
    assert.equal(caution.layers[0].count, 0, 'bilinmeyen tehdit katmana yazıldı');

    const scan = (id, whenMs) => ({
      id,
      at: whenMs,
      kind: 'scan',
      layers: [{ id: 'recent', status: 'done', ms: 10, count: 0, error: null, counts: {} }],
      findings: [],
      counts: { total: 0, high: 0, medium: 0, low: 0, info: 0 },
    });
    const older = scan('scan-old', at - 2000);
    const newer = scan('scan-new', at);
    const skipped = security.diffOf([newer, risk, older]);
    assert.deepEqual(skipped, security.diffOf([newer, older]), 'diffOf Defender satırını ayıklamadı');
    assert.equal(skipped.comparable, true, 'katmanlı geçmiş karşılaştırılabilir değil');
    assert.equal(skipped.latestId, 'scan-new', 'en yeni tarama kimliği yanlış');
    assert.equal(skipped.previousId, 'scan-old', 'önceki tarama kimliği yanlış');
    assert.deepEqual(skipped.layers, ['recent'], 'ortak katman listesi yanlış');
    assert.equal(security.diffReports(risk, newer).comparable, false, 'Defender satırı katmanlı sanıldı');
    assert.equal(security.diffOf([risk]).comparable, false, 'tek Defender satırı karşılaştırılabilir sayıldı');

    const gate = await defender.quickScan({});
    assert.equal(gate.error, lang.t('def.needConfirm'), 'onaysız hızlı tarama kapısı açık');
    assert.equal(gate.ok, undefined, 'onaysız hızlı tarama başladı');
  });

  /* 1.3.0: içe aktarılan reklam listelerini yenileme. Her çağrı diskten okur: ilk çağrı değişmedi
     der, dosya büyüyünce kural hemen yürürlüğe girer, dosya silinince satır kayıp işaretlenir ama
     ayarlardan düşmez ve kuralı yürürlükten kalkar. */
  await check('adblock refreshLists re-reads imports, reports changes and missing files', () => {
    const saved = JSON.parse(JSON.stringify(store.get().adBlock ?? {}));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novus-adrefresh-'));
    const file = path.join(dir, 'custom.txt');
    try {
      fs.writeFileSync(file, '||ads.novus-adrefresh.invalid^\n', 'utf8');
      store.update((data) => { data.adBlock = { ...saved, enabled: true, custom: [], lists: [], allowlist: [] }; });
      adblock.reload();
      const imported = adblock.importList(file);
      assert.equal(imported.ok, true, `liste içe aktarılamadı: ${JSON.stringify(imported)}`);
      assert.equal(imported.listFiles.length, 1, 'içe aktarılan liste durumda yok');

      const first = adblock.refreshLists();
      assert.equal(first.ok, true, 'yenileme başarısız');
      /* `total` is the blocked-request tally every status response carries; the list count has
         its own field so the card's blocked counter and the refresh report cannot collide. */
      assert.equal(first.listTotal, 1, 'yenileme liste sayısı yanlış');
      assert.equal(first.refreshed, 1, 'yenilenen liste sayılmadı');
      assert.equal(first.changed, 0, 'değişmeyen dosya değişti sayıldı');
      assert.equal(first.missing, 0, 'var olan dosya kayıp sayıldı');
      assert.equal(first.lists[0].name, 'custom.txt', 'satır adı dosya adı değil');
      assert.equal(first.lists[0].ok, true, 'satır başarısız');
      assert.equal(first.lists[0].changed, false, 'ilk yenilemede değişti dendi');
      assert.ok(first.lists[0].lines >= 1 && first.lists[0].bytes > 0, 'satır boyutu okunmadı');
      assert.equal(adblock.test('https://ads.novus-adrefresh.invalid/banner.js').blocked, true, 'içe aktarılan kural engellemedi');

      fs.appendFileSync(file, '||track.novus-adrefresh.invalid^\n', 'utf8');
      const second = adblock.refreshLists();
      assert.equal(second.refreshed, 1, 'değişen dosya yenilenmedi');
      assert.equal(second.changed, 1, 'değişen dosya sayılmadı');
      assert.equal(second.missing, 0, 'değişen dosya kayıp sayıldı');
      assert.equal(second.lists[0].changed, true, 'satır değişimi bildirmedi');
      assert.equal(adblock.test('https://track.novus-adrefresh.invalid/p.js').blocked, true, 'yeni kural devreye girmedi');

      const third = adblock.refreshLists();
      assert.equal(third.changed, 0, 'ikinci yenileme hâlâ değişti diyor');
      assert.equal(third.refreshed, 1, 'ikinci yenileme dosyayı yitirdi');

      fs.rmSync(file);
      const gone = adblock.refreshLists();
      assert.equal(gone.missing, 1, 'silinen dosya kayıp sayılmadı');
      assert.equal(gone.refreshed, 0, 'silinen dosya yenilendi sayıldı');
      assert.equal(gone.changed, 0, 'silinen dosya değişti sayıldı');
      assert.equal(gone.lists[0].ok, false, 'silinen dosya satırı başarılı');
      assert.equal(adblock.status().listFiles.length, 1, 'kayıp liste ayarlardan düştü');
      assert.equal(adblock.test('https://ads.novus-adrefresh.invalid/banner.js').blocked, false, 'silinen listenin kuralı hâlâ yürürlükte');
      assert.equal(adblock.test('https://track.novus-adrefresh.invalid/p.js').blocked, false, 'silinen listenin ikinci kuralı yürürlükte');
    } finally {
      store.update((data) => { data.adBlock = saved; });
      adblock.reload();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  if (probe) {
    await check('every route renders its page', async () => {
      const result = await probe(`(async () => {
        const pages = ['hub', 'browser', 'search', 'stream', 'boost', 'repair', 'disk', 'launcher', 'icons', 'settings'];
        const view = () => document.querySelector('[data-view]')?.getAttribute('data-view') ?? null;
        for (const p of pages) {
          location.hash = '#/' + p;
          // 0.9.0 made the pages heavier (update/language cards), and the last route in the list
          // was starting to miss a 3 s budget on a cold renderer. The assertion is unchanged.
          const deadline = Date.now() + 8000;
          while (view() !== p && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 120));
          }
          if (view() !== p) return { ok: false, at: p, got: view() };
        }
        location.hash = '#/hub';
        return { ok: true, count: pages.length };
      })()`);
      assert.ok(result?.ok, `rota kontrolü${result?.at ? ` ${result.at} sayfasında` : ''} başarısız (got: ${result?.got ?? 'yok'})`);
    });

    await check('sidebar and command strip are rendered', async () => {
      const result = await probe(`({
        nav: document.querySelectorAll('[data-nav]').length,
        omni: Boolean(document.querySelector('[data-omni]')),
      })`);
      /* 1.1.0 (madde 7): the Onar page joined the rail, so the strip has ten routes now. */
      assert.equal(result?.nav, 10, 'sidebar rotaları eksik');
      assert.ok(result?.omni, 'arama çubuğu yok');
    });

    /* 0.7.0 + 0.8.0: the feature cards must actually mount on their pages.
       1.1.0 (madde 7): the four cards that *do* something moved out of Performans into Onar, and the
       panel that stayed must show that it has nothing to click. */
    await check('feature cards render on their pages', async () => {
      const result = await probe(`(async () => {
        const need = {
          boost: ['[data-net-card]', '[data-gpu-card]', '[data-info-panel]'],
          repair: ['[data-repair-card]', '[data-junk-card]', '[data-startup-card]', '[data-game-boost]', '[data-proc-list]', '[data-weekly-card]', '[data-profile-detect]'],
          disk: ['[data-health-card]'],
          launcher: ['[data-games-card]'],
          settings: ['[data-backup-card]', '[data-report-export]', '[data-tray-card]'],
          browser: ['[data-tab-fullscreen]'],
        };
        const view = () => document.querySelector('[data-view]')?.getAttribute('data-view');
        for (const [p, sels] of Object.entries(need)) {
          location.hash = '#/' + p;
          const deadline = Date.now() + 3500;
          while (view() !== p && Date.now() < deadline) await new Promise((r) => setTimeout(r, 120));
          await new Promise((r) => setTimeout(r, 500));
          for (const sel of sels) if (!document.querySelector(sel)) return { ok: false, at: p, sel };
        }
        location.hash = '#/hub';
        return { ok: true };
      })()`);
      assert.ok(result?.ok, `işlev kartı görünmedi${result?.at ? ` (${result.at}: ${result.sel})` : ''}`);
    });

    /*
      Browser fullscreen end to end. The window really goes native-fullscreen here and is
      restored at the end of the probe. This is the check that catches the state never
      reaching the shell: Electron flips isFullScreen() without emitting enter-fullscreen on
      this build, so a button that only moves the window would otherwise pass unnoticed.
    */
    await check('browser fullscreen hides the shell and keeps the tab strip', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 4000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 100)); }
          return false;
        };
        const shell = () => document.querySelector('[data-page]');
        const fs = () => shell()?.dataset.fullscreen === '1';
        const toggle = () => document.querySelector('[data-tab-fullscreen]');
        location.hash = '#/browser';
        if (!await wait(() => toggle())) return { ok: false, reason: 'tam ekran düğmesi yok' };
        if (fs()) return { ok: false, reason: 'açılışta zaten tam ekranda' };
        const navBefore = document.querySelectorAll('[data-nav]').length;
        // Attachment can only be observed on a real page; keep the sandbox tab ours.
        let madeTab = null;
        try {
          if (!(await window.novus.tabs.list())?.tabs?.length) {
            madeTab = (await window.novus.tabs.create('about:blank'))?.id ?? null;
            if (!await wait(async () => (await window.novus.tabs.list())?.attached === true, 2500)) {
              return { ok: false, reason: 'gömülü sekme bağlanmadı' };
            }
          }
          toggle().click();
          if (!await wait(fs)) return { ok: false, reason: 'tam ekran kabuğa ulaşmadı' };
          if (document.querySelectorAll('[data-nav]').length !== 0) return { ok: false, reason: 'kenar çubuğu gizlenmedi' };
          if (!document.querySelector('[data-sidebar-peek]')) return { ok: false, reason: 'kenar çubuğu gizleme düğmesi yok' };
          // The tab toolbar (structure select + address row) must survive the fullscreen.
          if (!document.querySelector('[data-tab-layout]')) return { ok: false, reason: 'sekme şeridi tam ekran dışında kaldı' };
          document.querySelector('[data-sidebar-peek]').click();
          if (!await wait(() => document.querySelector('[data-fullscreen-peek]'))) return { ok: false, reason: 'gizli kenar çubuğu açılmıyor' };
          if (document.querySelectorAll('[data-nav]').length !== navBefore) return { ok: false, reason: 'gizli kenar çubuğunda rotalar eksik' };
          // The rail is DOM: unless the native page is detached it composites on top of it.
          if (!await wait(async () => (await window.novus.tabs.list())?.attached === false, 1500)) {
            return { ok: false, reason: 'gizli kenar çubuğu gömülü sayfanın altında kaldı' };
          }
          document.querySelector('[data-fullscreen-peek-backdrop]').click();
          if (!await wait(() => !document.querySelector('[data-fullscreen-peek]'))) return { ok: false, reason: 'gizli kenar çubuğu kapanmıyor' };
          if (!await wait(async () => (await window.novus.tabs.list())?.attached === true, 1500)) {
            return { ok: false, reason: 'gömülü sayfa geri bağlanmadı' };
          }
        } finally {
          if (fs()) { toggle()?.click(); await wait(() => !fs(), 3000); }
          if (madeTab) await window.novus.tabs.close(madeTab);
        }
        if (fs()) return { ok: false, reason: 'tam ekrandan çıkılmadı' };
        if (!await wait(() => document.querySelectorAll('[data-nav]').length === navBefore)) return { ok: false, reason: 'kenar çubuğu geri gelmedi' };
        return { ok: true, navBefore };
      })()`);
      assert.ok(result?.ok, `tam ekran doğrulanamadı: ${JSON.stringify(result)}`);
      assert.equal(result?.navBefore, 10, 'tam ekran öncesi rotalar eksik');
    });

    /* The bug the user reported: the palette fell out of the centre into the page
       flow, because Radix merged the centring classes onto the animated panel.
       This measures the real box instead of trusting the class list. */
    await check('command palette opens centred, filters and highlights', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 3500) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        // A dialog left open would hide the shell from every later check.
        const close = () => document.querySelector('[data-palette-input]')?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
        location.hash = '#/hub';
        if (!await wait(() => document.querySelector('[data-view="hub"]'))) return { ok: false, reason: 'hub çizilmedi' };
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
        if (!await wait(() => document.querySelector('[data-palette-input]'))) return { ok: false, reason: 'palet açılmadı' };
        let verdict;
        try {
          const input = document.querySelector('[data-palette-input]');
          const panel = input.closest('[role="dialog"]');
          if (!panel) {
            verdict = { ok: false, reason: 'dialog rolü yok' };
          } else {
            const box = panel.getBoundingClientRect();
            const offX = Math.abs(box.left + box.width / 2 - innerWidth / 2);
            const offY = Math.abs(box.top + box.height / 2 - innerHeight / 2);
            if (offX > innerWidth * 0.12) verdict = { ok: false, reason: 'yatay merkezden ' + Math.round(offX) + 'px sapıyor' };
            else if (offY > innerHeight * 0.12) verdict = { ok: false, reason: 'dikey merkezden ' + Math.round(offY) + 'px sapıyor' };
            else if (box.width < 320 || box.height < 200) verdict = { ok: false, reason: 'panel çok küçük' };
            else {
              const all = document.querySelectorAll('[data-palette-item]').length;
              // A real React controlled input only reacts to the native value setter.
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
              setter.call(input, 'tema');
              input.dispatchEvent(new Event('input', { bubbles: true }));
              if (!await wait(() => document.querySelectorAll('[data-palette-item]').length < all)) {
                verdict = { ok: false, reason: 'sorgu listeyi daraltmadı (' + all + '→' + document.querySelectorAll('[data-palette-item]').length + ')' };
              } else {
                const rows = [...document.querySelectorAll('[data-palette-item]')];
                const last = rows[rows.length - 1];
                verdict = {
                  ok: all > 5 && Boolean(last) && last.getBoundingClientRect().bottom <= box.bottom + 1,
                  all,
                  rows: rows.length,
                  marked: rows.some((row) => row.querySelector('mark')),
                  reason: last ? null : 'satır çizilmedi',
                };
              }
            }
          }
        } finally {
          close();
          await wait(() => !document.querySelector('[data-palette-input]'), 1500);
          location.hash = '#/hub';
          await wait(() => document.querySelector('[data-view="hub"]'), 1500);
        }
        return verdict;
      })()`);
      assert.ok(result?.ok, `komut paleti doğrulanamadı: ${JSON.stringify(result)}`);
      assert.ok(result?.marked, 'eşleşen harfler vurgulanmıyor');
    });

    await check('all five tab structures render and persist', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 3500) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        const ids = ['pills', 'chrome', 'compact', 'vertical', 'switcher'];
        const seen = [];
        for (const id of ids) {
          location.hash = '#/settings';
          if (!await wait(() => document.querySelector('[data-tablayout="' + id + '"]'))) return { ok: false, at: id, reason: 'ayar kartı çizilmedi' };
          document.querySelector('[data-tablayout="' + id + '"]').click();
          location.hash = '#/browser';
          if (!await wait(() => document.querySelector('[data-view="browser"] [data-tab-layout="' + id + '"]'))) {
            return { ok: false, at: id, reason: 'şerit çizilmedi: ' + (document.querySelector('[data-tab-layout]')?.getAttribute('data-tab-layout') ?? 'yok') };
          }
          seen.push(document.querySelector('[data-tab-layout]').getAttribute('data-tab-layout'));
        }
        // Leave the user's store on the shipped default again.
        location.hash = '#/settings';
        await wait(() => document.querySelector('[data-tablayout="pills"]'));
        document.querySelector('[data-tablayout="pills"]')?.click();
        location.hash = '#/hub';
        return { ok: seen.join(',') === ids.join(','), seen };
      })()`);
      assert.ok(result?.ok, `sekme yapıları doğrulanamadı: ${JSON.stringify(result)}`);
    });

    await check('sidebar collapse, hub view and shortcut list are wired', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 3000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        location.hash = '#/hub';
        if (!await wait(() => document.querySelector('[data-sidebar]'))) return { ok: false, reason: 'kenar çubuğu yok' };
        const wide = Math.round(document.querySelector('[data-sidebar]').getBoundingClientRect().width);
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', altKey: true, bubbles: true }));
        if (!await wait(() => document.querySelector('[data-sidebar="collapsed"]'))) return { ok: false, reason: 'Alt+B daraltmadı' };
        // The pixel width is animated, so assert on the DOM the collapse switches:
        // the expand affordance appears and every route is still reachable.
        // The button is read through its marker — its aria-label is copy.
        if (!document.querySelector('[data-sidebar-expand]')) return { ok: false, reason: 'genişletme düğmesi yok' };
        if (document.querySelectorAll('[data-nav]').length !== 10) return { ok: false, reason: 'daraltınca rotalar kayboldu' };
        if (document.querySelectorAll('[role="tooltip"]').length > 0) return { ok: false, reason: 'tooltip erken açıldı' };
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', altKey: true, bubbles: true }));
        if (!await wait(() => document.querySelector('[data-sidebar="expanded"]'))) return { ok: false, reason: 'Alt+B geri açmadı' };
        // The route swap is animated, so wait for the hub page itself before reading
        // its state — otherwise "before" is undefined and the assertion inverts.
        if (!await wait(() => document.querySelector('[data-hub-view]'))) return { ok: false, reason: 'hub görünüm işareti yok' };
        const before = document.querySelector('[data-hub-view]').getAttribute('data-hub-view');
        const other = before === 'grid' ? 'list' : 'grid';
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true }));
        if (!await wait(() => document.querySelector('[data-hub-view="' + other + '"]'))) {
          return { ok: false, reason: 'V görünümü değiştirmedi', before, now: document.querySelector('[data-hub-view]')?.getAttribute('data-hub-view') };
        }
        // The segmented control has to drive the same setting back. Read through the
        // stable mode marker — the button's label is copy and changes with the language.
        // Clicking the *inactive* half is the point: the active one is a no-op by design.
        document.querySelector('[data-hub-mode="' + before + '"]')?.click();
        if (!await wait(() => document.querySelector('[data-hub-view="' + before + '"]'))) {
          return { ok: false, reason: 'görünüm düğmesi geri almadı' };
        }
        location.hash = '#/settings';
        if (!await wait(() => document.querySelectorAll('[data-shortcut]').length >= 10)) return { ok: false, reason: 'kısayol listesi eksik' };
        location.hash = '#/hub';
        return { ok: true, wide };
      })()`);
      assert.ok(result?.ok, `kullanım kolaylığı kontrolleri başarısız: ${JSON.stringify(result)} (sidebarCollapsed=${store.get().settings.sidebarCollapsed})`);
    });

    /*
      1.1.0: Tasarım Stüdyosu the way the user meets it. The card has to list the whole token table, and a
      single interaction has to reach <html> in the same frame — a switch for the attribute, a slider for
      the custom property, a colour field for the palette — then "hepsini sıfırla" must undo the paint as
      well as the fields. Only markers are read; every word in this card is translated copy.
    */
    await check('design studio card edits the document and persists', async () => {
      const ioDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novus-design-'));
      const exportPath = path.join(ioDir, 'export.json');
      const importPath = path.join(ioDir, 'import.json');
      const badPath = path.join(ioDir, 'bad.json');
      fs.writeFileSync(importPath, JSON.stringify({ format: 'novus-design', version: 1, design: { accent: '#22c55e', radius: 1, bogus: 42 } }), 'utf8');
      fs.writeFileSync(badPath, 'not json', 'utf8');
      try {
      const seen = await probe(`(async () => {
        const exportPath = ${JSON.stringify(exportPath)};
        const importPath = ${JSON.stringify(importPath)};
        const badPath = ${JSON.stringify(badPath)};
        const wait = async (fn, ms = 9000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
          return false;
        };
        const root = document.documentElement;
        const setValue = (el, value) => {
          Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, String(value));
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        location.hash = '#/settings';
        if (!await wait(() => document.querySelector('[data-design-card]'))) return { ok: false, reason: 'stüdyo kartı hiç yok' };
        if (!await wait(() => document.querySelectorAll('[data-design-preset]').length >= 4)) return { ok: false, reason: 'hazır profiller gelmedi' };
        const presetIds = [...document.querySelectorAll('[data-design-preset]')].map((el) => el.getAttribute('data-design-preset'));
        if (!presetIds.includes('midnight')) return { ok: false, reason: 'profil listesinde midnight yok', presetIds };
        const ioButtons = Boolean(document.querySelector('[data-design-export]')) && Boolean(document.querySelector('[data-design-import]'));
        if (!ioButtons) return { ok: false, reason: 'dışa/içe aktarma düğmeleri yok' };
        /* 1.2.0: clicking a preset replaces the whole design map, not one token. */
        document.querySelector('[data-design-preset="midnight"]').click();
        if (!await wait(() => root.style.getPropertyValue('--ds-primary') === '#8ea2ff'
          && root.style.getPropertyValue('--ds-radius') === '0.55rem'
          && document.querySelector('[data-design-preset="midnight"]')?.getAttribute('data-design-preset-active') === '1')) {
          return {
            ok: false, reason: 'gece yarısı profili uygulanmadı',
            primary: root.style.getPropertyValue('--ds-primary'), radius: root.style.getPropertyValue('--ds-radius'),
            active: document.querySelector('[data-design-preset="midnight"]')?.getAttribute('data-design-preset-active'),
          };
        }
        const chips = [...document.querySelectorAll('[data-design-group]')];
        const total = chips.reduce((sum, chip) => sum + (Number(chip.querySelector('span')?.textContent) || 0), 0);
        if (!document.querySelector('[data-design-search]')) return { ok: false, reason: 'arama alanı yok' };

        chips.find((chip) => chip.getAttribute('data-design-group') === 'motion')?.click();
        if (!await wait(() => document.querySelector('[data-design-switch="motionOff"]'))) return { ok: false, reason: 'hareket grubu açılmadı' };
        document.querySelector('[data-design-switch="motionOff"]')?.click();
        if (!await wait(() => root.getAttribute('data-anim') === 'off')) return { ok: false, reason: 'anahtar belgeye işlenmedi' };

        chips.find((chip) => chip.getAttribute('data-design-group') === 'shape')?.click();
        if (!await wait(() => document.querySelector('[data-design-range="radius"]'))) return { ok: false, reason: 'şekil grubu açılmadı' };
        setValue(document.querySelector('[data-design-range="radius"]'), 1);
        if (!await wait(() => root.style.getPropertyValue('--ds-radius') === '1rem')) {
          return { ok: false, reason: 'köşe ayarı değişkene yazılmadı', got: root.style.getPropertyValue('--ds-radius') };
        }

        chips.find((chip) => chip.getAttribute('data-design-group') === 'color')?.click();
        if (!await wait(() => document.querySelector('[data-design-input="accent"]'))) return { ok: false, reason: 'renk grubu açılmadı' };
        setValue(document.querySelector('[data-design-input="accent"]'), '#ffb347');
        if (!await wait(() => root.style.getPropertyValue('--ds-primary') === '#ffb347')) return { ok: false, reason: 'vurgu rengi işlenmedi' };
        const dirty = document.querySelector('[data-design-reset]')?.disabled !== true;
        if (!dirty) return { ok: false, reason: 'değiştirilmişken sıfırlama pasif kaldı' };

        document.querySelector('[data-design-reset]')?.click();
        if (!await wait(() => root.getAttribute('data-anim') === 'on'
          && !root.style.getPropertyValue('--ds-radius')
          && !root.style.getPropertyValue('--ds-primary'))) {
          return { ok: false, reason: 'sıfırlama boyamayı geri almadı', anim: root.getAttribute('data-anim'), radius: root.style.getPropertyValue('--ds-radius') };
        }
        const resting = document.querySelector('[data-design-reset]')?.disabled === true;
        const presetCleared = !document.querySelector('[data-design-preset-active="1"]');
        /* 1.2.0: export/import bridge with explicit paths (no native dialog in the harness). */
        let exp = null;
        const deadline = Date.now() + 4000;
        while (Date.now() < deadline) {
          exp = await window.novus.design.export(exportPath);
          if (exp?.ok && exp.count === 0) break;
          await new Promise((r) => setTimeout(r, 120));
        }
        if (!exp?.ok) return { ok: false, reason: 'köprü dışa aktarmadı', exp };
        const imp = await window.novus.design.import(importPath);
        const bad = await window.novus.design.import(badPath);
        location.hash = '#/hub';
        return {
          ok: true, total, groups: chips.length, resting, presetIds, ioButtons, presetCleared,
          expCount: exp.count, expBytes: exp.bytes, expFormat: exp.format,
          impOk: Boolean(imp?.ok), impCount: imp?.count ?? -1, impRejected: imp?.rejected ?? -1,
          impAccent: imp?.design?.accent ?? '', impRadius: imp?.design?.radius ?? 0,
          badError: bad?.error ?? '',
        };
      })()`);
      assert.ok(seen?.ok, `tasarım stüdyosu kartı: ${JSON.stringify(seen)}`);
      assert.ok(seen.total >= 50, `kart 50 arayüz seçeneğinin altında kaldı: ${seen.total}`);
      assert.ok(seen.groups >= 6, `grup sekmesi sayısı az: ${seen.groups}`);
      assert.equal(seen.resting, true, 'sıfırlamadan sonra düğme aktif kaldı');
      assert.ok(seen.presetIds.includes('midnight') && seen.presetIds.length >= 4, `hazır profiller eksik: ${seen.presetIds?.join(', ')}`);
      assert.equal(seen.ioButtons, true, 'dışa/içe aktarma düğmeleri çizilmedi');
      assert.equal(seen.presetCleared, true, 'sıfırlamadan sonra profil seçili kaldı');
      assert.equal(seen.expCount, 0, `sıfırlanmış stüdyo 0 ayarla dışa aktarılmalı: ${seen.expCount}`);
      assert.ok(seen.expBytes > 100, `dışa aktarılan dosya boş: ${seen.expBytes}`);
      assert.equal(seen.expFormat, design.PROFILE_FORMAT, 'dışa aktarma biçimi yanlış');
      assert.equal(seen.impOk, true, 'geçerli profil köprüden dönmedi');
      assert.equal(seen.impCount, 2, `içe aktarma sayısı: ${seen.impCount}`);
      assert.equal(seen.impRejected, 1, `içe aktarma reddi: ${seen.impRejected}`);
      assert.equal(seen.impAccent, '#22c55e', 'içe aktarılan vurgu rengi gelmedi');
      assert.equal(seen.impRadius, 1, 'içe aktarılan köşe gelmedi');
      assert.ok(seen.badError.length > 0, 'bozuk dosya sessizce kabul edildi');
      const expDoc = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
      assert.equal(expDoc.format, design.PROFILE_FORMAT, 'dışa aktarılan dosyanın biçimi yanlış');
      assert.equal(expDoc.design.textScale, 100, 'dışa aktarılan dosya çözülmüş tabloyu taşımıyor');
      assert.equal(expDoc.design.accent, '', 'sıfırlanan tasarımın rengi dosyada kaldı');
      /* The write is async through the bridge; give it a beat, then the profile has to be clean again. */
      const until = Date.now() + 5000;
      while (Date.now() < until && Object.keys(store.get().settings.design ?? {}).length) {
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      assert.deepEqual(store.get().settings.design ?? {}, {}, 'sıfırlanan stüdyo profilde kaldı');
      } finally {
        fs.rmSync(ioDir, { recursive: true, force: true });
      }
    });

    /*
      1.1.0: reklam engelleyici kartı. The counter is the whole promise of the feature — three tiles that
      carry real numbers — and the master switch has to be a real one: the click lands in the renderer,
      the write lands in main, and the second click puts it back.
    */
    await check('ad blocker card counts and the switch reaches main', async () => {
      const wasEnabled = adblock.status().enabled;
      const first = await probe(`(async () => {
        const wait = async (fn, ms = 9000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
          return false;
        };
        location.hash = '#/settings';
        if (!await wait(() => document.querySelector('[data-adblock-card]'))) return { ok: false, reason: 'kart yok' };
        const counts = document.querySelectorAll('[data-adblock-count]').length;
        if (counts < 3) return { ok: false, reason: 'sayaç kutuları eksik', counts };
        const words = document.querySelector('[data-adblock-card]')?.innerText ?? '';
        if (!/[0-9]/.test(words)) return { ok: false, reason: 'sayaçta rakam yok' };
        if (!document.querySelector('[data-adblock-rule]') || !document.querySelector('[data-adblock-add]')) return { ok: false, reason: 'kural kutusu yok' };
        if (!document.querySelector('[data-adblock-import]') || !document.querySelector('[data-adblock-test]')) return { ok: false, reason: 'liste ve deneme düğmeleri yok' };
        const top = document.querySelector('[data-adblock-top]') || document.querySelector('[data-adblock-top-empty]');
        if (!top) return { ok: false, reason: 'en çok engellenen bölümü yok' };
        const toggle = document.querySelector('[data-adblock-toggle] [role="switch"]');
        if (!toggle) return { ok: false, reason: 'anahtar bulunamadı' };
        const state = toggle.getAttribute('data-state');
        toggle.click();
        if (!await wait(() => document.querySelector('[data-adblock-toggle] [role="switch"]')?.getAttribute('data-state') !== state)) {
          return { ok: false, reason: 'anahtar arayüzde değişmedi' };
        }
        return { ok: true, counts, state, digits: /[0-9]/.test(words) };
      })()`);
      assert.ok(first?.ok, `reklam engelleyici kartı: ${JSON.stringify(first)}`);
      /* The card wrote through the bridge: main has to disagree with what it said at boot. */
      const until = Date.now() + 5000;
      while (Date.now() < until && adblock.status().enabled === wasEnabled) {
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      assert.equal(adblock.status().enabled, !wasEnabled, 'anahtar main tarafa ulaşmadı');
      const second = await probe(`(async () => {
        const wait = async (fn, ms = 9000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
          return false;
        };
        /* The switch lives in a card that re-reads main every few seconds, so the live node is
           queried again instead of trusting the one the first probe clicked. */
        const live = () => document.querySelector('[data-adblock-toggle] [role="switch"]');
        location.hash = '#/settings';
        if (!await wait(() => live())) return { ok: false, reason: 'kart yeniden çizilmedi: ' + location.hash };
        if (live().getAttribute('data-state') !== '${first.state}') live().click();
        if (!await wait(() => live()?.getAttribute('data-state') === '${first.state}')) return { ok: false, reason: 'anahtar geri alınmadı' };
        location.hash = '#/hub';
        return { ok: true };
      })()`);
      assert.ok(second?.ok, `anahtar geri alınamadı: ${JSON.stringify(second)}`);
      assert.equal(adblock.status().enabled, wasEnabled, 'main taraf eski halinde değil');
    });
  }

  if (tabs) {
    await check('embedded tabs lifecycle', async () => {
      const first = tabs.createTab('about:blank');
      const second = tabs.createTab('about:blank');
      assert.ok(first?.id && second?.id, 'tab creation failed');
      assert.equal(tabs.snapshot().tabs.length, 2);

      tabs.setBounds({ x: 20, y: 120, width: 800, height: 500 });
      tabs.activate(first.id);
      assert.equal(tabs.snapshot().activeId, first.id);

      tabs.navigate('about:blank#x', first.id);
      let navigated = '';
      for (let i = 0; i < 20 && navigated !== 'about:blank#x'; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        navigated = tabs.activeUrl();
      }
      assert.equal(navigated, 'about:blank#x');

      tabs.close(first.id);
      const snap = tabs.snapshot();
      assert.equal(snap.tabs.length, 1);
      assert.equal(snap.activeId, second.id, 'closing the active tab should focus the neighbour');
      tabs.detach();
      tabs.reattach();
      tabs.disposeAll();
      assert.equal(tabs.snapshot().tabs.length, 0);
    });

    /*
      1.1.0 bug fix: a tab opens on the address assigned to it. Nothing belonging to the visible tab
      may leak into a new one, `activate:false` really means background, an assigned title reaches the
      strip, and a bare host becomes a loadable URL instead of text `loadURL` refuses.
    */
    await check('a new tab opens on its own assigned address', () => {
      tabs.disposeAll();
      const first = tabs.createTab('https://novus.invalid/birinci');
      const second = tabs.createTab('https://novus.invalid/ikinci', { activate: false, title: 'İkinci' });
      assert.ok(first?.id && second?.id, 'sekme açılamadı');
      const snap = tabs.snapshot();
      const urlOf = (id) => snap.tabs.find((tab) => tab.id === id)?.url;
      assert.equal(urlOf(first.id), 'https://novus.invalid/birinci', 'görünen sekmenin adresi değişti');
      assert.equal(urlOf(second.id), 'https://novus.invalid/ikinci', 'yeni sekme kendisine atanan adresi açmadı');
      assert.equal(snap.activeId, first.id, 'arka plan sekmesi odağı çaldı');
      assert.equal(snap.tabs.find((tab) => tab.id === second.id)?.title, 'İkinci', 'atanan başlık şeride ulaşmadı');
      const blank = tabs.createTab();
      assert.equal(urlOf(blank.id) ?? tabs.snapshot().tabs.find((tab) => tab.id === blank.id)?.url, 'about:blank', 'adrese sahip olmayan sekme dolu doğdu');
      // The address-bar contract.
      assert.equal(resolveAddress('github.com'), 'https://github.com');
      assert.equal(resolveAddress('  https://novus.invalid/x '), 'https://novus.invalid/x');
      assert.equal(resolveAddress(''), 'about:blank');
      assert.equal(resolveAddress('iki kelime'), 'iki kelime', 'arama ifadesi adres gibi davranamaz');
      tabs.disposeAll();
    });

    /*
      1.2.0: find in page. A real document with five matches is opened in a tab; the fresh query,
      the next/previous steps and case sensitivity are read back from the `found-in-page` events
      the view emits — the exact numbers the toolbar counter shows.
    */
    await check('find in page counts matches and steps forward and back', async () => {
      tabs.disposeAll();
      const html = '<!doctype html><meta charset="utf-8"><body><p>novus alpha novus beta novus gamma novus delta novus omega</p></body>';
      const tab = tabs.createTab(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, { activate: true });
      assert.ok(tab?.id, `sekme açılamadı: ${JSON.stringify(tab)}`);
      const wc = tabs.viewOf(tab.id).webContents;
      const results = [];
      wc.on('found-in-page', (_event, result) => results.push(result));
      const waitFinal = async (requestId, ms = 8000) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
          const hit = results.find((row) => row.requestId === requestId && row.finalUpdate);
          if (hit) return hit;
          await new Promise((resolve) => setTimeout(resolve, 40));
        }
        return null;
      };
      try {
        const ready = Date.now() + 8000;
        while (Date.now() < ready) {
          if (!wc.isLoading() && (await wc.executeJavaScript('document.readyState').catch(() => '')) === 'complete') break;
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
        const fresh = tabs.find('novus', { id: tab.id, fresh: true });
        assert.ok(fresh?.ok && fresh.requestId > 0, `taze arama başlamadı: ${JSON.stringify(fresh)}`);
        const first = await waitFinal(fresh.requestId);
        assert.ok(first, 'taze arama sonucu gelmedi');
        assert.equal(first.matches, 5, `eşleşme sayısı yanlış: ${first.matches}`);
        assert.equal(first.activeMatchOrdinal, 1, `ilk eşleşme etkin değil: ${first.activeMatchOrdinal}`);

        const next = tabs.find('novus', { id: tab.id });
        assert.ok(next.requestId > fresh.requestId, 'sonraki adım yeni istek açmadı');
        const second = await waitFinal(next.requestId);
        assert.ok(second, 'sonraki eşleşme sonucu gelmedi');
        assert.equal(second.activeMatchOrdinal, 2, `sonraki eşleşmeye geçilmedi: ${second.activeMatchOrdinal}`);
        assert.equal(second.matches, 5, 'adım eşleşme sayısını değiştirdi');

        const back = tabs.find('novus', { id: tab.id, forward: false });
        const prev = await waitFinal(back.requestId);
        assert.ok(prev, 'önceki eşleşme sonucu gelmedi');
        assert.equal(prev.activeMatchOrdinal, 1, `önceki eşleşmeye dönülmedi: ${prev.activeMatchOrdinal}`);

        const cased = tabs.find('NOVUS', { id: tab.id, fresh: true, matchCase: true });
        const only = await waitFinal(cased.requestId);
        assert.ok(only, 'büyük/küçük harf duyarlı arama sonucu gelmedi');
        assert.equal(only.matches, 0, `büyük/küçük harf ayrımı uygulanmadı: ${only.matches}`);

        assert.equal(tabs.find('', { id: tab.id }).requestId, 0, 'boş sorgu yeni istek açtı');
        assert.equal(tabs.find('novus', { id: 99999 }).ok, false, 'olmayan sekmede arama kabul edildi');
        assert.equal(tabs.stopFind('clearSelection')?.ok, true, 'vurgu temizlenemedi');
      } finally {
        tabs.disposeAll();
      }
    });

    /*
      1.2.0: pinned tabs and per-tab mute. A pinned tab moves to the left of the strip, a reorder
      cannot push anything in front of it, close refuses to drop it until it is unpinned, the pin
      travels in the session, and mute reaches the view's own `isAudioMuted` flag.
    */
    await check('pinned tabs stay left, resist closing, and mute reaches the view', () => {
      const savedSession = JSON.parse(JSON.stringify(store.get().session ?? {}));
      try {
        tabs.disposeAll();
        const first = tabs.createTab('about:blank', { activate: true, title: 'Bir' });
        const second = tabs.createTab('about:blank', { title: 'İki' });
        const third = tabs.createTab('about:blank', { title: 'Üç' });
        assert.ok(first?.id && second?.id && third?.id, 'sekme açılamadı');

        const pinned = tabs.setPinned(second.id, true);
        assert.equal(pinned.ok, true, 'sabitleme kabul edilmedi');
        assert.equal(tabs.snapshot().tabs[0].id, second.id, 'sabit sekme şeridin soluna taşınmadı');
        assert.equal(tabs.snapshot().tabs[0].pinned, true, 'sabit bayrağı anlık görüntüye gelmedi');
        const fourth = tabs.createTab('about:blank', { title: 'Dört' });
        assert.ok(fourth?.id, 'dördüncü sekme açılamadı');
        assert.equal(tabs.snapshot().tabs[0].id, second.id, 'yeni sekme sabitin önüne geçti');
        /* Sürükleme sırası sabitin önüne kimseyi geçiremez. */
        const moved = tabs.reorder([third.id, first.id, second.id, fourth.id]);
        assert.equal(moved.tabs[0].id, second.id, 'sıralama sabit sekmeyi sağa itti');
        assert.equal(moved.tabs[1].id, third.id, 'sabit olmayanların sırası bozuldu');
        /* Sabit sekme kapanmaz. */
        const refused = tabs.close(second.id);
        assert.ok(refused.tabs.some((tab) => tab.id === second.id), 'sabit sekme kapatıldı');
        const unpinned = tabs.setPinned(second.id, false);
        assert.equal(unpinned.ok, true, 'sabitleme kaldırılamadı');
        assert.equal(unpinned.tabs[0].pinned, false, 'sabitleme kalkmadı');
        tabs.close(second.id);
        assert.ok(!tabs.snapshot().tabs.some((tab) => tab.id === second.id), 'sabitleme kalkınca kapanmadı');

        /* Pin oturuma yazılır ve geri yüklemede sol başta doğar. */
        tabs.setPinned(third.id, true);
        const saved = JSON.parse(JSON.stringify(tabs.sessionSnapshot()));
        assert.equal(saved.tabs[0].title, 'Üç', 'sabit sekme oturumda başta değil');
        assert.equal(saved.tabs[0].pinned, true, 'sabitleme oturuma yazılmadı');
        assert.equal(saved.tabs.find((tab) => tab.title === 'Bir')?.pinned, false, 'sabit olmayan sekme sabit yazıldı');
        tabs.disposeAll();
        assert.equal(tabs.snapshot().tabs.length, 0, 'disposeAll sabit sekmeyi bıraktı');
        store.update((data) => { data.session = { ...saved, window: null }; });
        const back = tabs.restoreSession();
        assert.equal(back.ok, true, `sabit oturum geri yüklenemedi: ${back.reason}`);
        const strip = tabs.snapshot();
        assert.equal(strip.tabs[0].title, 'Üç', 'sabit sekme geri gelince başta değil');
        assert.equal(strip.tabs[0].pinned, true, 'sabit bayrağı geri yüklemede kayboldu');
        assert.ok(strip.tabs.slice(1).every((tab) => !tab.pinned), 'sabit olmayan sekme sabit döndü');

        /* Sekme başına sessize alma görünümün kendi bayrağına ulaşır, komşuya dokunmaz. */
        const one = strip.tabs[0];
        const other = strip.tabs[1];
        const oneWc = tabs.viewOf(one.id).webContents;
        const otherWc = tabs.viewOf(other.id).webContents;
        assert.equal(otherWc.isAudioMuted(), false, 'sekme sessiz doğdu');
        const muted = tabs.setMuted(one.id, true);
        assert.equal(muted.ok, true, 'sessize alma kabul edilmedi');
        assert.equal(oneWc.isAudioMuted(), true, 'sessize alma görünüme ulaşmadı');
        assert.equal(tabs.snapshot().tabs.find((tab) => tab.id === one.id)?.muted, true, 'sessiz bayrağı anlık görüntüde yok');
        assert.equal(otherWc.isAudioMuted(), false, 'diğer sekmenin sesi de kesildi');
        tabs.setMuted(one.id, false);
        assert.equal(oneWc.isAudioMuted(), false, 'ses geri açılmadı');
        assert.equal(tabs.snapshot().tabs.find((tab) => tab.id === one.id)?.muted, false, 'sessiz bayrağı kalkmadı');
        assert.equal(tabs.setPinned(99999, true).ok, false, 'olmayan sekme sabitlendi');
        assert.equal(tabs.setMuted(99999, true).ok, false, 'olmayan sekme sessize alındı');
        tabs.disposeAll();
        assert.equal(tabs.snapshot().tabs.length, 0, 'ikinci disposeAll sabit sekmeyi bıraktı');
      } finally {
        tabs.disposeAll();
        store.update((data) => { data.session = savedSession; });
      }
    });

    /*
      1.2.0: adblock per-site allowlist and per-tab blocked counter. The allowlist has to win before
      the tables — an allowed page is neither blocked nor dressed, and a dry run has to agree with the
      live hook — and a blocked request has to land on the tab whose view asked for it.
    */
    await check('adblock: allowlist exempts a site and the tab counter follows requests', async () => {
      const savedAdBlock = JSON.parse(JSON.stringify(store.get().adBlock ?? {}));
      try {
        assert.equal(adblock.cleanHost('https://WWW.Novus-Allow.test/path?x=1'), 'www.novus-allow.test', 'adres alan adına indirgenmedi');
        assert.equal(adblock.cleanHost('*.novus-allow.test'), 'novus-allow.test', 'yıldız öneki temizlenmedi');
        assert.equal(adblock.cleanHost('bad host'), '', 'boşluklu girdi alan adı sayıldı');
        assert.equal(adblock.cleanHost(''), '', 'boş girdi alan adı sayıldı');
        assert.ok(adblock.allowHost('bad host').error, 'geçersiz site izin listesine girdi');

        const added = adblock.allowHost('https://novus-allow.test/whatever');
        assert.equal(added.ok, true, 'site izin listesine eklenemedi');
        assert.equal(added.host, 'novus-allow.test', 'izin kaydı normalize edilmedi');
        assert.ok(added.allowlist.includes('novus-allow.test'), 'yanıttaki izin listesi siteyi içermiyor');
        assert.ok(adblock.status().allowlist.includes('novus-allow.test'), 'durumdaki izin listesi siteyi içermiyor');
        assert.equal(adblock.allowedHost('sub.novus-allow.test'), 'novus-allow.test', 'üst alan adı izni alt alan adına geçmedi');
        assert.equal(adblock.isAllowed('https://a.novus-allow.test/x'), true, 'isAllowed izinli adresi tanımadı');

        /* Engelleme kararı izin listesine takılmalı ve sayacı oynatmamalı. */
        const tallyBefore = adblock.status().blocked;
        assert.equal(adblock.inspect('https://stats.g.doubleclick.net/r/9', { type: 'script', pageHost: 'novus-allow.test' }), false, 'izinli sayfada reklam engellendi');
        assert.equal(adblock.inspect('https://www.google-analytics.com/analytics.js', { type: 'script', pageHost: 'cdn.novus-allow.test' }), false, 'izinli alan adındaki istek engellendi');
        assert.equal(adblock.status().blocked, tallyBefore, 'izin listesi sayacı artırdı');
        assert.equal(adblock.inspect('https://stats.g.doubleclick.net/r/9', { type: 'script', pageHost: 'example.test' }), true, 'izinli olmayan sayfada engel kalktı');

        const spared = adblock.test('https://google-analytics.com/a.js', 'https://novus-allow.test/');
        assert.equal(spared.blocked, false, 'kuru deneme izinli sayfada engel dedi');
        assert.equal(spared.allowed, true, 'kuru deneme izni işaretlemedi');
        const blocked = adblock.test('https://google-analytics.com/a.js', 'https://example.test/');
        assert.equal(blocked.blocked, true, 'kuru deneme temiz sayfada engeli kaçırdı');
        assert.equal(blocked.allowed, false, 'kuru deneme olmayan izni işaretledi');

        let cssCalls = 0;
        const dressed = adblock.applyCosmetics({ getURL: () => 'https://novus-allow.test/page', insertCSS: () => { cssCalls += 1; } });
        assert.equal(dressed, false, 'izinli siteye öğe gizleme uygulandı');
        assert.equal(cssCalls, 0, 'izinli sitede insertCSS çağrıldı');

        /* Sekme sayacı: engellenen istek, onu isteyen görünümün sekmesine yazılır ve toplu yayınla gelir. */
        tabs.disposeAll();
        const tab = tabs.createTab('about:blank', { activate: true });
        const wc = tabs.viewOf(tab.id).webContents;
        assert.equal(tabs.snapshot().tabs.find((entry) => entry.id === tab.id)?.blocked, 0, 'yeni sekmede sayaç sıfır değil');
        assert.equal(tabs.tabIdOf(wc.id), tab.id, 'webContents id sekmesine eşlenmedi');
        assert.equal(tabs.tabIdOf(999999999), null, 'olmayan görünüm bir sekmeye eşlendi');
        assert.equal(adblock.inspect('https://www.google-analytics.com/analytics.js', { type: 'script', pageHost: 'example.test', webContentsId: wc.id }), true, 'sekme isteği engellenmedi');
        assert.equal(adblock.inspect('https://stats.g.doubleclick.net/r/3', { type: 'script', pageHost: 'example.test', webContentsId: wc.id }), true, 'ikinci sekme isteği engellenmedi');
        const counted = await (async () => {
          const end = Date.now() + 3000;
          while (Date.now() < end) {
            if ((tabs.snapshot().tabs.find((entry) => entry.id === tab.id)?.blocked ?? 0) >= 2) return true;
            await new Promise((resolve) => setTimeout(resolve, 90));
          }
          return false;
        })();
        assert.ok(counted, 'sekme sayacı toplu yayında görünmedi');

        /* İzni kaldırmak engeli geri getirir; alt alan adından kapatmak üst kaydı da düşürür. */
        const removed = adblock.unallowHost('novus-allow.test');
        assert.equal(removed.ok, true, 'izin kaldırılamadı');
        assert.equal(removed.allowlist.includes('novus-allow.test'), false, 'izin listede kaldı');
        assert.equal(adblock.inspect('https://stats.g.doubleclick.net/r/9', { type: 'script', pageHost: 'novus-allow.test' }), true, 'izin kalkınca engel dönmedi');
        adblock.allowHost('novus-parent.test');
        assert.equal(adblock.allowedHost('a.sub.novus-parent.test'), 'novus-parent.test', 'üst alan adı izni altına geçmedi');
        const parentOff = adblock.unallowHost('sub.novus-parent.test');
        assert.equal(parentOff.allowlist.includes('novus-parent.test'), false, 'üst kayıt kapatılınca listeden düşmedi');
      } finally {
        adblock.reset();
        tabs.disposeAll();
        store.update((data) => { data.adBlock = savedAdBlock; });
        adblock.reload();
      }
    });

    /*
      1.1.0 bug fix: leaving fullscreen gives the window back the rectangle it had before. The request
      goes through the geometry memory (the same path the toolbar button and the F11 accelerator use),
      because this Electron build emits neither enter- nor leave-fullscreen — the memory is what the
      app has to rely on, so the memory is what is measured here.
    */
    await check('leaving fullscreen restores the saved window rectangle', async () => {
      const win = typeof getWindow === 'function' ? getWindow() : null;
      assert.ok(win && !win.isDestroyed(), 'pencere yok');
      const wait = async (fn, ms = 4000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) { if (await fn()) return true; await new Promise((resolve) => setTimeout(resolve, 90)); }
        return false;
      };
      const before = { ...win.getBounds() };
      fsGeo.reset();
      fsGeo.note(win);
      const held = fsGeo.setFullScreen(win, true);
      assert.ok(win.isFullScreen(), 'tam ekran kurulmadı');
      assert.ok(held.remembered, 'tam ekrana girerken dikdörtgen hatırlanmadı');
      const saved = { ...fsGeo.state().remembered };
      // While the display owns the window, nothing may overwrite the memory.
      fsGeo.remember(win);
      fsGeo.note(win);
      assert.deepEqual(fsGeo.state().remembered, saved, 'tam ekran durumundayken dikdörtgen ezildi');
      const exit = fsGeo.setFullScreen(win, false);
      assert.ok(!win.isFullScreen(), 'tam ekrandan çıkılmadı');
      assert.ok(exit.on === false, 'çıkış bildirimi yanlış');
      assert.ok(await wait(() => {
        const now = win.getBounds();
        return ['x', 'y', 'width', 'height'].every((key) => Math.abs(now[key] - before[key]) <= 1);
      }, 2500), `pencere eski boyutuna dönmedi (${JSON.stringify(win.getBounds())} ≠ ${JSON.stringify(before)})`);
      fsGeo.reset();
    });

    /*
      1.0.0 tab session. Three separate promises are proven here: a harness run can never touch the
      operator's real session (`isQuiet`), the store file really carries the strip *in its new order*
      plus the window rectangle, and the boot path rebuilds that strip without fetching anything.
      The urls use `.invalid` and every tab is created deferred, so no network request is made and no
      late `page-title-updated` can rewrite the strip while it is being measured.
    */
    await check('tab session: strip and window geometry survive a restart', () => {
      const argv = process.argv;
      const savedPrefs = store.get().settings.restoreSession;
      const savedSession = JSON.parse(JSON.stringify(store.get().session ?? {}));
      /* Run something with the harness flag hidden, which is the only way to reach the write path.
         argv is put back even when the callback throws. */
      const loud = (run) => {
        process.argv = argv.filter((arg) => arg !== '--selftest');
        try { return run(); } finally { process.argv = argv; }
      };
      const order = (list) => list.map((tab) => tab.url);
      try {
        tabs.disposeAll();
        /* Sanity on the switch itself: with the flag hidden the same call does reach the write path,
           so every null below means "blocked", not "the harness never got there". */
        assert.ok(loud(() => tabs.saveSessionNow({ x: 10, y: 10, width: 1200, height: 800 })),
          'sessizlik anahtarı yazma yolunu açmıyor');
        assert.equal(tabs.saveSessionNow({ x: 10, y: 10, width: 1200, height: 800 }), null,
          'selftest çalışırken oturuma yazılabiliyor');

        const first = tabs.createTab('about:blank', { defer: true, title: 'İlk' });
        const second = tabs.createTab('https://novus.invalid/ikinci', { defer: true, title: 'İkinci' });
        const third = tabs.createTab('https://novus.invalid/ucuncu', { defer: true, title: 'Üçüncü' });
        assert.ok(first?.id && second?.id && third?.id, 'oturum için sekme açılamadı');
        /* Drag the newest (still active) tab into the middle: the saved index has to describe the
           strip as it looks now, not as it looked when the tab was opened. */
        tabs.reorder([first.id, third.id, second.id]);
        const area = screen.getPrimaryDisplay().workArea;
        const box = { x: area.x + 40, y: area.y + 30, width: 1200, height: 800, maximized: false };
        const written = loud(() => tabs.saveSessionNow(box));
        assert.ok(written?.tabs?.length === 3, 'oturum yazılmadı');
        assert.deepEqual(order(written.tabs), ['about:blank', 'https://novus.invalid/ucuncu', 'https://novus.invalid/ikinci'], 'sıra oturuma geçmedi');
        assert.equal(written.active, 1, 'etkin sekme indeksi yeni sırayı takip etmedi');
        assert.deepEqual(written.tabs.map((tab) => tab.title), ['İlk', 'Üçüncü', 'İkinci'], 'başlıklar oturuma yazılmadı');

        // store.update is synchronous, so the file on disk is the contract the next boot reads.
        const onDisk = JSON.parse(fs.readFileSync(store.file, 'utf8'));
        assert.deepEqual(order(onDisk.session.tabs), order(written.tabs), 'oturum diske olduğu gibi yazılmadı');
        assert.equal(onDisk.session.active, 1, 'etkin sekme diske yanlış yazıldı');
        assert.equal(onDisk.session.window.x, box.x, 'pencere konumu diske yazılmadı');
        assert.equal(onDisk.session.window.width, 1200, 'pencere boyutu diske yazılmadı');
        // Closing with the X has to flush the strip too, not only a click inside the browser page.
        assert.ok(app.listeners('before-quit').some((fn) => /saveSessionNow/.test(String(fn))),
          'kapanışta sekme oturumu yazılmıyor');

        tabs.disposeAll();
        const back = tabs.restoreSession();
        assert.equal(back.ok, true, `geri yükleme başarısız: ${back.reason}`);
        assert.equal(back.restored, 3, 'sekme sayısı geri yüklenmedi');
        const strip = tabs.snapshot();
        assert.deepEqual(order(strip.tabs), order(written.tabs), 'geri yüklenen sıra bozuk');
        assert.equal(strip.activeId, strip.tabs[1].id, 'etkin sekme yanlış konumda açıldı');
        assert.equal(strip.tabs[1].title, 'Üçüncü', 'geri yüklenen sekme başlıksız');
        // The address is readable straight away, but nothing is fetched until the tab is looked at.
        const idle = tabs.viewOf(strip.tabs[1].id)?.webContents;
        assert.ok(idle && idle.getURL() !== 'https://novus.invalid/ucuncu', 'geri yükleme tüm sayfaları çekiyor');

        /* Geometry is only useful if a bad rectangle is refused. Off-screen is dropped outright,
           an undersized window is clamped to the smallest layout Novus can still render. */
        const bounds = savedWindowBounds();
        assert.ok(bounds, 'ekran üstündeki konum kabul edilmedi');
        assert.equal(bounds.x, box.x);
        assert.equal(bounds.width, 1200);
        store.update((data) => { data.session.window = { x: 99999, y: 99999, width: 1200, height: 800 }; });
        assert.equal(savedWindowBounds(), null, 'ekran dışındaki konum kabul edildi');
        store.update((data) => { data.session.window = { x: box.x, y: box.y, width: 500, height: 300 }; });
        const clamped = savedWindowBounds();
        assert.equal(clamped.width, 1000, 'küçük genişlik sınırlandırılmadı');
        assert.equal(clamped.height, 640, 'küçük yükseklik sınırlandırılmadı');

        // Preference off: the write path closes and the saved strip is dropped for good.
        store.setSettings({ restoreSession: false });
        assert.equal(loud(() => tabs.saveSessionNow(box)), null, 'kapalıyken oturuma yazılıyor');
        tabs.clearSession();
        assert.equal(JSON.parse(fs.readFileSync(store.file, 'utf8')).session.tabs.length, 0, 'oturum temizlenmedi');
        assert.equal(tabs.restoreSession().reason, 'empty', 'temizlenen oturum geri geliyor');
      } finally {
        process.argv = argv;
        store.setSettings({ restoreSession: savedPrefs });
        store.update((data) => { data.session = savedSession; });
        tabs.disposeAll();
      }
    });

    await check('tab limit guard', () => {
      for (let i = 0; i < 12; i += 1) tabs.createTab('about:blank');
      const overflow = tabs.createTab('about:blank');
      assert.ok(overflow?.error, 'limit not enforced');
      tabs.disposeAll();
    });

    /*
      0.8.0 tear-off. Electron 38 gives no way to ask a View which window owns it, so the
      proof is indirect but strict: the view object survives (no reload), exactly one extra
      window appears and disappears, the view is sized to that window's content box, and
      pulling it back re-applies the main window rectangle.
    */
    await check('tab detaches into its own window and back', async () => {
      tabs.disposeAll();
      const mainWin = (typeof getWindow === 'function' ? getWindow() : null) ?? tabs.getWindow();
      assert.ok(mainWin && !mainWin.isDestroyed(), 'Novus penceresi bulunamadı');
      const live = () => BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed()).length;
      const settle = async (target, ms = 4000) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline && live() !== target) await new Promise((resolve) => setTimeout(resolve, 100));
        return live();
      };
      const first = tabs.createTab('about:blank');
      const torn = tabs.createTab('about:blank');
      assert.ok(first?.id && torn?.id, 'ayırma için sekme oluşturulamadı');
      const before = live();
      const view = tabs.viewOf(torn.id);
      assert.ok(view, 'viewOf sekme görünümünü bulamadı');

      const res = tabs.detachToWindow(torn.id);
      assert.ok(res.ok, `sekme ayrılmadı: ${res.error}`);
      assert.equal(live(), before + 1, 'ayrı pencere açılmadı');
      assert.equal(tabs.viewOf(torn.id), view, 'ayırma sekmenin sayfasını yeniden yükledi');
      assert.equal(tabs.snapshot().tabs.find((item) => item.id === torn.id)?.detached, true, 'snapshot ayrılmayı bildirmiyor');
      assert.equal(tabs.snapshot().activeId, first.id, 'odak komşuya geçmedi');
      assert.match(tabs.detachToWindow(torn.id)?.error ?? '', /zaten/, 'ikinci ayırma engellenmedi');

      const child = BrowserWindow.getAllWindows().find((win) => win.id === res.windowId && !win.isDestroyed());
      assert.ok(child, 'ayrı pencere bulunamadı');
      assert.notEqual(child.id, mainWin.id, 'ayırma Novus penceresinin kendisinde oldu');
      const inChild = view.getBounds();
      const box = child.getContentBounds();
      assert.ok(Math.abs(inChild.width - box.width) <= 1 && Math.abs(inChild.height - box.height) <= 1,
        `görünüm ayrı pencereye göre boyutlanmadı: ${inChild.width}x${inChild.height} ≠ ${box.width}x${box.height}`);

      if (probe) {
        const badge = await probe(`(async () => {
          location.hash = '#/browser';
          const deadline = Date.now() + 4000;
          while (Date.now() < deadline) {
            if (document.querySelectorAll('[data-view="browser"] [data-tab-detached="1"]').length >= 1) return true;
            await new Promise((r) => setTimeout(r, 100));
          }
          return false;
        })()`);
        assert.ok(badge, 'ayrılma rozeti şeritte görünmedi');
      }

      const back = tabs.reattachToMain(torn.id);
      assert.ok(back.ok, `sekme geri alınamadı: ${back.error}`);
      assert.equal(tabs.snapshot().activeId, torn.id, 'geri alınan sekme odaklanmadı');
      assert.equal(tabs.viewOf(torn.id), view, 'geri alma sayfayı yeniden yükledi');
      assert.equal(tabs.snapshot().tabs.find((item) => item.id === torn.id)?.detached, false, 'snapshot hâlâ ayrı diyor');
      assert.ok(tabs.bounds.width > 0, 'Novus penceresi sayfa alanını hiç bildirmedi');
      assert.equal(view.getBounds().width, tabs.bounds.width, 'görünüm Novus penceresine dönerken boyutlanmadı');
      assert.equal(await settle(before), before, 'geri alma ayrı pencereyi kapatmadı');

      /* Closing a torn-off tab from the strip has to take its window with it. */
      const spare = tabs.createTab('about:blank');
      assert.ok(spare?.id && tabs.detachToWindow(spare.id).ok, 'yedek sekme ayrılmadı');
      assert.equal(live(), before + 1, 'yedek sekme penceresi açılmadı');
      tabs.close(spare.id);
      assert.ok(!tabs.snapshot().tabs.some((item) => item.id === spare.id), 'ayrı sekme kapatılmadı');
      assert.equal(await settle(before), before, 'sekme kapanınca ayrı pencere açık kaldı');

      tabs.disposeAll();
      assert.equal(tabs.snapshot().tabs.length, 0, 'ayırma testi sekme bıraktı');
      assert.equal(live(), before, 'test sonrası pencere sayısı düzelmedi');
    });

    /* 1.3.0: Ctrl+Shift+T yığını. Yalnızca gezilebilir adresler yığına düşer, yığın en fazla 25
       satır tutar, boş yığın kullanıcıya bilgi mesajı döndürür. */
    await check('Ctrl+Shift+T stack keeps restorable tabs, caps at 25 and reports empty', async () => {
      tabs.disposeAll();
      tabs.closedStack.length = 0;
      try {
        const made = tabs.createTab('https://novus.invalid/reopen-a', { defer: true, activate: true });
        assert.ok(made?.id != null, 'sekme açılamadı');
        tabs.close(made.id);
        assert.equal(tabs.snapshot().closed, 1, 'kapanan sekme yığına düşmedi');

        const blank = tabs.createTab('about:blank', { activate: true });
        tabs.close(blank.id);
        assert.equal(tabs.snapshot().closed, 1, 'about:blank yığına yazıldı');

        const back = tabs.reopenClosed();
        assert.equal(back.ok, true, 'geri açma başarısız: ' + JSON.stringify(back));
        assert.equal(back.url, 'https://novus.invalid/reopen-a', 'yanlış adres geri açıldı');
        assert.equal(back.closed, 0, 'yığın boşalmadı');
        const snap = tabs.snapshot();
        assert.equal(snap.activeId, back.id, 'geri açılan sekme etkinleşmedi');
        assert.equal(snap.tabs.find((t) => t.id === back.id)?.url, 'https://novus.invalid/reopen-a', 'geri açılan sekme şeritte yok');

        const none = tabs.reopenClosed();
        assert.equal(none.empty, true, 'boş yığın empty bayrağı taşımıyor');
        assert.equal(none.closed, 0, 'boş yığın kapalı sayısı yanlış');
        assert.equal(none.error, lang.t('tab.reopenNone'), 'boş yığın mesajı farklı');

        tabs.disposeAll();
        tabs.closedStack.length = 0;
        for (let i = 0; i <= 26; i += 1) {
          const tab = tabs.createTab(`https://novus.invalid/cap/${i}`, { defer: true, activate: false });
          assert.ok(tab?.id != null, `sınır sekmesi açılamadı: ${i}`);
          tabs.close(tab.id);
        }
        assert.equal(tabs.snapshot().closed, 25, 'yığın 25 satırla sınırlanmadı: ' + tabs.snapshot().closed);
        const capped = tabs.reopenClosed();
        assert.equal(capped.ok, true, 'sınırdaki son sekme geri açılamadı');
        assert.equal(capped.url, 'https://novus.invalid/cap/26', 'yığın en yeni sekmeyi tutmadı: ' + capped.url);
        assert.equal(capped.closed, 24, 'geri açma sonrası yığın sayısı yanlış');
      } finally {
        tabs.disposeAll();
        tabs.closedStack.length = 0;
      }
    });

    /* 1.3.0: uyuyan sekmeler. `sleepAfter` 0 iken süpürme hiçbir şey yapmaz; süre dolunca yalnızca
       boştaki arka plan sekmesi uyur, etkin/sabit/taze sekmeler uyanık kalır; elle uyutma etkin
       sekmeyi reddeder ve uyanan sekme taze görünümle geri gelir. */
    await check('sleeping tabs respect the setting, exemptions and manual actions', async () => {
      const savedSleepAfter = store.get().settings.sleepAfter;
      tabs.disposeAll();
      tabs.closedStack.length = 0;
      try {
        store.setSettings({ sleepAfter: 0 });
        const active = tabs.createTab('about:blank', { title: 'Etkin', activate: true });
        const idleBg = tabs.createTab('about:blank', { title: 'Arka', activate: false });
        tabs.tabs.get(idleBg.id).lastActive = Date.now() - 16 * 60 * 1000;
        assert.deepEqual(tabs.sweepSleep(), { swept: 0 }, 'kapalı uyku arka sekmeyi uyuttu');
        assert.equal(tabs.snapshot().tabs.find((t) => t.id === idleBg.id).sleeping, false, 'sleepAfter 0 iken sekme uyudu');

        store.setSettings({ sleepAfter: 15 });
        tabs.sweepSleep();
        assert.equal(tabs.snapshot().tabs.find((t) => t.id === idleBg.id).sleeping, true, 'boşta kalan arka sekme uyumadı');
        assert.equal(tabs.viewOf(idleBg.id), null, 'uyuyan sekmenin görünümü kaldı');
        assert.equal(tabs.snapshot().tabs.find((t) => t.id === active.id).sleeping, false, 'etkin sekme uyudu');

        const pinned = tabs.createTab('about:blank', { title: 'Sabit', activate: false, pinned: true });
        tabs.tabs.get(pinned.id).lastActive = Date.now() - 20 * 60 * 1000;
        tabs.sweepSleep();
        assert.equal(tabs.snapshot().tabs.find((t) => t.id === pinned.id).sleeping, false, 'sabit sekme uyudu');

        const fresh = tabs.createTab('about:blank', { title: 'Taze', activate: false });
        tabs.sweepSleep();
        assert.equal(tabs.snapshot().tabs.find((t) => t.id === fresh.id).sleeping, false, 'taze arka sekme hemen uyudu');

        assert.equal(tabs.sleepTab(active.id).error, lang.t('tab.sleepActive'), 'etkin sekme elle uyutuldu');
        assert.equal(tabs.sleepTab(999999).error, lang.t('tab.missing'), 'olmayan sekme uyutuldu');

        const slept = tabs.sleepTab(fresh.id);
        assert.equal(slept.ok, true, 'elle uyutma başarısız: ' + JSON.stringify({ error: slept.error }));
        assert.equal(slept.already, undefined, 'ilk uyutma zaten uyuyor dedi');
        assert.equal(tabs.snapshot().tabs.find((t) => t.id === fresh.id).sleeping, true, 'elle uyutulan sekme uyumadı');
        assert.equal(tabs.viewOf(fresh.id), null, 'elle uyutulan sekmenin görünümü kaldı');

        const again = tabs.sleepTab(fresh.id);
        assert.equal(again.ok, true, 'ikinci uyutma hata verdi');
        assert.equal(again.already, true, 'ikinci uyutma zaten uyuyor demedi');

        tabs.activate(fresh.id);
        assert.equal(tabs.snapshot().tabs.find((t) => t.id === fresh.id).sleeping, false, 'uyandırılan sekme hâlâ uyuyor');
        assert.ok(tabs.viewOf(fresh.id), 'uyandırılan sekmenin görünümü yok');
        assert.equal(tabs.snapshot().activeId, fresh.id, 'uyandırılan sekme etkinleşmedi');
      } finally {
        store.setSettings({ sleepAfter: savedSleepAfter });
        tabs.disposeAll();
        tabs.closedStack.length = 0;
      }
    });

    /* 1.3.0: çalışma alanı uygulama. `replace` şeridi kümeden kurar (sabitler solda, ilk normal
       sekme etkin, eski sekmeler Ctrl+Shift+T yığına düşer), `append` yalnızca kalan yere ekler,
       boş ya da açılamayan küme reddedilir. */
    await check('workspace apply replaces, appends within the tab limit and rejects empty sets', async () => {
      tabs.disposeAll();
      tabs.closedStack.length = 0;
      try {
        const old = tabs.createTab('https://novus.invalid/eski', { defer: true, activate: true });
        assert.ok(old?.id != null, 'eski sekme açılamadı');
        const entries = [
          { url: 'https://novus.invalid/normal-bir', title: 'Bir', pinned: false },
          { url: 'https://novus.invalid/sabit', title: 'Sabit', pinned: true },
          { url: 'about:blank', title: 'Bos' },
        ];
        const replaced = tabs.applyWorkspace(entries, 'replace');
        assert.equal(replaced.ok, true, 'değiştirme başarısız: ' + JSON.stringify(replaced));
        assert.equal(replaced.mode, 'replace', 'kip replace değil');
        assert.equal(replaced.added, 3, 'küme sekmeleri eklenmedi');
        assert.equal(replaced.closed, 1, 'eski sekme kapanmadı');
        assert.equal(replaced.skipped, 0, 'sağlam kümede sekme atlandı');
        assert.equal(tabs.snapshot().closed, 1, 'kapanan eski sekme Ctrl+Shift+T yığınına düşmedi');
        let snap = tabs.snapshot();
        assert.deepEqual(snap.tabs.map((t) => t.url), [
          'https://novus.invalid/sabit',
          'https://novus.invalid/normal-bir',
          'about:blank',
        ], 'sabit sekme sola gelmedi ya da sıra bozuldu');
        assert.equal(snap.tabs[0].pinned, true, 'sabit işareti düşmedi');
        assert.equal(snap.tabs[1].pinned, false, 'normal sekme sabit sayıldı');
        assert.equal(snap.activeId, snap.tabs[1].id, 'ilk normal sekme etkinleşmedi');
        assert.ok(tabs.viewOf(snap.activeId), 'etkin sekmenin görünümü yok');

        const added = tabs.applyWorkspace([
          { url: 'https://novus.invalid/ek-a', title: 'Ek A' },
          { url: 'https://novus.invalid/ek-b', title: 'Ek B' },
        ], 'append');
        assert.equal(added.ok, true, 'ekleme başarısız: ' + JSON.stringify(added));
        assert.equal(added.mode, 'append', 'kip append değil');
        assert.equal(added.added, 2, 'eklenen sekme sayısı yanlış');
        assert.equal(added.skipped, 0, 'yer varken sekme atlandı');
        assert.equal(added.activeId, snap.activeId, 'ekleme etkin sekmeyi değiştirdi');
        snap = tabs.snapshot();
        assert.equal(snap.tabs.length, 5, 'ekleme sonrası sekme sayısı yanlış');

        const fill = [];
        for (let i = 0; i < 10; i += 1) fill.push({ url: `https://novus.invalid/doldur/${i}` });
        const partial = tabs.applyWorkspace(fill, 'append');
        assert.equal(partial.ok, true, 'sınırı aşan ekleme tümden reddedildi');
        assert.equal(partial.added, 7, 'kalan yere göre sekme eklenmedi');
        assert.equal(partial.skipped, 3, 'sığmayan sekmeler sayılmadı');
        assert.equal(tabs.snapshot().tabs.length, 12, 'sekme sınırı aşıldı ya da dolmadı');
        assert.equal(partial.activeId, snap.activeId, 'kısmi ekleme etkin sekmeyi değiştirdi');

        const full = tabs.applyWorkspace([{ url: 'https://novus.invalid/fazla' }], 'append');
        assert.equal(full.error, lang.t('tab.limit', { limit: 12 }), 'dolu şeritte sınır hatası farklı: ' + JSON.stringify(full));

        const empty = tabs.applyWorkspace([], 'replace');
        assert.equal(empty.error, lang.t('ws.errEmpty'), 'boş küme reddedilmedi');
        assert.deepEqual(Object.keys(empty), ['error'], 'boş küme yanıtı fazla alan taşıyor');
        const invalid = tabs.applyWorkspace([{ url: 'javascript:alert(1)' }, { url: 'file:///C:/x' }], 'replace');
        assert.equal(invalid.error, lang.t('ws.errEmpty'), 'açılamayan adreslerden küme kuruldu');
      } finally {
        tabs.disposeAll();
        tabs.closedStack.length = 0;
      }
    });
  }

  if (process.argv.includes('--launch')) {
    const { openUrls } = require('./opener');
    await check('real launch in default browser', async () => {
      const res = await openUrls({ urls: ['https://example.com'], mode: 'normal' });
      assert.ok(res.ok, res.error || 'launch failed');
      console.log(`        ↳ ${res.command}`);
    });
    await check('real launch in every detected browser', async () => {
      for (const browser of detection.browsers.filter((b) => !b.legacy)) {
        const res = await openUrls({ urls: ['https://example.com'], browserId: browser.id, mode: 'normal' });
        assert.ok(res.ok, `${browser.id}: ${res.error}`);
        console.log(`        ↳ ${browser.id}: ${res.command}`);
      }
    });
  }

  if (tabs && probe) {
    /*
      1.1.0 bug fix, end to end through the real button: "+" opens a tab of its own. It used to read
      the address bar, which mirrors whichever tab is visible, so every new tab reopened the page the
      user was already looking at (or the default one) instead of its own assigned address.
    */
    await check('strip plus button opens a tab of its own', async () => {
      tabs.disposeAll();
      const shown = tabs.createTab('https://novus.invalid/gorunen');
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 4500) => {
          const end = Date.now() + ms;
          while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
          return false;
        };
        location.hash = '#/browser';
        if (!await wait(() => Boolean(document.querySelector('[data-tab-new]')))) return { ok: false, reason: 'yeni sekme düğmesi çizilmedi' };
        document.querySelector('[data-tab-new]').click();
        if (!await wait(async () => (await window.novus.tabs.list()).tabs.length === 2)) return { ok: false, reason: 'ikinci sekme açılmadı' };
        const snap = await window.novus.tabs.list();
        const fresh = snap.tabs.find((tab) => tab.id !== ${shown.id});
        const kept = snap.tabs.find((tab) => tab.id === ${shown.id});
        return { ok: Boolean(fresh && kept), url: fresh?.url ?? '', kept: kept?.url ?? '' };
      })()`);
      assert.ok(result?.ok, `yeni sekme düğmesi doğrulanamadı: ${JSON.stringify(result)}`);
      assert.equal(result.kept, 'https://novus.invalid/gorunen', 'mevcut sekmenin adresi bozuldu');
      assert.notEqual(result.url, 'https://novus.invalid/gorunen', 'yeni sekme görünür sekmenin adresini açtı');
      tabs.disposeAll();
    });

    /*
      1.1.0: the booster against a real Chromium document. Everything proved above is what we *ask* a page
      to do; this is the part only Chromium can answer — the AudioContext really reaches `running` from an
      injected gesture, an element that appears long after the boost is still handed to the gain node, and
      going back to %100 really releases the page again.
    */
    await check('volume booster drives a real document', async () => {
      tabs.disposeAll();
      await audio.resetAll();

      /* A short, valid silent WAV, so the page has real media elements to be handed to the gain node. */
      const wav = Buffer.concat([
        Buffer.from('RIFF'), Buffer.from([44, 0, 0, 0]), Buffer.from('WAVE'),
        Buffer.from('fmt '), Buffer.from([16, 0, 0, 0, 1, 0, 1, 0, 0x44, 0xac, 0, 0, 0x88, 0x58, 0x01, 0, 2, 0, 16, 0]),
        Buffer.from('data'), Buffer.from([8, 0, 0, 0]), Buffer.alloc(8),
      ]).toString('base64');
      const player = `data:audio/wav;base64,${wav}`;
      /* A blank tab has no renderer to talk to, so this one is opened on a page that really loads. */
      const home = `data:text/html,${encodeURIComponent(`<body><audio id="one" src="${player}"></audio></body>`)}`;
      const tab = tabs.createTab(home);
      const view = tabs.viewOf(tab.id);
      assert.ok(view, 'sekme görünümü bulunamadı');

      /* dom-ready is what hands the document over: wait until the page itself has answered once. */
      let arrived = null;
      for (let i = 0; i < 50 && !arrived; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 120));
        const entry = audio.status().tabs.find((row) => row.id === tab.id);
        arrived = entry && entry.media >= 1 ? entry : null;
      }
      assert.ok(arrived, 'sekme belgesi yükselticiye hiç ulaşmadı');
      /* The address has no host of its own, so hand the tab one — the remembered half needs it too. */
      audio.register(tab.id, view.webContents, 'https://novus-boost.test/oyun');

      const moved = await audio.setTab(tab.id, 180);
      assert.equal(moved.tab.gain, 180, 'sekme seviyesi kurulmadı');
      assert.equal(moved.tab.factor, 180, 'genel seviye %100 iken çarpan farklı');
      assert.ok(moved.remembered.some((entry) => entry.host === 'novus-boost.test'), 'alan seviyesi anımsanmadı');
      assert.equal(moved.tab.sources, 1, 'sayfadaki ses öğesi kazanca bağlanmadı: ' + JSON.stringify(moved.tab));
      assert.equal(moved.tab.engaged, true, 'yükseltme devreye girmedi: ' + moved.tab.reason);

      /* Read the page out loud, without re-injecting: this is the graph the site is actually running. */
      const page = await view.webContents.executeJavaScript('window.__novusGain ? window.__novusGain.read() : null');
      assert.ok(page, 'sayfa betiği hiç kurulmadı');
      assert.equal(page.target, 1.8, 'sayfaya giden kazanç farklı: ' + JSON.stringify(page));
      assert.equal(page.running, true, 'AudioContext çalışmıyor: ' + page.reason);
      assert.equal(page.engaged, true, 'yükseltme devreye girmedi: ' + page.reason);
      assert.equal(page.failed, 0, 'sayfa grafiğinde başarısız düğüm var');
      assert.equal(page.skipped, 0, 'yerel ses öğesi cross-origin sayıldı');

      /* A player that attaches its media long after the page was boosted is the normal case on real sites,
         and nothing injects here — only the watched document tree can pick the element up. */
      const late = await view.webContents.executeJavaScript(`(() => {
        const el = document.createElement('audio');
        el.src = '${player}';
        document.body.appendChild(el);
        return document.querySelectorAll('audio, video').length;
      })()`, { userGesture: true });
      assert.equal(late, 2, 'sayfaya ikinci ses öğesi eklenemedi');
      await new Promise((resolve) => setTimeout(resolve, 700));
      const grown = await view.webContents.executeJavaScript('window.__novusGain.read()');
      assert.equal(grown.media, 2, 'sayfadaki ses öğeleri sayılmadı');
      assert.equal(grown.sources, 2, 'geç gelen ses öğesi gain node a bağlanmadı: ' + JSON.stringify(grown));

      const told = await audio.read(tab.id);
      assert.equal(told.ok, true, 'main tarafı sayfayı okuyamadı');
      assert.equal(told.tab.media, 2, 'sekme satırı sayfa raporunu taşımıyor');

      /* %100 has to be reversible — routing cannot be undone, so the element is handed back to the output. */
      const back = await audio.resetTab(tab.id);
      assert.equal(back.tab.factor, 100, 'sıfırlama çarpanı geri almadı');
      const after = await view.webContents.executeJavaScript('window.__novusGain.read()');
      assert.equal(after.target, 1, 'sayfa hâlâ yükseltilmiş');
      assert.equal(after.engaged, false, 'sayfa %100 e dönmedi');
      assert.equal(after.sources, 0, 'ses öğeleri kazançtan çıkarılmadı');

      tabs.disposeAll();
      assert.equal(audio.status().live, 0, 'kapanan sekme yükselticide bırakıldı');
      await audio.resetAll();
      assert.equal(audio.status().remembered.length, 0, 'test profili anımsatıcıyı kirli bıraktı');
    });

    /*
      1.1.0: the two surfaces of the booster, driven as the user drives them. One level, two controls — the
      knob in the browser toolbar and the row in the settings card read the same live state, so moving one
      has to move the other, and the general slider has to multiply the tab it is applied to.
    */
    await check('volume booster card and the toolbar knob move the same tab', async () => {
      tabs.disposeAll();
      await audio.resetAll();
      const tab = tabs.createTab(`data:text/html,${encodeURIComponent('<body>Novus</body>')}`);
      audio.register(tab.id, tabs.viewOf(tab.id).webContents, 'https://novus-boost.test/oyun');
      const seen = await probe(`(async () => {
        const wait = async (fn, ms = 9000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
          return false;
        };
        const setValue = (el, value) => {
          Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, String(value));
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        const row = '[data-audio-tab="${tab.id}"]';

        location.hash = '#/browser';
        if (!await wait(() => document.querySelector('[data-audio-boost="${tab.id}"]'))) return { ok: false, reason: 'toolbar düğmesi çizilmedi' };
        const knob = document.querySelector('[data-audio-boost="${tab.id}"]');
        if (knob.getAttribute('data-audio-gain') !== '100') return { ok: false, reason: 'düğme birlik seviyede başlamadı', gain: knob.getAttribute('data-audio-gain') };
        setValue(document.querySelector('[data-audio-slider]'), 220);
        if (!await wait(() => document.querySelector('[data-audio-boost]')?.getAttribute('data-audio-factor') === '220')) {
          return { ok: false, reason: 'sekme seviyesi main tarafa ulaşmadı' };
        }
        const readout = document.querySelector('[data-audio-value]')?.textContent ?? '';
        if (!document.querySelector('[data-audio-reset]')) return { ok: false, reason: 'düğmeyi geri alma çıkmadı' };

        location.hash = '#/settings';
        if (!await wait(() => document.querySelector('[data-audio-card]'))) return { ok: false, reason: 'kart çizilmedi' };
        if (!await wait(() => document.querySelector(row))) return { ok: false, reason: 'açık sekmenin satırı yok' };
        if (!document.querySelector('[data-audio-toggle] [role="switch"]')) return { ok: false, reason: 'genel anahtar yok' };
        if (!document.querySelector('[data-audio-recheck]') || !document.querySelector('[data-audio-reset-all]')) return { ok: false, reason: 'eylem düğmeleri yok' };
        if (!document.querySelector('[data-audio-remember]')) return { ok: false, reason: 'anımsanan alan listelenmedi' };
        if (document.querySelector(row).getAttribute('data-audio-tab-gain') !== '220') {
          return { ok: false, reason: 'kart toolbar daki seviyeyi görmedi', gain: document.querySelector(row).getAttribute('data-audio-tab-gain') };
        }

        setValue(document.querySelector('[data-audio-master]'), 150);
        if (!await wait(() => document.querySelector('[data-audio-master-value]')?.textContent === '150%')) return { ok: false, reason: 'genel seviye işlenmedi' };
        if (!await wait(() => document.querySelector(row)?.getAttribute('data-audio-tab-factor') === '330')) {
          return { ok: false, reason: 'çarpan satıra yansımadı', factor: document.querySelector(row)?.getAttribute('data-audio-tab-factor') };
        }
        document.querySelector('[data-audio-recheck]')?.click();

        const toggle = document.querySelector('[data-audio-toggle] [role="switch"]');
        const state = toggle.getAttribute('data-state');
        toggle.click();
        if (!await wait(() => document.querySelector(row)?.getAttribute('data-audio-tab-state') === 'off')) {
          return { ok: false, reason: 'anahtar satıra işlenmedi', at: document.querySelector(row)?.getAttribute('data-audio-tab-state') };
        }
        toggle.click();
        if (!await wait(() => toggle.getAttribute('data-state') === state)) return { ok: false, reason: 'anahtar geri alınamadı' };

        document.querySelector('[data-audio-reset-all]')?.click();
        if (!await wait(() => document.querySelector(row)?.getAttribute('data-audio-tab-gain') === '100'
          && document.querySelector('[data-audio-master-value]')?.textContent === '100%'
          && !document.querySelector('[data-audio-remember]'))) {
          return { ok: false, reason: 'hepsini sıfırla işe yaramadı' };
        }
        location.hash = '#/hub';
        return { ok: true, readout, state };
      })()`);
      assert.ok(seen?.ok, `ses yükseltici arayüzü: ${JSON.stringify(seen)}`);
      assert.equal(seen.readout.trim(), '220%', 'toolbar seviye okuması farklı');
      /* The card wrote through the bridge and then cleared it again; main has to agree with both halves. */
      assert.equal(audio.level(tab.id), 100, 'sıfırlama main tarafta sekmede kaldı');
      assert.equal(audio.status().master, 100, 'sıfırlama genel seviyeyi bırakmadı');
      assert.equal(audio.status().remembered.length, 0, 'sıfırlama anımsatıcıyı temizlemedi');
      tabs.disposeAll();
      assert.equal(audio.status().live, 0, 'test sekmeleri yükselticide kaldı');
    });
    /* The five structures used to be reviewed with zero open tabs, which hid a crash
       in the tab label helper — so paint real tabs and count what came out. */
    await check('every tab structure paints real tabs', async () => {
      tabs.disposeAll();
      tabs.createTab('about:blank');
      tabs.createTab('about:blank');
      tabs.createTab('about:blank');
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 4000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        const expected = { pills: 3, chrome: 3, compact: 3, vertical: 3, switcher: 1 };
        const seen = {};
        for (const id of Object.keys(expected)) {
          location.hash = '#/settings';
          if (!await wait(() => document.querySelector('[data-tablayout="' + id + '"]'))) return { ok: false, at: id, reason: 'seçici çizilmedi' };
          document.querySelector('[data-tablayout="' + id + '"]').click();
          location.hash = '#/browser';
          if (!await wait(() => document.querySelectorAll('[data-view="browser"] [data-tab-layout="' + id + '"] [data-tab-id]').length >= expected[id])) {
            return { ok: false, at: id, reason: 'sekme çizilmedi: ' + document.querySelectorAll('[data-view="browser"] [data-tab-id]').length + '/' + expected[id] };
          }
          seen[id] = document.querySelectorAll('[data-view="browser"] [data-tab-id]').length;
        }
        location.hash = '#/settings';
        await wait(() => document.querySelector('[data-tablayout="pills"]'), 1500);
        document.querySelector('[data-tablayout="pills"]')?.click();
        location.hash = '#/hub';
        return { ok: Object.keys(seen).length === 5, seen };
      })()`);
      tabs.disposeAll();
      assert.ok(result?.ok, `gerçek sekme çizimi doğrulanamadı: ${JSON.stringify(result)}`);
    });

    /* 0.5.0: tabs reorder by drag & drop and close on middle click. */
    await check('tabs reorder via drag and close on middle click', async () => {
      tabs.disposeAll();
      const a = tabs.createTab('about:blank').id;
      const b = tabs.createTab('about:blank').id;
      const c = tabs.createTab('about:blank').id;
      const main = tabs.reorder([c, a, b, 9999]);
      assert.deepEqual(main.tabs.map((tab) => tab.id), [c, a, b], 'ana süreç sıralaması hatalı');
      assert.equal(tabs.activeId, c);

      const result = await probe(`(async () => {
        const wait = async (fn, ms = 4000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        const order = () => [...document.querySelectorAll('[data-view="browser"] [data-tab-id]')].map((el) => el.getAttribute('data-tab-id'));
        location.hash = '#/browser';
        if (!await wait(() => order().length === 3)) return { ok: false, step: 'render', order: order() };
        const before = order();
        const first = document.querySelector('[data-tab-id="' + before[0] + '"]');
        const last = document.querySelector('[data-tab-id="' + before[2] + '"]');
        const make = (type) => {
          let dt = null;
          try { dt = new DataTransfer(); } catch { /* synthetic event without payload */ }
          return dt
            ? new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt })
            : new Event(type, { bubbles: true, cancelable: true });
        };
        first.dispatchEvent(make('dragstart'));
        await new Promise((r) => setTimeout(r, 90));
        last.dispatchEvent(make('dragover'));
        await new Promise((r) => setTimeout(r, 90));
        last.dispatchEvent(make('drop'));
        first.dispatchEvent(make('dragend'));
        const expectOrder = [before[1], before[2], before[0]];
        if (!await wait(() => { const cur = order(); return cur.length === 3 && cur.every((id, i) => id === expectOrder[i]); }, 3000)) {
          return { ok: false, step: 'reorder', before, order: order(), expectOrder };
        }
        const victim = document.querySelector('[data-tab-id="' + expectOrder[0] + '"]');
        victim.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
        if (!await wait(() => order().length === 2, 3000)) return { ok: false, step: 'auxclose', order: order() };
        return { ok: true, before, after: order() };
      })()`);
      assert.ok(result?.ok, `sekme etkileşimi başarısız: ${JSON.stringify(result)}`);
      assert.deepEqual(result.after, [String(b), String(c)], 'orta tıkla kapatma yanlış sekmeyi kapattı');
      assert.deepEqual(tabs.snapshot().tabs.map((tab) => tab.id), [b, c], 'kapatma/sıralama ana sürece yansımadı');
      tabs.disposeAll();
      await probe(`(async () => { location.hash = '#/hub'; await new Promise((r) => setTimeout(r, 500)); return true; })()`);
    });

    /* A WebContentsView is a child window: it composites above the app's own DOM, so a
       popup that reaches into the tab rectangle used to be swallowed by the page. The
       shell now hides the view while any overlay is mounted — assert exactly that. */
    await check('popups step aside in front of the embedded page', async () => {
      tabs.createTab('about:blank');
      /* Baseline: the shell has to show the view before anything hides it, otherwise the
         asserts below could pass because a leftover overlay from an earlier check is
         still registered — that is exactly the leak this page had. */
      const baseline = await probe(`(async () => {
        const wait = async (fn, ms = 3000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        location.hash = '#/browser';
        await wait(() => document.querySelector('[data-tab-host]'));
        await new Promise((r) => setTimeout(r, 250));
        return {
          page: document.querySelector('[data-page]')?.getAttribute('data-page') ?? 'yok',
          overlays: document.documentElement.dataset.overlays ?? 'yok',
          suggest: Boolean(document.querySelector('[data-omni-suggest]')),
          select: document.querySelectorAll('[data-select-content]').length,
          dialog: document.querySelectorAll('[role="dialog"]').length,
        };
      })()`);
      assert.ok(tabs.attached, `menü açılmadan gömülü sekme görünmüyordu: ${JSON.stringify(baseline)}`);
      const opened = await probe(`(async () => {
        const wait = async (fn, ms = 3000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        location.hash = '#/browser';
        if (!await wait(() => document.querySelector('[data-select="layout"]'))) return { ok: false, reason: 'tetikleyici yok' };
        const trigger = document.querySelector('[data-select="layout"]');
        trigger.focus();
        trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        if (!await wait(() => document.querySelector('[data-select-content]'))) return { ok: false, reason: 'liste açılmadı' };
        const panel = document.querySelector('[data-select-content]');
        return {
          ok: true,
          rows: panel.querySelectorAll('[role="option"]').length,
          // The list has to fit above the fold, otherwise it is truncated by the window.
          inside: panel.getBoundingClientRect().bottom <= window.innerHeight,
          width: Math.round(panel.getBoundingClientRect().width),
          // The user complaint this whole pass fixes: hint text cut off inside the panel.
          clipped: [...panel.querySelectorAll('[data-select-hint]')]
            .filter((hint) => hint.scrollWidth > hint.clientWidth + 1)
            .map((hint) => hint.textContent.trim()),
          // …and the mirror case: a row wider than the panel would be eaten by its
          // own overflow-hidden instead of being read.
          spills: panel.scrollWidth > panel.clientWidth + 1,
        };
      })()`);
      assert.ok(opened?.ok, `açılır liste açılamadı: ${JSON.stringify(opened)}`);
      assert.equal(opened.rows, 5, 'sekme yapısı listesi eksik');
      assert.ok(opened.inside, 'liste pencereden taşıyor');
      assert.ok(opened.width >= 280, `liste çok dar: ${opened.width}px`);
      assert.deepEqual(opened.clipped, [], `açıklama satırı kesiliyor: ${JSON.stringify(opened.clipped)}`);
      assert.ok(!opened.spills, 'satırlar panelin dışına taşıyor');
      assert.equal(tabs.attached, null, 'gömülü sayfa açılır listenin üstünde kaldı');
      const closed = await probe(`(async () => {
        const wait = async (fn, ms = 2000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        const stateBefore = document.querySelector('[data-select-content]')?.getAttribute('data-state') ?? 'yok';
        const focused = (document.activeElement?.tagName ?? 'yok') + ':' + (document.activeElement?.getAttribute?.('role') ?? '-');
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        const still = await wait(() => !document.querySelector('[data-select-content]'), 1200);
        return { still, stateBefore, focused, stateAfter: document.querySelector('[data-select-content]')?.getAttribute('data-state') ?? 'gitti' };
      })()`);
      assert.ok(closed?.still, `menü Escape ile kapanmadı: ${JSON.stringify(closed)}`);
      let back = null;
      for (let i = 0; i < 40 && !back; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        back = tabs.attached;
      }
      assert.ok(back, `menü kapanınca gömülü sekme geri gelmedi (aktif: ${tabs.activeId}, sekmeler: ${tabs.snapshot().tabs.length})`);
      /* The same panel has to behave inside a settings column, where the trigger is
         full width and sits close to the right edge of the window. */
      const settingsMenu = await probe(`(async () => {
        const wait = async (fn, ms = 3000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        location.hash = '#/settings';
        if (!await wait(() => document.querySelector('[data-select="openmode"]'))) return { ok: false, reason: 'ayar seçicisi yok' };
        const trigger = document.querySelector('[data-select="openmode"]');
        trigger.focus();
        trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        if (!await wait(() => document.querySelector('[data-select-content]'))) return { ok: false, reason: 'ayar listesi açılmadı' };
        const box = document.querySelector('[data-select-content]').getBoundingClientRect();
        const verdict = {
          ok: true,
          rows: document.querySelectorAll('[data-select-content] [role="option"]').length,
          insideX: box.left >= 8 && box.right <= window.innerWidth - 8,
          insideY: box.top >= 0 && box.bottom <= window.innerHeight,
          width: Math.round(box.width),
        };
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        await wait(() => !document.querySelector('[data-select-content]'), 1500);
        location.hash = '#/browser';
        return verdict;
      })()`);
      assert.ok(settingsMenu?.ok, `ayar sayfası açılır listesi doğrulanamadı: ${JSON.stringify(settingsMenu)}`);
      assert.equal(settingsMenu.rows, 4, 'açılış biçimi listesi eksik');
      assert.ok(settingsMenu.insideX, `liste pencereden sağa taşıyor: ${settingsMenu.width}px`);
      assert.ok(settingsMenu.insideY, 'liste pencereden aşağı taşıyor');
      // Radix keeps closed select content mounted on purpose, so a mount-based
      // registration would leak one overlay per select and hide the page forever.
      const tally = await probe(`(document.documentElement.dataset.overlays ?? 'yok').trim()`);
      assert.ok(String(tally).startsWith('0'), `açılır liste kaydı bırakıldı: ${tally}`);
      tabs.disposeAll();
    });

    /* 1.2.0: indirme yöneticisi arayüzü. Düğme araç çubuğunda; panel açıkken gömülü sayfa overlay
       sayacıyla kenara çekilir, satırlar main'deki listeden gelir ve Escape paneli kapatıp sayfayı
       geri verir. Seed satırları gerçek bir indirmeye dokunmadan dört durumu da boyar. */
    await check('browser: downloads button opens the panel and the tab view steps aside', async () => {
      const dict = require(`../shared/locales/${lang.currentLang()}.json`);
      const root = path.join(os.tmpdir(), 'novus-selftest-downloads-ui');
      wipe(root);
      fs.mkdirSync(root, { recursive: true });
      const before = JSON.parse(JSON.stringify(store.get().downloads ?? []));
      const now = Date.now();
      const total = 5 * 1024 * 1024;
      const seed = (id, filename, state, extra = {}) => ({
        id,
        filename,
        url: `https://example.com/${filename}`,
        savePath: path.join(root, filename),
        mime: 'application/octet-stream',
        totalBytes: total,
        receivedBytes: state === 'completed' ? total : 2 * 1024 * 1024,
        state,
        paused: false,
        canResume: false,
        startedAt: now - 1000,
        endedAt: 0,
        speed: 0,
        ...extra,
      });
      store.update((data) => {
        data.downloads = [
          seed('dl-ui-progress', 'surucu.exe', 'progressing', { startedAt: now - 1000, speed: 204800 }),
          seed('dl-ui-paused', 'arsiv.zip', 'paused', { startedAt: now - 2000, paused: true, canResume: true }),
          seed('dl-ui-done', 'rapor.pdf', 'completed', { startedAt: now - 6000, endedAt: now - 3000 }),
          seed('dl-ui-cancel', 'iptal.bin', 'cancelled', { startedAt: now - 9000, endedAt: now - 7000 }),
        ];
      });
      const opened = tabs.createTab('about:blank', { activate: true });
      assert.ok(opened?.id, `sekme açılamadı: ${JSON.stringify(opened)}`);
      const until = async (fn, ms = 9000) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) { if (fn()) return true; await new Promise((resolve) => setTimeout(resolve, 100)); }
        return false;
      };
      try {
        assert.ok(await until(() => tabs.attached != null), 'gömülü sekme bağlanmadı');
        const first = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          location.hash = '#/browser';
          if (!await wait(() => document.querySelector('[data-downloads-toggle]'))) return { ok: false, reason: 'indirme düğmesi yok' };
          const toggle = document.querySelector('[data-downloads-toggle]');
          const aria = toggle.getAttribute('aria-label') ?? '';
          toggle.click();
          if (!await wait(() => document.querySelector('[data-downloads-panel]'))) return { ok: false, reason: 'panel açılmadı' };
          await wait(() => document.querySelectorAll('[data-download-row]').length >= 4);
          await wait(() => (document.documentElement.dataset.overlays ?? '').includes('downloads'), 3000);
          const rows = [...document.querySelectorAll('[data-download-row]')].map((row) => ({
            id: row.getAttribute('data-download-id'),
            state: row.getAttribute('data-download-state'),
            label: row.querySelector('[data-download-state-label]')?.textContent?.trim() ?? '',
            text: row.innerText,
            pause: Boolean(row.querySelector('[data-download-pause]')),
            resume: Boolean(row.querySelector('[data-download-resume]')),
            cancel: Boolean(row.querySelector('[data-download-cancel]')),
            open: Boolean(row.querySelector('[data-download-open]')),
            reveal: Boolean(row.querySelector('[data-download-reveal]')),
            remove: Boolean(row.querySelector('[data-download-remove]')),
            speed: Boolean(row.querySelector('[data-download-speed]')),
          }));
          const panel = document.querySelector('[data-downloads-panel]');
          if (!panel) return { ok: false, reason: 'panel kayboldu' };
          const box = panel.getBoundingClientRect();
          return {
            ok: rows.length >= 4,
            aria,
            panelText: panel.innerText ?? '',
            inside: box.left >= -1 && box.right <= window.innerWidth + 1 && box.top >= -1 && box.bottom <= window.innerHeight + 1,
            overlays: (document.documentElement.dataset.overlays ?? '').trim(),
            dir: document.querySelector('[data-downloads-dir]')?.textContent?.trim() ?? '',
            badge: document.querySelector('[data-downloads-active]')?.textContent?.trim() ?? '',
            clearDisabled: Boolean(document.querySelector('[data-download-clear]')?.disabled),
            rows,
          };
        })()`);
        assert.ok(first?.ok, `indirmeler paneli açılamadı: ${JSON.stringify(first)}`);
        assert.equal(first.aria, dict['dl.toggleAria'], 'indirme düğmesinin etiketi sözlükle uyuşmuyor');
        assert.ok(first.panelText.includes(dict['dl.title']), 'panel başlığı çizilmedi');
        assert.ok(first.panelText.includes(dict['dl.active'].replace('{count}', '2')), 'süren indirme rozeti yok');
        assert.ok(first.dir.startsWith(dict['dl.dirHint'].split('{')[0].trim()), `kayıt klasörü satırı yok: ${JSON.stringify(first.dir)}`);
        assert.equal(first.badge, '2', `araç çubuğu rozeti süren sayısını göstermiyor: ${JSON.stringify(first.badge)}`);
        assert.ok(first.inside, `indirme paneli pencereden taşıyor: ${JSON.stringify({ inside: first.inside })}`);
        assert.ok(first.overlays.split(' ').includes('downloads:1'), `panel overlay kaydı yok: ${first.overlays}`);
        assert.ok(await until(() => tabs.attached == null), 'panel açıkken gömülü sayfa kenara alınmadı');
        assert.equal(first.clearDisabled, false, 'temizleme düğmesi geçmiş varken kapalı');
        assert.equal(first.rows.length, 4, `satır sayısı yanlış: ${first.rows.length}`);
        assert.deepEqual(first.rows.map((row) => row.id), ['dl-ui-progress', 'dl-ui-paused', 'dl-ui-done', 'dl-ui-cancel'], 'satır sırası canlıyı üste koymadı');
        const byId = Object.fromEntries(first.rows.map((row) => [row.id, row]));
        const stateText = (state) => dict[`dl.state.${state}`];
        const progress = byId['dl-ui-progress'];
        assert.equal(progress?.state, 'progressing', 'süren satır çizilmedi');
        assert.equal(progress.label, stateText('progressing'), 'süren satır etiketi sözlükle uyuşmuyor');
        assert.ok(progress.pause && progress.cancel, 'süren satırda duraklat/iptal yok');
        assert.ok(!progress.open && !progress.reveal && !progress.remove && !progress.resume, 'süren satırda yanlış eylem var');
        assert.ok(progress.speed, 'süren satır hızı göstermiyor');
        const paused = byId['dl-ui-paused'];
        assert.equal(paused?.state, 'paused', 'durak satırı çizilmedi');
        assert.equal(paused.label, stateText('paused'), 'durak satırı etiketi sözlükle uyuşmuyor');
        assert.ok(paused.resume && paused.cancel && !paused.pause && !paused.remove, 'durak satırının eylemleri yanlış');
        const done = byId['dl-ui-done'];
        assert.equal(done?.state, 'completed', 'tamamlanan satır çizilmedi');
        assert.equal(done.label, stateText('completed'), 'tamamlanan satır etiketi sözlükle uyuşmuyor');
        assert.ok(done.open && done.reveal && done.remove && !done.cancel, 'tamamlanan satırın eylemleri yanlış');
        assert.ok(done.text.includes('MB'), `tamamlanan satır boyut göstermiyor: ${JSON.stringify(done.text)}`);
        const cancelled = byId['dl-ui-cancel'];
        assert.equal(cancelled?.state, 'cancelled', 'iptal satırı çizilmedi');
        assert.equal(cancelled.label, stateText('cancelled'), 'iptal satırı etiketi sözlükle uyuşmuyor');
        assert.ok(cancelled.remove && !cancelled.cancel && !cancelled.open && !cancelled.reveal, 'iptal satırının eylemleri yanlış');

        const second = await probe(`(async () => {
          const wait = async (fn, ms = 6000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const row = document.querySelector('[data-download-id="dl-ui-cancel"]');
          const remove = row?.querySelector('[data-download-remove]');
          if (!remove) return { ok: false, reason: 'kaldırma düğmesi yok' };
          remove.click();
          const gone = await wait(() => !document.querySelector('[data-download-id="dl-ui-cancel"]'));
          const kept = document.querySelectorAll('[data-download-row]').length;
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          const closed = await wait(() => !document.querySelector('[data-downloads-panel]'));
          await new Promise((r) => setTimeout(r, 250));
          return { ok: gone && closed, gone, closed, kept, overlays: (document.documentElement.dataset.overlays ?? '').trim() };
        })()`);
        assert.ok(second?.ok, `panel satır kaldırma ya da Escape ile kapanmadı: ${JSON.stringify(second)}`);
        assert.equal(second.kept, 3, 'kaldırma sonrası satır sayısı yanlış');
        assert.ok(/^0(\s|$)/.test(second.overlays), `panel kapanınca overlay kaydı kaldı: ${second.overlays}`);
        const history = store.get().downloads ?? [];
        assert.ok(!history.some((row) => row.id === 'dl-ui-cancel'), 'kaldırılan satır geçmişte kaldı');
        assert.ok(history.some((row) => row.id === 'dl-ui-done'), 'geçmişteki diğer satırlar düştü');
        assert.ok(await until(() => tabs.attached != null), 'panel kapanınca gömülü sayfa geri gelmedi');
      } finally {
        tabs.close(opened.id);
        await probe(`(async () => { location.hash = '#/hub'; await new Promise((r) => setTimeout(r, 300)); return true; })()`);
        store.update((data) => { data.downloads = before; });
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    /* 1.2.0: bul çubuğu. Ctrl+F çubuğu açar, yazılan sorgu sayfadaki eşleşmeleri sayar, Enter ve
       Shift+Enter sayaçta gezdirir, Escape çubuğu kapatır. Çubuk gömülü görünümün dışında kaldığı
       için sayfa kenara çekilmez (overlay sayacı sıfır kalır). */
    await check('browser: Ctrl+F find bar counts matches and steps through them', async () => {
      const dict = require(`../shared/locales/${lang.currentLang()}.json`);
      tabs.disposeAll();
      const html = '<!doctype html><meta charset="utf-8"><body><p>novus alpha novus beta novus gamma novus delta novus omega</p></body>';
      const tab = tabs.createTab(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, { activate: true });
      assert.ok(tab?.id, `sekme açılamadı: ${JSON.stringify(tab)}`);
      const wc = tabs.viewOf(tab.id).webContents;
      try {
        const ready = Date.now() + 8000;
        while (Date.now() < ready) {
          if (!wc.isLoading() && (await wc.executeJavaScript('document.readyState').catch(() => '')) === 'complete') break;
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
        const first = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const setValue = (input, value) => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
          };
          location.hash = '#/browser';
          if (!await wait(() => document.querySelector('[data-tab-host]'))) return { ok: false, reason: 'tarayıcı çizilmedi' };
          if (!await wait(() => document.querySelector('[data-tab-id]'))) return { ok: false, reason: 'sekme şeridi çizilmedi' };
          if (document.querySelector('[data-find-bar]')) return { ok: false, reason: 'çubuk önceden açık' };
          const state = () => ({
            view: document.querySelector('[data-view]')?.getAttribute('data-view') ?? '',
            rows: document.querySelectorAll('[data-tab-id]').length,
            act: document.querySelectorAll('[data-tab-id][data-tab-active]').length,
            host: Boolean(document.querySelector('[data-tab-host]')),
            overlays: (document.documentElement.dataset.overlays ?? '0').trim(),
          });
          /* Şerit henüz çizilirken gönderilen tek tuş bazen kayboluyor (sayfa geçişinin son
             karesi): kullanıcı gibi tekrar basılır ve açılmazsa DOM durumu bildirilir (1.3.0). */
          let opened = false;
          let tries = 0;
          while (!opened && tries < 4) {
            tries += 1;
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
            opened = await wait(() => document.querySelector('[data-find-bar]'), tries === 1 ? 1500 : 1200);
          }
          if (!opened) return { ok: false, reason: 'Ctrl+F çubuğu açmadı', tries, state: state() };
          const input = document.querySelector('[data-find-input]');
          if (!input) return { ok: false, reason: 'girdi yok' };
          setValue(input, 'novus');
          if (!await wait(() => document.querySelector('[data-find-count]')?.textContent?.trim() === '1/5')) return { ok: false, reason: 'sayaç 1/5 olmadı: ' + (document.querySelector('[data-find-count]')?.textContent ?? 'yok') };
          const focused = document.activeElement === document.querySelector('[data-find-input]');
          const firstCount = document.querySelector('[data-find-count]').textContent.trim();
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
          if (!await wait(() => document.querySelector('[data-find-count]')?.textContent?.trim() === '2/5')) return { ok: false, reason: 'Enter sonraki eşleşmeye geçmedi: ' + (document.querySelector('[data-find-count]')?.textContent ?? 'yok') };
          const secondCount = document.querySelector('[data-find-count]').textContent.trim();
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }));
          if (!await wait(() => document.querySelector('[data-find-count]')?.textContent?.trim() === '1/5')) return { ok: false, reason: 'Shift+Enter geri dönmedi: ' + (document.querySelector('[data-find-count]')?.textContent ?? 'yok') };
          document.querySelector('[data-find-next]')?.click();
          if (!await wait(() => document.querySelector('[data-find-count]')?.textContent?.trim() === '2/5')) return { ok: false, reason: 'sonraki düğmesi çalışmadı' };
          return { ok: true, focused, firstCount, secondCount, prevDisabled: Boolean(document.querySelector('[data-find-prev]')?.disabled), overlays: (document.documentElement.dataset.overlays ?? '0').trim(), placeholder: document.querySelector('[data-find-input]')?.getAttribute('placeholder') ?? '' };
        })()`);
        assert.ok(first?.ok, `bul çubuğu: ${JSON.stringify(first)}`);
        assert.ok(first.focused, 'Ctrl+F girdiye odaklanmadı');
        assert.equal(first.firstCount, '1/5', 'ilk sayaç yanlış');
        assert.equal(first.secondCount, '2/5', 'sonraki eşleşme sayacı yanlış');
        assert.equal(first.placeholder, dict['find.placeholder'], 'bul girdisi yer tutucusu sözlükle uyuşmuyor');
        assert.ok(first.overlays.startsWith('0'), `bul çubuğu overlay kaydetti: ${first.overlays}`);
        assert.equal(first.prevDisabled, false, 'eşleşme varken önceki düğmesi kapalı');
        assert.ok(tabs.attached != null, 'bul çubuğu gömülü sayfayı kenara aldı');
        const second = await probe(`(async () => {
          const wait = async (fn, ms = 6000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const setValue = (input, value) => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
          };
          const input = document.querySelector('[data-find-input]');
          if (!input) return { ok: false, reason: 'girdi kayboldu' };
          setValue(input, 'zzzz');
          const none = await wait(() => document.querySelector('[data-find-count]')?.textContent?.trim() === ${JSON.stringify(dict['find.none'])});
          const noneText = document.querySelector('[data-find-count]')?.textContent?.trim() ?? '';
          const disabled = Boolean(document.querySelector('[data-find-prev]')?.disabled);
          if (!document.querySelector('[data-find-close]')) return { ok: false, reason: 'kapatma düğmesi yok', none };
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          const closed = await wait(() => !document.querySelector('[data-find-bar]'));
          await new Promise((r) => setTimeout(r, 200));
          return { ok: none && closed, none, closed, noneText, disabled, overlays: (document.documentElement.dataset.overlays ?? '0').trim() };
        })()`);
        assert.ok(second?.ok, `bul çubuğu kapanmadı ya da boş sonuç yazmadı: ${JSON.stringify(second)}`);
        assert.equal(second.noneText, dict['find.none'], 'eşleşme yok metni sözlükle uyuşmuyor');
        assert.equal(second.disabled, true, 'eşleşme yokken önceki düğmesi açık');
        assert.ok(second.overlays.startsWith('0'), `bul çubuğu kapanınca overlay kaldı: ${second.overlays}`);
        const cleared = await probe(`(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 250));
          const input = document.querySelector('[data-find-input]');
          return { opened: Boolean(document.querySelector('[data-find-bar]')), value: input?.value ?? '' };
        })()`);
        assert.ok(cleared?.opened, 'Ctrl+F ikinci kez çalışmadı');
        assert.equal(cleared.value, 'zzzz', 'çubuk son sorguyu hatırlamadı');
      } finally {
        tabs.close(tab.id);
        await probe(`(async () => { location.hash = '#/hub'; await new Promise((r) => setTimeout(r, 300)); return true; })()`);
      }
    });

    /* 1.2.0: sabit sekme ve sessize alma, gerçek arayüzden. Sağ tık menüsünden sabitlenen sekme
       şeridin soluna geçer, kapat düğmesini kaybeder, orta tıkla kapanmaz; araç çubuğundaki
       hoparlör düğmesi etkin sekmenin sesini main'e kadar kapatır. */
    await check('browser: pinned tabs sit left and mute toggles from the toolbar', async () => {
      const dict = require(`../shared/locales/${lang.currentLang()}.json`);
      tabs.disposeAll();
      const first = tabs.createTab('about:blank', { title: 'Bir', activate: true });
      const second = tabs.createTab('about:blank', { title: 'İki' });
      const third = tabs.createTab('about:blank', { title: 'Üç' });
      assert.ok(first?.id && second?.id && third?.id, 'sekmeler açılamadı');
      try {
        const pin = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const row = (id) => document.querySelector('[data-view="browser"] [data-tab-layout] [data-tab-id="' + id + '"]');
          location.hash = '#/browser';
          if (!await wait(() => row(${first.id}) && row(${second.id}) && row(${third.id}))) return { ok: false, reason: 'sekmeler çizilmedi' };
          if (!row(${second.id}).querySelector('[data-tab-close]')) return { ok: false, reason: 'kapat düğmesi baştan yok' };
          row(${second.id}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 180, clientY: 180 }));
          if (!await wait(() => document.querySelector('[data-tab-menu]'))) return { ok: false, reason: 'menü açılmadı' };
          const labels = [...document.querySelectorAll('[data-tab-menu] [data-menu-action]')].map((el) => el.getAttribute('data-menu-action'));
          if (!labels.includes('pin') || !labels.includes('mute')) return { ok: false, reason: 'menüde sabitle/sessize al yok', labels };
          document.querySelector('[data-tab-menu] [data-menu-action="pin"]').click();
          if (!await wait(() => row(${second.id})?.getAttribute('data-tab-pinned') === '1' && !document.querySelector('[data-tab-menu]'))) {
            return { ok: false, reason: 'sekme sabitlenmedi', at: row(${second.id})?.getAttribute('data-tab-pinned') };
          }
          if (!await wait(() => document.querySelector('[data-view="browser"] [data-tab-layout] [data-tab-id]')?.getAttribute('data-tab-id') === '${second.id}')) {
            return { ok: false, reason: 'sabit sekme başa geçmedi', order: [...document.querySelectorAll('[data-view="browser"] [data-tab-layout] [data-tab-id]')].map((el) => el.getAttribute('data-tab-id')) };
          }
          if (row(${second.id}).querySelector('[data-tab-close]')) return { ok: false, reason: 'sabit sekmede kapat düğmesi kaldı' };
          if (!row(${second.id}).querySelector('[data-tab-pin]')) return { ok: false, reason: 'sabitleme düğmesi yok' };
          row(${second.id}).dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
          await new Promise((r) => setTimeout(r, 320));
          if (!row(${second.id})) return { ok: false, reason: 'orta tık sabit sekmeyi kapattı' };
          row(${second.id}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 180, clientY: 180 }));
          if (!await wait(() => document.querySelector('[data-tab-menu] [data-menu-action="unpin"]'))) return { ok: false, reason: 'menüde sabitlemeyi kaldır yok' };
          const pinnedMenuLabels = [...document.querySelectorAll('[data-tab-menu] [data-menu-action]')].map((el) => el.getAttribute('data-menu-action'));
          if (pinnedMenuLabels.includes('close')) return { ok: false, reason: 'sabit menüde kapat var', pinnedMenuLabels };
          document.querySelector('[data-tab-menu] [data-menu-action="unpin"]').click();
          if (!await wait(() => row(${second.id}) && !row(${second.id}).getAttribute('data-tab-pinned') && !document.querySelector('[data-tab-menu]'))) {
            return { ok: false, reason: 'sabitleme kalkmadı' };
          }
          return { ok: true, labels, pinnedMenuLabels, overlays: (document.documentElement.dataset.overlays ?? '0').trim() };
        })()`);
        assert.ok(pin?.ok, `sabit sekme arayüzü: ${JSON.stringify(pin)}`);
        assert.ok(pin.labels.includes('pin') && pin.labels.includes('mute'), 'menüde yeni eylemler yok');
        assert.equal(tabs.snapshot().tabs.find((tab) => tab.id === second.id)?.pinned, false, 'sabitleme main tarafta kalkmadı');
        assert.ok(pin.overlays.startsWith('0'), `menü kapanınca overlay kaldı: ${pin.overlays}`);
        const mute = await probe(`(async () => {
          const wait = async (fn, ms = 6000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const row = (id) => document.querySelector('[data-view="browser"] [data-tab-layout] [data-tab-id="' + id + '"]');
          row(${first.id})?.click();
          /* Satır tıklaması main'e gidip geri döner; etkin işareti gelmeden düğmeye basmak başka sekmeyi susturur. */
          if (!await wait(() => row(${first.id})?.getAttribute('data-tab-active') === '1' && document.querySelector('[data-tab-mute-toggle]'))) {
            return { ok: false, reason: 'etkin sekme ilk sekmeye geçmedi', active: row(${first.id})?.getAttribute('data-tab-active') };
          }
          const before = document.querySelector('[data-tab-mute-toggle]')?.getAttribute('aria-label') ?? '';
          document.querySelector('[data-tab-mute-toggle]').click();
          if (!await wait(() => row(${first.id})?.getAttribute('data-tab-muted') === '1')) {
            return { ok: false, reason: 'satır sessiz görünmedi', at: row(${first.id})?.getAttribute('data-tab-muted') };
          }
          const indicator = Boolean(row(${first.id})?.querySelector('[data-tab-mute]'));
          const after = document.querySelector('[data-tab-mute-toggle]')?.getAttribute('aria-label') ?? '';
          return { ok: true, before, after, indicator, muteAria: ${JSON.stringify(dict['tab.mute'])}, unmuteAria: ${JSON.stringify(dict['tab.unmute'])} };
        })()`);
        assert.ok(mute?.ok, `sessize alma arayüzü: ${JSON.stringify(mute)}`);
        assert.equal(mute.before, dict['tab.mute'], 'araç çubuğu düğmesi sessiz etiketiyle başlamadı');
        assert.equal(mute.after, dict['tab.unmute'], 'araç çubuğu düğmesi sessiz duruma geçmedi');
        assert.ok(mute.indicator, 'sessiz sekmede satır göstergesi yok');
        assert.equal(tabs.snapshot().tabs.find((tab) => tab.id === first.id)?.muted, true, 'sessize alma main tarafta işlenmedi');
        assert.equal(tabs.viewOf(first.id).webContents.isAudioMuted(), true, 'sessize alma görünüme ulaşmadı');
        assert.equal(tabs.viewOf(third.id).webContents.isAudioMuted(), false, 'diğer sekme de sustu');
        const unmute = await probe(`(async () => {
          const wait = async (fn, ms = 6000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const row = (id) => document.querySelector('[data-view="browser"] [data-tab-layout] [data-tab-id="' + id + '"]');
          const button = row(${first.id})?.querySelector('[data-tab-mute]');
          if (!button) return { ok: false, reason: 'satır sessize alma düğmesi yok' };
          button.click();
          const cleared = await wait(() => row(${first.id})?.getAttribute('data-tab-muted') !== '1');
          return { ok: cleared, at: row(${first.id})?.getAttribute('data-tab-muted') };
        })()`);
        assert.ok(unmute?.ok, `satırdan ses geri açılamadı: ${JSON.stringify(unmute)}`);
        assert.equal(tabs.snapshot().tabs.find((tab) => tab.id === first.id)?.muted, false, 'ses main tarafta açılmadı');
        assert.equal(tabs.viewOf(first.id).webContents.isAudioMuted(), false, 'ses görünümde açılmadı');
      } finally {
        tabs.disposeAll();
        await probe(`(async () => { location.hash = '#/hub'; await new Promise((r) => setTimeout(r, 300)); return true; })()`);
      }
    });

    /* 1.2.0: reklam engelleyici 2.0, gerçek arayüzden. Etkin sitenin kalkanı izin listesini çevirir,
       sekmenin engellenen istek sayısı araç çubuğunda rozet olarak belirir. */
    await check('browser: site shield toggles the adblock allowlist and shows the tab counter', async () => {
      const dict = require(`../shared/locales/${lang.currentLang()}.json`);
      const savedAdBlock = JSON.parse(JSON.stringify(store.get().adBlock ?? {}));
      tabs.disposeAll();
      adblock.unallowHost('novus-ui-site.test');
      adblock.reset();
      try {
        const tab = tabs.createTab('https://novus-ui-site.test/', { title: 'Kalkan', activate: true });
        const wc = tabs.viewOf(tab.id).webContents;
        /* Sayacı önce doldur: izinli olmayan bir sayfadan gelen iki engellenen istek rozeti doğurur. */
        adblock.inspect('https://www.google-analytics.com/analytics.js', { type: 'script', pageHost: 'novus-ui-site.test', webContentsId: wc.id });
        adblock.inspect('https://stats.g.doubleclick.net/r/1', { type: 'script', pageHost: 'novus-ui-site.test', webContentsId: wc.id });
        const seen = await probe(`(async () => {
          const wait = async (fn, ms = 7000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
            return false;
          };
          location.hash = '#/browser';
          const wrap = () => document.querySelector('[data-adblock-site]');
          const ready = await wait(() => wrap() && document.querySelector('[data-tab-layout]'));
          if (!ready) return { ok: false, reason: 'kalkan görünmedi' };
          const badge = () => document.querySelector('[data-tab-blocked]');
          const counted = await wait(() => badge() && badge().getAttribute('data-tab-blocked') === '2');
          return {
            ok: counted,
            host: wrap().getAttribute('data-site-host'),
            allowed: wrap().getAttribute('data-site-allowed'),
            toggleLabel: wrap().querySelector('[data-adblock-toggle]')?.getAttribute('aria-label') ?? '',
            badge: badge()?.getAttribute('data-tab-blocked') ?? '',
            badgeTitle: badge()?.getAttribute('title') ?? '',
            overlays: document.documentElement.dataset.overlays ?? '0',
          };
        })()`);
        assert.ok(seen?.ok, `sekme sayacı rozeti görünmedi: ${JSON.stringify(seen)}`);
        assert.equal(seen.host, 'novus-ui-site.test', 'kalkan yanlış siteyi gösterdi');
        assert.equal(seen.allowed, '0', 'site baştan izinli göründü');
        assert.equal(seen.toggleLabel, dict['brw.blockSiteOn'], 'kalkan ipucu yanlış');
        assert.equal(seen.badge, '2', 'engellenen sayısı rozeti yanlış');
        assert.equal(seen.badgeTitle, dict['brw.blockCount'].replace('{count}', '2'), 'rozet ipucu yanlış');
        assert.ok(String(seen.overlays).startsWith('0'), `kalkan katman sayacını kirletti: ${seen.overlays}`);

        const on = await probe(`(async () => {
          const wait = async (fn, ms = 7000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
            return false;
          };
          const wrap = () => document.querySelector('[data-adblock-site]');
          wrap()?.querySelector('[data-adblock-toggle]')?.click();
          const toggled = await wait(() => wrap()?.getAttribute('data-site-allowed') === '1');
          return { ok: toggled, label: wrap()?.querySelector('[data-adblock-toggle]')?.getAttribute('aria-label') ?? '' };
        })()`);
        assert.ok(on?.ok, `kalkan izinli duruma geçmedi: ${JSON.stringify(on)}`);
        assert.equal(on.label, dict['brw.blockSiteOff'], 'izinli kalkan ipucu yanlış');
        assert.ok(adblock.status().allowlist.includes('novus-ui-site.test'), 'izin listesine yazılmadı');

        const off = await probe(`(async () => {
          const wait = async (fn, ms = 7000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
            return false;
          };
          const wrap = () => document.querySelector('[data-adblock-site]');
          wrap()?.querySelector('[data-adblock-toggle]')?.click();
          const toggled = await wait(() => wrap()?.getAttribute('data-site-allowed') === '0');
          return { ok: toggled };
        })()`);
        assert.ok(off?.ok, `kalkan izinden çıkmadı: ${JSON.stringify(off)}`);
        assert.equal(adblock.status().allowlist.includes('novus-ui-site.test'), false, 'izin listeden silinmedi');
      } finally {
        adblock.unallowHost('novus-ui-site.test');
        adblock.reset();
        store.update((data) => { data.adBlock = savedAdBlock; });
        adblock.reload();
        tabs.disposeAll();
        await probe(`(async () => { location.hash = '#/hub'; await new Promise((r) => setTimeout(r, 300)); return true; })()`);
      }
    });

    /* The confirm → delete → history chain, walked through the real UI. Only the sandbox
       target can be cleaned here (see the `selftest-` id rule), so this exercises the
       destructive path for real without reaching for a user folder. */
    await check('junk cleaner flow: select → confirm → clean → history', async () => {
      const root = path.join(os.tmpdir(), 'novus-selftest-ui');
      fs.rmSync(root, { recursive: true, force: true });
      fs.mkdirSync(path.join(root, 'k'), { recursive: true });
      const sand = path.join(root, 'k', 'junk.bin');
      fs.writeFileSync(sand, 'q'.repeat(3072));
      cleaner.registerTarget({ id: 'selftest-ui', label: 'Selftest arayüz kumu', roots: [root], risk: 'low' });
      const before = cleaner.history().length;

      const flow = await probe(`(async () => {
        const wait = async (fn, ms = 15000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        const pickedRows = () => [...document.querySelectorAll('[data-junk-row]')]
          .filter((row) => row.querySelector('[data-slot="checkbox"]')?.getAttribute('data-state') === 'checked')
          .map((row) => row.getAttribute('data-junk-row'));
        location.hash = '#/repair';
        if (!await wait(() => document.querySelector('[data-junk-rows]'))) return { ok: false, reason: 'çöp kartı çizilmedi' };
        if (!await wait(() => document.querySelector('[data-junk-row="selftest-ui"]'))) return { ok: false, reason: 'kum hedefi listede yok' };
        /* Leave the sandbox as the only selection: whatever the scan pre-selected is
           unticked, so a passing test can never have deleted a real folder. */
        for (const row of [...document.querySelectorAll('[data-junk-row]')]) {
          const id = row.getAttribute('data-junk-row');
          const on = pickedRows().includes(id);
          if (id === 'selftest-ui' ? !on : on) row.click();
          await new Promise((r) => setTimeout(r, 40));
        }
        if (!await wait(() => pickedRows().length === 1 && pickedRows()[0] === 'selftest-ui')) {
          return { ok: false, reason: 'yalnızca kum seçilemedi: ' + JSON.stringify(pickedRows()) };
        }
        if (!await wait(() => document.querySelector('[data-junk-clean]') && !document.querySelector('[data-junk-clean]').disabled)) {
          return { ok: false, reason: 'temizle düğmesi pasif' };
        }
        /* Cancel first: Escape has to close the dialog and leave every file alone. */
        document.querySelector('[data-junk-clean]').click();
        if (!await wait(() => document.querySelector('[data-junk-dialog]'))) return { ok: false, reason: 'onay diyaloğu açılmadı' };
        const gated = document.querySelector('[data-junk-run]')?.disabled === true;
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        if (!await wait(() => !document.querySelector('[data-junk-dialog]'), 2500)) return { ok: false, reason: 'Escape diyaloğu kapatmadı' };
        if (!gated) return { ok: false, reason: 'onay kutusu işlenmeden düğme aktif' };

        const seen = [];
        const off = window.novus.cleaner.onProgress((p) => seen.push(p.id));
        document.querySelector('[data-junk-clean]').click();
        if (!await wait(() => document.querySelector('[data-junk-dialog]'))) return { ok: false, reason: 'diyaloğu yeniden açılamadı' };
        document.querySelector('[data-junk-ack]').click();
        if (!await wait(() => document.querySelector('[data-junk-run]') && !document.querySelector('[data-junk-run]').disabled)) {
          off(); return { ok: false, reason: 'onay sonrası düğme pasif kaldı' };
        }
        document.querySelector('[data-junk-run]').click();
        if (!await wait(() => document.querySelector('[data-junk-result]'), 12000)) {
          off();
          return {
            ok: false,
            reason: 'sonuç paneli gelmedi',
            seen,
            progress: document.querySelector('[data-junk-progress]')?.innerText.replace(/\s+/g, ' ').slice(0, 70) ?? 'yok',
            dialog: Boolean(document.querySelector('[data-junk-dialog]')),
            toasts: [...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.innerText.replace(/\s+/g, ' ')).join(' | ') || 'yok',
          };
        }
        await new Promise((r) => setTimeout(r, 150));
        off();
        const out = {
          ok: true,
          gated,
          seen,
          result: document.querySelector('[data-junk-result]').innerText.replace(/\\s+/g, ' ').slice(0, 160),
          historyRows: document.querySelectorAll('[data-junk-history-row]').length,
        };
        /* RouteView uses AnimatePresence mode="wait": the old page stays mounted until its
           exit finishes. Wait for the swap so the next check gets a fresh BoostPage
           instead of clicking around in this exiting one. */
        location.hash = '#/hub';
        await wait(() => document.querySelector('[data-view="hub"]') && !document.querySelector('[data-view="boost"]'), 5000);
        return out;
      })()`);

      assert.ok(flow?.ok, `çöp temizliği akışı doğrulanamadı: ${JSON.stringify(flow)}`);
      assert.ok(flow.gated, 'onay kutusu silme düğmesini kilitlemiyor');
      assert.ok(flow.seen.includes('selftest-ui'), `ilerleme olayı renderer'a ulaşmadı: ${JSON.stringify(flow.seen)}`);
      assert.ok(!fs.existsSync(sand), 'onaylı temizlik kum dosyasını silmedi');
      assert.ok(fs.existsSync(root), 'temizlik hedef klasörü kendisini sildi');
      /* The log is capped at 8 entries and the temp profile survives between runs, so the
         promise to check is "this clean landed on top", not "the list grew". */
      const after = cleaner.history();
      assert.ok(after[0]?.ids?.includes('selftest-ui'), `en üst kayıt kum temizliği değil: ${JSON.stringify(after[0]?.ids)}`);
      assert.equal(after.length, Math.min(8, before + 1), `geçmiş boyutu beklenmedi: ${before} → ${after.length}`);
      assert.ok(after[0].deleted >= 1 && after[0].mode === 'permanent', 'kayıt içeriği hatalı');
      assert.ok(flow.historyRows >= 1, 'geçmiş arayüzde görünmüyor');
      assert.match(flow.result, /yer açıldı/);
      fs.rmSync(root, { recursive: true, force: true });
    });

    /* Yönetici adımı (0.4.0): the blocked admin targets get their own UAC dialog.
       Headless, the helper runs with -SelfTest (no prompt) and cleaner.cleanElevated()
       drops the real admin ids, so only the sandbox below is ever reached. */
    await check('admin step flow: dialog → UAC path → result → history', async () => {
      if (await cleaner.isAdmin()) {
        console.log('        ↳ süreç zaten yönetici, yönetici adımı arayüzü atlandı');
        return;
      }
      const root = path.join(os.tmpdir(), 'novus-selftest', 'elevated');
      fs.rmSync(root, { recursive: true, force: true });
      fs.mkdirSync(path.join(root, 'k'), { recursive: true });
      const sand = path.join(root, 'k', 'elev.bin');
      fs.writeFileSync(sand, 'u'.repeat(5120));
      cleaner.registerTarget({ id: 'selftest-elevated-ui', label: 'Yönetici adımı arayüz kumu', roots: [root], risk: 'low', needsAdmin: true });
      const before = cleaner.history().length;

      const flow = await probe(`(async () => {
        const wait = async (fn, ms = 30000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        const trace = [];
        const text = (sel) => { const el = document.querySelector(sel); return el ? el.innerText.replace(/\\s+/g, ' ') : ''; };
        try {
        location.hash = '#/repair';
        // A fresh card: the previous flow left a result panel behind, and this check
        // needs the newly mounted RepairPage (rows present, no result yet).
        if (!await wait(() => document.querySelector('[data-view="repair"] [data-junk-rows]') && !document.querySelector('[data-junk-result]'))) return { ok: false, reason: 'çöp kartı çizilmedi', trace };
        if (!await wait(() => document.querySelector('[data-junk-admin-panel] [data-junk-admin]'))) return { ok: false, reason: 'yönetici adımı düğmesi yok', trace };
        trace.push('admin');
        document.querySelector('[data-junk-admin]').click();
        if (!await wait(() => document.querySelector('[data-junk-dialog]'))) return { ok: false, reason: 'yönetici diyaloğu açılmadı', trace };
        trace.push('dialog');
        const dialogText = text('[data-junk-dialog]').slice(0, 200);
        const flowName = document.querySelector('[data-junk-dialog]')?.getAttribute('data-junk-flow');
        const gated = document.querySelector('[data-junk-run]')?.disabled === true;
        if (!dialogText || !flowName) return { ok: false, reason: 'diyalog okunamadı', trace, flowName, dialogText, dialogOpen: Boolean(document.querySelector('[data-junk-dialog]')) };
        const seen = [];
        const off = window.novus.cleaner.onProgress((p) => seen.push(p.id));
        document.querySelector('[data-junk-ack]')?.click();
        if (!await wait(() => document.querySelector('[data-junk-run]') && !document.querySelector('[data-junk-run]').disabled)) {
          off(); return { ok: false, reason: 'onay sonrası düğme pasif kaldı', trace };
        }
        trace.push('armed');
        document.querySelector('[data-junk-run]').click();
        if (!await wait(() => document.querySelector('[data-junk-result]'), 30000)) {
          off();
          return {
            ok: false,
            reason: 'yönetici adımı sonucu gelmedi',
            trace,
            seen,
            progress: text('[data-junk-progress]').slice(0, 90) || 'yok',
            dialog: Boolean(document.querySelector('[data-junk-dialog]')),
            toasts: [...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.innerText.replace(/\\s+/g, ' ')).join(' | ') || 'yok',
          };
        }
        trace.push('result');
        await new Promise((r) => setTimeout(r, 150));
        off();
        const out = {
          ok: true,
          gated,
          flowName,
          dialogText,
          seen,
          trace,
          result: text('[data-junk-result]').slice(0, 160),
          historyRows: document.querySelectorAll('[data-junk-history-row]').length,
        };
        location.hash = '#/hub';
        return out;
        } catch (err) {
          return { ok: false, reason: 'probe hata: ' + String(err && err.message || err), trace };
        }
      })()`);

      assert.ok(flow?.ok, `yönetici adımı akışı doğrulanamadı: ${JSON.stringify(flow)}`);
      assert.equal(flow.flowName, 'admin', 'diyalog yönetici akışında değil');
      assert.ok(flow.gated, 'onay kutusu yönetici düğmesini kilitlemiyor');
      assert.match(flow.dialogText, /UAC/);
      assert.ok(flow.seen.includes('selftest-elevated-ui'), `yönetici ilerleme olayı gelmedi: ${JSON.stringify(flow.seen)}`);
      assert.ok(!fs.existsSync(sand), 'yönetici adımı kum dosyasını silmedi');
      assert.ok(fs.existsSync(root), 'yönetici adımı hedef klasörü kendisini sildi');
      const after = cleaner.history();
      assert.ok(after[0]?.elevated === true && after[0]?.ids?.includes('selftest-elevated-ui'), `en üst kayıt yönetici adımı değil: ${JSON.stringify(after[0]?.ids)}`);
      assert.equal(after.length, Math.min(8, before + 1), `geçmiş boyutu beklenmedi: ${before} → ${after.length}`);
      assert.ok(after[0].deleted >= 1 && after[0].freed >= 5120, 'yönetici kaydı içeriği hatalı');
      assert.match(flow.result, /yer açıldı/);
      assert.match(flow.result, /yönetici adımı/);
      assert.ok(flow.historyRows >= 1, 'yönetici geçmişi arayüzde görünmüyor');
      fs.rmSync(root, { recursive: true, force: true });
    });

    /* 0.5.0: the search lab's deep additions, walked through the real UI. */
    await check('deep search UI: operators, freshness, deep plan, local hits', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 6000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 60)); }
          return false;
        };
        const setInput = (el, value) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        const opTypes = () => [...document.querySelectorAll('[data-search-op]')].map((el) => el.getAttribute('data-search-op')).sort();
        const rows = () => [...document.querySelectorAll('[data-preview-row]')];
        location.hash = '#/search';
        if (!await wait(() => document.querySelector('[data-lab-query]') && document.querySelector('[data-search-fresh="week"]') && document.querySelector('[data-search-deep]'))) {
          return { ok: false, step: 'render' };
        }
        const input = document.querySelector('[data-lab-query]');
        const freshCount = document.querySelectorAll('[data-search-fresh]').length;

        setInput(input, 'site:github.com "tek tik" -eski');
        if (!await wait(() => opTypes().join(',') === 'exclude,phrase,site')) {
          return { ok: false, step: 'ops', ops: opTypes() };
        }
        const ops = opTypes();

        setInput(input, 'site:github.com kuantum bilgisayar -eski');
        if (!await wait(() => opTypes().join(',') === 'exclude,site')) return { ok: false, step: 'ops2', ops: opTypes() };
        document.querySelector('[data-search-fresh="week"]').click();
        if (!await wait(() => rows().some((row) => row.innerText.includes('tbs=qdr:w')))) {
          return { ok: false, step: 'fresh', rows: rows().map((row) => row.innerText) };
        }
        document.querySelector('[data-search-deep]').click();
        if (!await wait(() => document.querySelectorAll('[data-preview-role="akademik"]').length >= 2 && document.querySelectorAll('[data-preview-role="tam ifade"]').length >= 1)) {
          return { ok: false, step: 'deep', roles: rows().map((row) => row.getAttribute('data-preview-role')) };
        }
        const deepRoles = rows().map((row) => row.getAttribute('data-preview-role'));
        const deepRows = rows().length;

        setInput(input, 'github');
        if (!await wait(() => document.querySelector('[data-search-local]'))) return { ok: false, step: 'local' };
        const localCount = document.querySelectorAll('[data-search-local]').length;
        const localText = document.querySelector('[data-search-local]').innerText;
        return { ok: true, freshCount, ops, deepRoles, deepRows, localCount, localText };
      })()`);
      assert.ok(result?.ok, `derin arama arayüzü başarısız: ${JSON.stringify(result)}`);
      assert.ok(result.freshCount >= 5, `tazelik çipleri eksik: ${result.freshCount}`);
      assert.deepEqual(result.ops, ['exclude', 'phrase', 'site']);
      assert.ok(result.deepRows >= 11, `derin plan satırı eksik: ${result.deepRows}`);
      assert.equal(result.deepRoles.filter((role) => role === 'akademik').length, 2, 'akademik satırlar eksik');
      assert.equal(result.deepRoles.filter((role) => role === 'tam ifade').length, 1, 'tam ifade satırı eksik');
      assert.ok(result.localCount >= 1 && /github/i.test(result.localText), 'yerel bağlantı eşleşmesi yok');
      await probe(`(async () => { location.hash = '#/hub'; await new Promise((r) => setTimeout(r, 500)); return true; })()`);
    });

    /* 0.5.0: the three new boost cards and the launcher grid mount and hydrate. */
    await check('boost cards and app launcher render with live data', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 20000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        const setInput = (el, value) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        location.hash = '#/repair';
        if (!await wait(() => document.querySelector('[data-startup-card]') && document.querySelector('[data-game-boost]') && document.querySelector('[data-proc-list]'), 6000)) {
          return { ok: false, step: 'repair-render' };
        }
        if (!await wait(() => document.querySelector('[data-startup-count]'), 20000)) return { ok: false, step: 'startup-count' };
        if (!await wait(() => document.querySelector('[data-game-toggle="gameMode"]'), 12000)) return { ok: false, step: 'game-toggle' };
        const startupCount = document.querySelector('[data-startup-count]').innerText;
        const gameRows = document.querySelectorAll('[data-game-row]').length;
        const readonly = document.querySelectorAll('[data-game-readonly]').length;
        if (!await wait(() => document.querySelectorAll('[data-proc-row]').length >= 1, 25000)) return { ok: false, step: 'proc-rows' };
        const procTotal = document.querySelectorAll('[data-proc-row]').length;
        const firstName = document.querySelector('[data-proc-row]')?.getAttribute('data-proc-name') ?? '';
        /* Rows live in CSS grids: a long command used to push the switch out of the card. */
        const overflow = ['[data-startup-card]', '[data-game-boost]', '[data-proc-list]'].map((sel) => {
          const el = document.querySelector(sel);
          return el ? { sel, sw: el.scrollWidth, cw: el.clientWidth } : { sel, missing: true };
        });
        const switchInside = [...document.querySelectorAll('[data-startup-card] [role="switch"]')].every((sw) => {
          const card = document.querySelector('[data-startup-card]')?.getBoundingClientRect();
          const rect = sw.getBoundingClientRect();
          return !card || (rect.width > 0 && rect.right <= card.right + 1);
        });
        const search = document.querySelector('[data-proc-search]');
        setInput(search, firstName);
        let filterOk = false;
        if (await wait(() => {
          const list = [...document.querySelectorAll('[data-proc-row]')];
          return list.length >= 1 && list.length <= procTotal && list.every((row) => (row.getAttribute('data-proc-name') || '').toLocaleLowerCase('tr').includes(firstName.toLocaleLowerCase('tr')));
        }, 3000)) filterOk = true;

        location.hash = '#/launcher';
        if (!await wait(() => document.querySelector('[data-app-launcher]'), 6000)) return { ok: false, step: 'launcher-render' };
        if (!await wait(() => document.querySelector('[data-app-count]') && document.querySelectorAll('[data-app-id]').length >= 1, 30000)) {
          return { ok: false, step: 'app-scan', text: (document.querySelector('[data-app-launcher]')?.innerText ?? '').slice(0, 160) };
        }
        const appCount = document.querySelector('[data-app-count]').innerText;
        const tiles = document.querySelectorAll('[data-app-id]').length;
        const launcherEl = document.querySelector('[data-app-launcher]');
        const launcherOverflow = launcherEl ? { sw: launcherEl.scrollWidth, cw: launcherEl.clientWidth } : null;
        let favToggled = false;
        const favBtn = document.querySelector('[data-app-fav]');
        if (favBtn) {
          const favId = favBtn.getAttribute('data-app-fav');
          favBtn.click();
          if (!await wait(() => document.querySelector('[data-app-fav="' + favId + '"]')?.getAttribute('aria-pressed') === 'true', 3000)) return { ok: false, step: 'fav-on' };
          document.querySelector('[data-app-fav="' + favId + '"]').click();
          if (!await wait(() => document.querySelector('[data-app-fav="' + favId + '"]')?.getAttribute('aria-pressed') === 'false', 3000)) return { ok: false, step: 'fav-off' };
          favToggled = true;
        }
        const appSearch = document.querySelector('[data-app-search]');
        setInput(appSearch, firstName.slice(0, 2) || 'a');
        await new Promise((r) => setTimeout(r, 120));
        location.hash = '#/hub';
        await new Promise((r) => setTimeout(r, 400));
        return { ok: true, startupCount, gameRows, readonly, procTotal, filterOk, appCount, tiles, favToggled, overflow, switchInside, launcherOverflow };
      })()`);
      assert.ok(result?.ok, `0.5.0 kartları doğrulanamadı: ${JSON.stringify(result)}`);
      assert.match(result.startupCount, /\d+ girdi/);
      assert.equal(result.gameRows, 4, 'oyun ayarı satırları eksik');
      assert.equal(result.readonly, 1, 'salt okunur GPU satırı eksik');
      assert.ok(result.procTotal >= 1, 'süreç satırı yok');
      assert.ok(result.filterOk, 'süreç araması süzmedi');
      assert.match(result.appCount, /\d+ uygulama/);
      assert.ok(result.tiles >= 1, 'uygulama kartı yok');
      assert.ok(result.favToggled, 'favori düğmesi yok');
      assert.ok(result.switchInside, 'başlangıç anahtarı kartın dışına taşmış');
      for (const card of result.overflow) {
        assert.ok(!card.missing && card.sw <= card.cw + 1, `kart yatay taşıyor: ${JSON.stringify(card)}`);
      }
      assert.ok(result.launcherOverflow && result.launcherOverflow.sw <= result.launcherOverflow.cw + 1, `başlatıcı yatay taşıyor: ${JSON.stringify(result.launcherOverflow)}`);
      assert.deepEqual(store.get().settings.launchFavorites ?? [], [], 'favori testi ayarlarda iz bıraktı');
    });

    /* 0.6.0: engine management through the settings UI — add, preview, edit, toggle, remove. */
    await check('engine settings: add, edit, toggle and remove through the UI', async () => {
      // The selftest profile persists between runs: clear any leftover from an aborted run.
      store.update((doc) => {
        doc.engines = (doc.engines ?? []).filter((engine) => engine.id !== 'selftesteng');
      });
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 6000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        const setInput = (el, value) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        };
        location.hash = '#/settings';
        if (!await wait(() => document.querySelector('[data-engine-card]'), 8000)) return { ok: false, step: 'mount' };
        document.querySelector('[data-engine-add]').click();
        if (!await wait(() => document.querySelector('[data-engine-add-id]'), 4000)) return { ok: false, step: 'dialog' };
        setInput(document.querySelector('[data-engine-add-id]'), 'selftesteng');
        setInput(document.querySelector('[data-engine-add-name]'), 'Selftest Motor');
        setInput(document.querySelector('[data-engine-add-template]'), 'https://example.com/search?q={q}');
        setInput(document.querySelector('[data-engine-add-shortcut]'), 'ste');
        if (!await wait(() => (document.querySelector('[data-engine-add-preview]')?.innerText ?? '').includes('novus%20test'), 2500)) return { ok: false, step: 'preview' };
        const preview = document.querySelector('[data-engine-add-preview]').innerText;
        document.querySelector('[data-engine-add-submit]').click();
        if (!await wait(() => !document.querySelector('[data-engine-add-id]'), 5000)) return { ok: false, step: 'submit' };
        setInput(document.querySelector('[data-engine-search]'), 'selftesteng');
        if (!await wait(() => document.querySelector('[data-engine-row="selftesteng"]'), 4000)) return { ok: false, step: 'row' };
        const nameSel = '[data-engine-row="selftesteng"] [data-engine-field="name"]';
        setInput(document.querySelector(nameSel), 'Selftest Motor 2');
        await new Promise((r) => setTimeout(r, 80));
        const saveBtn = document.querySelector('[data-engine-save="selftesteng"]');
        if (!saveBtn || saveBtn.disabled) return { ok: false, step: 'save-disabled' };
        saveBtn.click();
        if (!await wait(() => document.querySelector('[data-engine-row="selftesteng"]')?.getAttribute('data-engine-dirty') === '0' && document.querySelector(nameSel)?.value === 'Selftest Motor 2', 5000)) return { ok: false, step: 'save' };
        document.querySelector('[data-engine-enabled="selftesteng"]').click();
        if (!await wait(() => document.querySelector('[data-engine-enabled="selftesteng"]')?.getAttribute('aria-checked') === 'false', 5000)) return { ok: false, step: 'toggle' };
        const overflow = (() => { const el = document.querySelector('[data-engine-card]'); return el ? { sw: el.scrollWidth, cw: el.clientWidth } : null; })();
        document.querySelector('[data-engine-remove="selftesteng"]').click();
        if (!await wait(() => !document.querySelector('[data-engine-row="selftesteng"]'), 5000)) return { ok: false, step: 'remove' };
        setInput(document.querySelector('[data-engine-search]'), '');
        location.hash = '#/hub';
        await new Promise((r) => setTimeout(r, 400));
        return { ok: true, preview, overflow };
      })()`);
      assert.ok(result?.ok, `motor arayüzü başarısız: ${JSON.stringify(result)}`);
      assert.match(result.preview, /example\.com\/search\?q=novus%20test/);
      assert.ok(result.overflow && result.overflow.sw <= result.overflow.cw + 1, `motor kartı yatay taşıyor: ${JSON.stringify(result.overflow)}`);
      assert.equal(store.get().engines.find((engine) => engine.id === 'selftesteng'), undefined, 'motor kaldırılmadı');
      assert.ok(!store.get().engines.some((engine) => (engine.shortcut ?? '').toLowerCase() === 'ste'), 'kısayol izi kaldı');
    });

    /* 1.1.0 (madde 9): the brand files are only real if the shipped bundle paints them — a wrong alias,
       a tightened CSP or a missing asset all decode to a broken image instead of a failure. */
    await check('engine logos: settings rows and top bar chips paint the brand files', async () => {
      const ids = DEFAULT_ENGINES.map((engine) => engine.id);
      const result = await probe(`(async () => {
        const ids = ${JSON.stringify(ids)};
        const wait = async (fn, ms = 9000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); }
          return false;
        };
        const rowLogo = (id) => document.querySelector('[data-engine-row="' + id + '"] img[data-engine-logo="' + id + '"]');
        const chip = (id) => document.querySelector('[data-engine-strip] img[data-engine-logo="' + id + '"]');
        const bad = { id: '' };
        const painted = async (el) => {
          if (!el || !el.complete || !(el.naturalWidth > 0)) return false;
          try { await el.decode(); } catch { return false; }
          return el.getBoundingClientRect().width > 9;
        };
        const poll = async (fn, ms = 12000) => {
          const deadline = Date.now() + ms;
          for (;;) {
            const failing = await fn();
            if (!failing) return '';
            if (Date.now() > deadline) return failing;
            await new Promise((r) => setTimeout(r, 90));
          }
        };
        /* Every id is re-read on every pass: a re-render replaces the node and a stale node has no box. */
        const firstUnpainted = (find) => async () => {
          for (const id of ids) { if (!await painted(find(id))) { bad.id = id; return id; } }
          bad.id = '';
          return '';
        };
        const detail = (find) => { const el = find(bad.id); return el ? { present: true, complete: el.complete, naturalWidth: el.naturalWidth, width: Math.round(el.getBoundingClientRect().width), src: String(el.getAttribute('src') ?? '').slice(0, 30) } : { present: false }; };
        location.hash = '#/settings';
        if (!await wait(() => document.querySelector('[data-engine-card]') && chip(ids[0]), 9000)) return { ok: false, step: 'mount' };
        /* The strip lists every engine at once, so it is the cheapest way to see all thirty decode. */
        const stripBad = await poll(firstUnpainted(chip));
        if (stripBad) return { ok: false, step: 'strip', bad: stripBad, ...detail(chip) };
        const chipChips = document.querySelectorAll('[data-engine-strip] > button:has(img[data-engine-logo])').length;
        /* Only the chips are direct children; the preset buttons live in the block on the right. */
        const stripChips = document.querySelectorAll('[data-engine-strip] > button').length;
        /* Rows are paginated twelve at a time: open the tail so the last files get proven too. */
        for (let i = 0; i < 8 && document.querySelector('[data-engine-more]'); i++) {
          const before = document.querySelectorAll('[data-engine-row]').length;
          document.querySelector('[data-engine-more]').click();
          if (!await wait(() => document.querySelectorAll('[data-engine-row]').length > before, 3000)) break;
        }
        const missing = ids.filter((id) => !rowLogo(id));
        if (missing.length) return { ok: false, step: 'rows', missing };
        const rowBad = await poll(firstUnpainted(rowLogo));
        if (rowBad) return { ok: false, step: 'rows-decode', bad: rowBad, ...detail(rowLogo) };
        const rows = ids.map(rowLogo);
        const sources = new Set(rows.map((el) => el.getAttribute('src')));
        const sized = rows.map((el) => Math.round(el.getBoundingClientRect().width));
        const altless = rows.filter((el) => !el.getAttribute('alt') || !el.getAttribute('title')).length;
        location.hash = '#/hub';
        await new Promise((r) => setTimeout(r, 350));
        return { ok: true, count: ids.length, sources: sources.size, chipChips, stripChips, min: Math.min(...sized), altless };
      })()`);
      assert.ok(result?.ok, `marka dosyaları çizilmedi: ${JSON.stringify(result)}`);
      assert.equal(result.sources, result.count, 'her motorun kendi dosyası bağlanmamış');
      assert.equal(result.chipChips, result.stripChips, 'üst çip şeritinde harfli plaka kalmış');
      assert.ok(result.min >= 14, `karo çok küçük çizildi: ${result.min}px`);
      assert.equal(result.altless, 0, 'logoda erişilebilir etiket yok');
    });

    /*
     * 1.4.5: +18 sözünün arayüz karşılığı. Kapalıyken şeritte tek bir kapılı çip bile olmamalı,
     * genel `settings:set` kanalı kapıyı açmamalı, onaysız istek ana süreçte reddedilmeli; düğme
     * ancak onay kutusu işaretlenince çalışmalı ve işaretlemeden sonra 54 satır gerçekten gelmeli.
     * Kapı yine aynı bildirim satırından tek tıkla kapanmalı.
     */
    await check('adult gate: the +18 button reveals 54 engines and the notice hides them', async () => {
      const base = DEFAULT_ENGINES.length;
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 9000) => { const d = Date.now() + ms; while (Date.now() < d) { if (fn()) return true; await new Promise((r) => setTimeout(r, 80)); } return false; };
        const chips = () => document.querySelectorAll('[data-engine-strip] > button').length;
        const gatedChip = () => document.querySelector('[data-engine-strip] img[data-engine-logo="pornhub"]');
        const tags = () => document.querySelectorAll('[data-adult-tag]').length;
        const toggle = () => document.querySelector('[data-adult-toggle]');
        location.hash = '#/search';
        if (!await wait(() => toggle() && chips() > 5, 9000)) return { ok: false, step: 'mount' };
        const locked = { chips: chips(), gated: Boolean(gatedChip()), on: toggle().dataset.adultOn, notice: Boolean(document.querySelector('[data-adult-notice]')), tags: tags() };
        /* 1) genel ayar kanalı kapıyı taşıyamaz 2) onaysız istek reddedilir — ikisi de ana süreçte. */
        await window.novus.settings.set({ adultEngines: true });
        const snapshot = await window.novus.data.get();
        const smuggled = { unlocked: Boolean(snapshot.adult?.unlocked), engines: snapshot.engines?.length ?? -1, chips: chips() };
        const refused = await window.novus.engines.setAdult(true);
        /* Üçüncü sınır: düğmenin kendisi. Onay kutusu işaretlenmeden buton basılabilir değil. */
        toggle().click();
        if (!await wait(() => document.querySelector('[data-adult-gate]'), 6000)) return { ok: false, step: 'dialog' };
        const confirmBtn = document.querySelector('[data-adult-confirm]');
        const beforeAck = { disabled: Boolean(confirmBtn?.disabled) };
        document.querySelector('[data-adult-ack]').click();
        if (!await wait(() => document.querySelector('[data-adult-confirm]') && !document.querySelector('[data-adult-confirm]').disabled, 6000)) return { ok: false, step: 'ack' };
        document.querySelector('[data-adult-confirm]').click();
        if (!await wait(() => chips() === ${base} + 54 && document.querySelector('[data-adult-notice]'), 9000)) return { ok: false, step: 'reveal', chips: chips(), notice: Boolean(document.querySelector('[data-adult-notice]')) };
        const opened = { chips: chips(), gated: Boolean(gatedChip()), on: toggle().dataset.adultOn, tags: tags(), notice: document.querySelector('[data-adult-notice]').textContent, title: gatedChip()?.closest('button')?.title ?? '' };
        /* Satır geldi mi gerçekten kullanılabilir: çipe basmak onu seçili yapmalı. */
        gatedChip().closest('button').click();
        if (!await wait(() => gatedChip().closest('button').getAttribute('aria-pressed') === 'true' || /border-primary/.test(gatedChip().closest('button').className), 6000)) return { ok: false, step: 'select' };
        /* Geri kapatma: bildirim satırındaki tek düğme, onay istemeden kapanır. */
        document.querySelector('[data-adult-notice] button').click();
        if (!await wait(() => chips() === ${base} && !document.querySelector('[data-adult-notice]'), 9000)) return { ok: false, step: 'hide', chips: chips() };
        const after = { chips: chips(), gated: Boolean(gatedChip()), tags: tags(), on: toggle().dataset.adultOn };
        location.hash = '#/hub';
        await new Promise((r) => setTimeout(r, 350));
        return { ok: true, refused: typeof refused?.error === 'string', locked, smuggled, beforeAck, opened, after };
      })()`);
      assert.ok(result?.ok, `+18 arayüzü başarısız: ${JSON.stringify(result)}`);
      assert.equal(result.locked.chips, base, 'kapalıyken şerit +18 satırlarını gösteriyor');
      assert.equal(result.locked.gated, false, 'kapalıyken +18 çipi çizildi');
      assert.equal(result.locked.on, '0', 'düğme kapalıyken açık görünüyor');
      assert.equal(result.locked.notice, false, 'kapalıyken bildirim satırı var');
      assert.equal(result.locked.tags, 0, 'kapalıyken +18 rozeti çizildi');
      assert.equal(result.smuggled.unlocked, false, 'settings:set kapıyı açtı');
      assert.equal(result.smuggled.engines, base, 'settings:set sızıntı yaptı');
      assert.equal(result.smuggled.chips, base, 'ayar yaması şeridi açtı');
      assert.equal(result.refused, true, 'onaysız istek reddedilmedi');
      assert.equal(result.beforeAck.disabled, true, 'onay işaretlenmeden düğme basılabilir');
      assert.equal(result.opened.chips, base + 54, '+18 butonuna basınca motorlar gelmedi');
      assert.equal(result.opened.gated, true, 'açıldıktan sonra marka çipi yok');
      assert.equal(result.opened.on, '1', 'düğme açık durum geçmedi');
      assert.equal(result.opened.tags, 54, 'motor satırları +18 rozeti taşımıyor');
      assert.match(result.opened.title, /pornhub\.com/, 'çip adresi markasını taşımıyor');
      assert.ok(/54/.test(result.opened.notice), 'bildirim satırı sayıyı söylemiyor');
      assert.equal(result.after.chips, base, 'geri gizleme şeridi toplamadı');
      assert.equal(result.after.gated, false, 'geri gizleme sonrası +18 çipi kaldı');
      assert.equal(result.after.tags, 0, 'geri gizleme sonrası rozet kaldı');
      assert.equal(result.after.on, '0', 'düğme kapalı duruma geçmedi');
      assert.equal(store.get().settings[ADULT_SETTING], false, 'kapı açık kaldı');
    });

    /* 0.6.0: GPU driver card, scheduled-clean card (sandbox run) and game profiles CRUD. */
    await check('GPU, scheduled clean and profiles cards render and act', async () => {
      const schedRoot = path.join(os.tmpdir(), `novus-sched-ui-${process.pid}`);
      fs.rmSync(schedRoot, { recursive: true, force: true });
      fs.mkdirSync(schedRoot, { recursive: true });
      fs.writeFileSync(path.join(schedRoot, 'ui.tmp'), Buffer.alloc(128));
      cleaner.registerTarget({ id: 'selftest-sched-ui', label: 'Sandbox UI zamanlanmış', roots: [schedRoot], risk: 'low' });
      try {
        const result = await probe(`(async () => {
          const wait = async (fn, ms = 8000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const setInput = (el, value) => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(el, value);
            el.dispatchEvent(new Event('input', { bubbles: true }));
          };
          /* 1.1.0 (madde 7): the driver card stayed on the information panel, the weekly job and the
             profiles moved to Onar with everything else that writes. */
          location.hash = '#/boost';
          if (!await wait(() => document.querySelector('[data-gpu-card]') && document.querySelector('[data-info-panel]'), 7000)) return { ok: false, step: 'panel-cards' };
          if (!await wait(() => document.querySelector('[data-gpu-card]')?.innerText.length > 40, 20000)) return { ok: false, step: 'gpu-load' };
          const gpuRows = document.querySelectorAll('[data-gpu-row]').length;
          const gpuStatuses = [...document.querySelectorAll('[data-gpu-row]')].map((row) => row.getAttribute('data-gpu-status'));
          const overflowGpu = (() => { const el = document.querySelector('[data-gpu-card]'); return el ? { sel: '[data-gpu-card]', sw: el.scrollWidth, cw: el.clientWidth } : { sel: '[data-gpu-card]', missing: true }; })();
          location.hash = '#/repair';
          if (!await wait(() => document.querySelector('[data-sched-card]') && document.querySelector('[data-profiles-card]'), 7000)) return { ok: false, step: 'cards' };
          if (!await wait(() => document.querySelector('[data-sched-install]'), 25000)) return { ok: false, step: 'sched-status' };
          const schedStatus = document.querySelector('[data-sched-status]')?.getAttribute('data-sched-status');
          const overflow0 = ['[data-sched-card]', '[data-profiles-card]'].map((sel) => { const el = document.querySelector(sel); return el ? { sel, sw: el.scrollWidth, cw: el.clientWidth } : { sel, missing: true }; });
          const atBefore = document.querySelector('[data-sched-log-row]')?.getAttribute('data-sched-at') ?? '';
          document.querySelector('[data-sched-run]').click();
          /* İş satırı yalnızca BİTİNCE yazılıyor: .reg yedekleri + temizlik + haftalık rapor + güvenlik
             taraması + disk nabzı. Bu makinede ölçülen süre 44–69 s (scheduleLog satırlarının disk.at
             eksi at alanı), o yüzden bütçe 45 s değil 150 s; satır yine gerçek olmalı, gevşetilmiş bir
             koşul yok. */
          if (!await wait(() => {
            const first = document.querySelector('[data-sched-log-row]')?.getAttribute('data-sched-at') ?? '';
            return first !== '' && first !== atBefore;
          }, 150000)) return { ok: false, step: 'sched-run', atBefore, atNow: document.querySelector('[data-sched-log-row]')?.getAttribute('data-sched-at') ?? '' };
          const schedLogRows = document.querySelectorAll('[data-sched-log-row]').length;
          const schedLogText = document.querySelector('[data-sched-log-row]')?.innerText ?? '';
          const schedScanEl = document.querySelector('[data-sched-log-row] [data-sched-scan]');
          const schedScan = schedScanEl?.getAttribute('data-sched-scan') ?? '';
          const schedScanTotal = schedScanEl?.getAttribute('data-sched-scan-total') ?? '';
          const schedDiskEl = document.querySelector('[data-sched-log-row] [data-sched-disk]');
          const schedDisk = schedDiskEl?.getAttribute('data-sched-disk') ?? '';
          const schedDiskPct = schedDiskEl?.getAttribute('data-sched-disk-pct') ?? '';
          const diskToggle = Boolean(document.querySelector('[data-disk-snapshot-toggle]'));
          document.querySelector('[data-profile-add]').click();
          if (!await wait(() => document.querySelector('[data-prof-name]'), 4000)) return { ok: false, step: 'prof-dialog' };
          setInput(document.querySelector('[data-prof-name]'), 'Selftest Profil');
          setInput(document.querySelector('[data-prof-process]'), 'novus-selftest-nope');
          await new Promise((r) => setTimeout(r, 80));
          document.querySelector('[data-prof-save]').click();
          if (!await wait(() => !document.querySelector('[data-prof-name]') && document.querySelector('[data-profile-row]'), 5000)) return { ok: false, step: 'prof-save' };
          const rowText = document.querySelector('[data-profile-row]')?.innerText ?? '';
          const profCountAfterAdd = document.querySelectorAll('[data-profile-row]').length;
          const profOverflow = (() => { const el = document.querySelector('[data-profiles-card]'); return el ? { sw: el.scrollWidth, cw: el.clientWidth } : null; })();
          document.querySelector('[data-profile-edit]').click();
          if (!await wait(() => document.querySelector('[data-prof-name]'), 4000)) return { ok: false, step: 'prof-edit-open' };
          setInput(document.querySelector('[data-prof-name]'), 'Selftest Profil 2');
          await new Promise((r) => setTimeout(r, 80));
          document.querySelector('[data-prof-save]').click();
          if (!await wait(() => !document.querySelector('[data-prof-name]') && (document.querySelector('[data-profile-row]')?.innerText ?? '').includes('Selftest Profil 2'), 5000)) return { ok: false, step: 'prof-edit-save' };
          document.querySelector('[data-profile-apply]').click();
          /* applyNow bir PowerShell süreç sorgusu çalıştırır ve iş bitene kadar kartın busy anahtarını
             tutar; remove() ilk satırda "if (busy) return" dediği için o tıklamayı sessizce yutar.
             Sabit 900 ms beklemek yüklü makinede yetmiyordu (sorgu 1–3 s): önce düğme gerçekten
             tıklanabilir hale gelene kadar beklenir, sonra silme satır düşene kadar yinelenir.
             Beklenti aynıdır — satır DOM'dan gitmeli ve kalıcı iz kalmamalı. */
          await new Promise((r) => setTimeout(r, 250));
          const applyReady = await wait(() => {
            const btn = document.querySelector('[data-profile-apply]');
            return Boolean(btn) && !btn.disabled;
          }, 30000);
          if (!applyReady) return { ok: false, step: 'prof-apply-busy' };
          const activeAttr = document.querySelector('[data-profile-row]')?.getAttribute('data-profile-active');
          let profRemoved = false;
          for (let deneme = 0; deneme < 12 && !profRemoved; deneme += 1) {
            const del = document.querySelector('[data-profile-remove]');
            if (!del) { profRemoved = true; break; }
            if (!del.disabled) del.click();
            profRemoved = await wait(() => !document.querySelector('[data-profile-row]'), 2500);
          }
          if (!profRemoved) return { ok: false, step: 'prof-remove' };
          location.hash = '#/hub';
          await new Promise((r) => setTimeout(r, 400));
          return { ok: true, schedStatus, gpuRows, gpuStatuses, overflow0, overflowGpu, profOverflow, schedLogRows, schedLogText, schedScan, schedScanTotal, schedDisk, schedDiskPct, diskToggle, rowText, profCountAfterAdd, activeAttr };
        })()`);
        assert.ok(result?.ok, `0.6.0 kartları doğrulanamadı: ${JSON.stringify(result)}`);
        assert.ok(['none', 'installed'].includes(result.schedStatus), 'zamanlanmış durum rozeti yok');
        assert.ok(result.gpuRows >= 0 && result.gpuStatuses.every((status) => ['current', 'check', 'outdated', 'unknown'].includes(status)), 'GPU durumu geçersiz');
        assert.ok(result.schedLogRows >= 1 && /128 B/.test(result.schedLogText), `zamanlanmış çalışma günlüğe yazılmadı: ${result.schedLogText}`);
        assert.ok(['clean', 'caution', 'risk', 'severe'].includes(result.schedScan), `zamanlanmış tarama kararı okunmadı: ${result.schedScan}`);
        assert.ok(/^\d+$/.test(result.schedScanTotal), `zamanlanmış tarama sayısı okunmadı: ${result.schedScanTotal}`);
        assert.ok(/^[A-Z]:$/.test(result.schedDisk), `zamanlanmış disk sürücüsü okunmadı: ${result.schedDisk}`);
        assert.ok(/^\d+$/.test(result.schedDiskPct) && Number(result.schedDiskPct) <= 100, `zamanlanmış disk doluluğu okunmadı: ${result.schedDiskPct}`);
        assert.equal(result.diskToggle, true, 'disk anlık görüntüsü anahtarı kartta yok');
        assert.match(result.rowText, /novus-selftest-nope/);
        assert.ok(result.profCountAfterAdd >= 1, 'profil satırı yok');
        assert.equal(result.activeAttr, '0', 'olmayan süreç aktif göründü');
        for (const card of [...result.overflow0, result.overflowGpu, result.profOverflow].filter(Boolean)) {
          assert.ok(!card.missing && card.sw <= card.cw + 1, `0.6.0 kartı yatay taşıyor: ${JSON.stringify(card)}`);
        }
        assert.ok(!fs.existsSync(path.join(schedRoot, 'ui.tmp')), 'UI zamanlanmış çalışması sandbox dosyasını silmedi');
        assert.deepEqual(store.get().profiles ?? [], [], 'profil testi kalıcı iz bıraktı');
      } finally {
        fs.rmSync(schedRoot, { recursive: true, force: true });
      }
    });

    /*
      Madde 7: Performans is an information panel now. Two things have to hold at once — the panel draws
      its five sources, and nothing that can change the machine is left on it. The absence assertions
      are the point: they fail the day somebody moves a button back.
    */
    await check('performance page renders as a read-only info panel', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 22000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
          return false;
        };
        /* Mount from the other page so the panel is drawn fresh instead of kept alive. */
        location.hash = '#/repair';
        if (!await wait(() => document.querySelector('[data-repair-page]'))) return { ok: false, step: 'repair-mount' };
        location.hash = '#/boost';
        if (!await wait(() => document.querySelector('[data-info-panel]'))) return { ok: false, step: 'mount' };
        /* Five sources land in one round trip; the numbers may only be read once the panel is ready. */
        if (!await wait(() => document.querySelector('[data-info-panel]')?.getAttribute('data-info-state') === 'ready', 30000)) return { ok: false, step: 'first-load' };
        if (!await wait(() => document.querySelector('[data-info-card="storage"]')?.innerText.length > 3)) return { ok: false, step: 'drives' };
        const cards = [...document.querySelectorAll('[data-info-card]')].map((el) => el.getAttribute('data-info-card'));
        const values = {};
        for (const card of ['cpu', 'memory', 'storage', 'system']) values[card] = document.querySelector('[data-info-value="' + card + '"]')?.innerText.trim() ?? '';
        const percents = [...document.querySelectorAll('[data-info-meter]')].map((el) => Number(el.getAttribute('data-info-percent')));
        const stamp = () => document.querySelector('[data-info-updated]')?.innerText ?? '';
        const before = stamp();
        document.querySelector('[data-info-refresh]').click();
        if (!await wait(() => document.querySelector('[data-info-panel]')?.getAttribute('data-info-state') === 'ready')) return { ok: false, step: 'refresh' };
        const adapters = document.querySelectorAll('[data-info-adapter]').length;
        const disks = document.querySelectorAll('[data-info-disk]').length;
        const gpus = document.querySelectorAll('[data-info-gpu]').length;
        /* The moved half must not be reachable here, not even as a single switch. */
        const forbidden = [
          '[data-junk-card]', '[data-junk-clean]', '[data-startup-card]', '[data-game-boost]', '[data-game-toggle]',
          '[data-proc-list]', '[data-proc-kill]', '[data-sched-card]', '[data-weekly-card]', '[data-profiles-card]',
          '[data-repair-card]', '[data-repair-run]', '[role="switch"]',
        ];
        const leftovers = forbidden.filter((sel) => document.querySelector('[data-view="boost"] ' + sel));
        const buttons = document.querySelectorAll('[data-view="boost"] button').length;
        const footnote = document.querySelector('[data-info-footnote]')?.innerText ?? '';
        const overflow = ['[data-info-panel]', '[data-info-card="cpu"]', '[data-info-card="network"]', '[data-info-card="disks"]', '[data-info-card="gpu"]'].map((sel) => {
          const el = document.querySelector(sel);
          return el ? { sel, sw: el.scrollWidth, cw: el.clientWidth } : { sel, missing: true };
        });
        location.hash = '#/hub';
        return { ok: true, cards, values, percents, before, after: stamp(), adapters, disks, gpus, leftovers, buttons, footnote, overflow };
      })()`);
      assert.ok(result?.ok, `bilgi paneli: ${JSON.stringify(result)}`);
      for (const card of ['cpu', 'memory', 'storage', 'system', 'network', 'disks', 'gpu']) {
        assert.ok(result.cards.includes(card), `panel kartı çizilmedi: ${card}`);
      }
      for (const [card, text] of Object.entries(result.values)) {
        assert.ok(text.length > 0 && text !== '–', `${card} kartı ölçüm göstermedi: ${text}`);
      }
      assert.ok(result.percents.length >= 3 && result.percents.every((p) => p >= 0 && p <= 100), `ölçer değerleri: ${result.percents}`);
      assert.equal(result.leftovers.length, 0, `Performans'ta hâlâ işlem yapan bir şey var: ${result.leftovers.join(', ')}`);
      assert.ok(result.buttons >= 1, 'panelde yenileme düğmesi yok');
      assert.ok(result.after.length > 0, 'yenileme sonrası damga kayboldu');
      assert.ok(result.footnote.length > 10, 'taşıma notu çizilmedi');
      for (const card of result.overflow) {
        assert.ok(!card.missing && card.sw <= card.cw + 1, `bilgi paneli kartı yatay taşıyor: ${JSON.stringify(card)}`);
      }
    });

    /*
      Madde 7 end to end: the catalogue draws, filters, and refuses exactly the way the engine does.
      Nothing here can change the machine — the harness guard holds the mutating rows back — so the run
      that is walked through the real buttons is a genuine read, and the high-risk row proves the
      "anladım" gate rather than a delete.
    */
    await check('repair page: catalogue, filter, ack gate, run report and log', async () => {
      const previousLog = store.get().repairLog ?? [];
      try {
        store.update((data) => {
          data.repairLog = [];
        });
        const flow = await probe(`(async () => {
          const wait = async (fn, ms = 22000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const setInput = (el, value) => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(el, value);
            el.dispatchEvent(new Event('input', { bubbles: true }));
          };
          const rows = () => [...document.querySelectorAll('[data-repair-row]')].map((row) => row.getAttribute('data-repair-row'));
          location.hash = '#/repair';
          if (!await wait(() => document.querySelector('[data-repair-card]') && document.querySelector('[data-repair-rows]'))) return { ok: false, step: 'mount' };
          if (!await wait(() => rows().length >= 25)) return { ok: false, step: 'rows', got: rows().length };
          const total = rows().length;
          const badge = document.querySelector('[data-repair-count]')?.innerText ?? '';
          const chips = [...document.querySelectorAll('[data-repair-group]')].map((el) => el.getAttribute('data-repair-group'));
          const elevated = document.querySelector('[data-repair-card]')?.getAttribute('data-repair-elevated');
          const moved = {
            junk: Boolean(document.querySelector('[data-junk-card]')),
            startup: Boolean(document.querySelector('[data-startup-card]')),
            game: Boolean(document.querySelector('[data-game-boost]')),
            proc: Boolean(document.querySelector('[data-proc-list]')),
          };
          /* Group chips narrow the list to one family. */
          document.querySelector('[data-repair-group="network"]').click();
          if (!await wait(() => document.querySelector('[data-repair-group="network"]')?.getAttribute('data-repair-group-active') === '1')) return { ok: false, step: 'chip' };
          if (!await wait(() => rows().includes('hosts-check') && !rows().includes('temp-clean'))) return { ok: false, step: 'filter', got: rows() };
          const networkRows = rows().length;
          document.querySelector('[data-repair-group="all"]').click();
          if (!await wait(() => rows().length === total)) return { ok: false, step: 'unfilter', got: rows().length };
          /* Free text search over the title and the description. */
          setInput(document.querySelector('[data-repair-search]'), 'hosts');
          if (!await wait(() => rows().length === 1 && rows()[0] === 'hosts-check')) return { ok: false, step: 'search', got: rows() };
          setInput(document.querySelector('[data-repair-search]'), 'zz-zor-bir-arama');
          if (!await wait(() => document.querySelector('[data-repair-empty]'))) return { ok: false, step: 'empty' };
          setInput(document.querySelector('[data-repair-search]'), '');
          if (!await wait(() => rows().length === total)) return { ok: false, step: 'unsearch' };

          /* The approval dialog: an untickable run button until the risky row is acknowledged. */
          const high = [...document.querySelectorAll('[data-repair-row][data-repair-risk="high"]')].map((row) => row.getAttribute('data-repair-row'));
          if (!high.length) return { ok: false, step: 'no-high-row' };
          document.querySelector('[data-repair-run="' + high[0] + '"]').click();
          if (!await wait(() => document.querySelector('[data-repair-dialog]'))) return { ok: false, step: 'dialog' };
          const runBtn = () => document.querySelector('[data-repair-dialog-run]');
          const gated = runBtn()?.disabled === true;
          const hasAck = Boolean(document.querySelector('[data-repair-dialog-ack]'));
          /* 1.2.0: the restore point box rides with the high-risk dialog, on by default, and can be toggled. */
          const checkpointBox = document.querySelector('[data-repair-dialog-checkpoint]');
          const hasCheckpoint = Boolean(checkpointBox);
          const checkpointChecked = checkpointBox?.getAttribute('data-state') === 'checked';
          checkpointBox?.click();
          const checkpointOff = await wait(() => document.querySelector('[data-repair-dialog-checkpoint]')?.getAttribute('data-state') !== 'checked', 3000);
          document.querySelector('[data-repair-dialog-checkpoint]')?.click();
          const checkpointBack = await wait(() => document.querySelector('[data-repair-dialog-checkpoint]')?.getAttribute('data-state') === 'checked', 3000);
          runBtn()?.click();
          await new Promise((r) => setTimeout(r, 200));
          const stillOpen = Boolean(document.querySelector('[data-repair-dialog]'));
          document.querySelector('[data-repair-dialog-ack]').click();
          if (!await wait(() => runBtn()?.disabled === false)) return { ok: false, step: 'arm', gated, hasAck };
          document.querySelector('[data-repair-dialog-cancel]').click();
          if (!await wait(() => !document.querySelector('[data-repair-dialog]'))) return { ok: false, step: 'cancel' };
          const cancelled = document.querySelectorAll('[data-repair-log-row]').length;

          /* Now run a genuinely read-only repair and read its report off the page. */
          document.querySelector('[data-repair-run="hosts-check"]').click();
          if (!await wait(() => document.querySelector('[data-repair-dialog]'))) return { ok: false, step: 'plain-dialog' };
          const plainNeedsAck = Boolean(document.querySelector('[data-repair-dialog-ack]'));
          const plainCheckpoint = Boolean(document.querySelector('[data-repair-dialog-checkpoint]'));
          runBtn().click();
          if (!await wait(() => document.querySelector('[data-repair-report]'), 30000)) return { ok: false, step: 'report' };
          const status = document.querySelector('[data-repair-report]')?.getAttribute('data-repair-report-status');
          const reportLines = document.querySelectorAll('[data-repair-report-line]').length;
          const findings = document.querySelectorAll('[data-repair-report-finding]').length;
          const exitText = document.querySelector('[data-repair-report-exit]')?.innerText ?? '';
          const rowBadge = document.querySelector('[data-repair-badge="hosts-check"]')?.innerText ?? '';
          const lastLine = document.querySelector('[data-repair-last="hosts-check"]')?.innerText ?? '';
          const logRows = document.querySelectorAll('[data-repair-log-row]').length;
          const bulk = document.querySelector('[data-repair-bulk]');
          const bulkEnabled = bulk ? bulk.disabled !== true : false;
          /* The engine refuses the mutating rows under the harness; the row must say so, not hang. */
          document.querySelector('[data-repair-run="' + high[0] + '"]').click();
          if (!await wait(() => document.querySelector('[data-repair-dialog]'))) return { ok: false, step: 're-dialog' };
          document.querySelector('[data-repair-dialog-ack]').click();
          if (!await wait(() => runBtn()?.disabled === false)) return { ok: false, step: 're-arm' };
          runBtn().click();
          if (!await wait(() => document.querySelector('[data-repair-log-row="' + high[0] + '"]'), 30000)) return { ok: false, step: 'refused-log' };
          const refusedStatus = document.querySelector('[data-repair-log-row="' + high[0] + '"]')?.getAttribute('data-repair-log-status');
          const rowStatus = document.querySelector('[data-repair-row="' + high[0] + '"]')?.getAttribute('data-repair-status');
          const overflow = ['[data-repair-card]', '[data-repair-page]'].map((sel) => {
            const el = document.querySelector(sel);
            return el ? { sel, sw: el.scrollWidth, cw: el.clientWidth } : { sel, missing: true };
          });
          document.querySelector('[data-repair-clear]').click();
          if (!await wait(() => !document.querySelector('[data-repair-log-row]'))) return { ok: false, step: 'clear-log' };
          location.hash = '#/hub';
          return { ok: true, total, badge, chips, elevated, moved, networkRows, high: high.length, gated, hasAck, hasCheckpoint, checkpointChecked, checkpointOff, checkpointBack, stillOpen, cancelled, plainNeedsAck, plainCheckpoint, status, reportLines, findings, exitText, rowBadge, lastLine, logRows, bulkEnabled, refusedStatus, rowStatus, overflow };
        })()`);
        assert.ok(flow?.ok, `Onar sayfası: ${JSON.stringify(flow)}`);
        assert.ok(flow.total >= 25, `katalog satırı ekrana düşmedi: ${flow.total}`);
        assert.ok(flow.high >= 1, 'riskli satır işareti kaybolmuş');
        assert.ok(/[0-9]/.test(flow.badge), `sayı rozetinde rakam yok: ${flow.badge}`);
        assert.deepEqual(
          ['all', 'network', 'update', 'system', 'services', 'disk', 'cache', 'security'].filter((id) => !flow.chips.includes(id)),
          [],
          'grup çipleri eksik',
        );
        assert.ok(['true', 'false'].includes(flow.elevated), `yetki bayrağı çizilmedi: ${flow.elevated}`);
        for (const [name, seen] of Object.entries(flow.moved)) {
          assert.ok(seen, `taşınan kart Onar sayfasında yok: ${name}`);
        }
        assert.ok(flow.networkRows >= 1 && flow.networkRows < flow.total, 'grup filtresi listeyi daraltmadı');
        assert.equal(flow.gated, true, 'ek onay verilmeden çalıştırma düğme açıktı');
        assert.equal(flow.hasAck, true, 'riskli satırda onay kutusu yok');
        assert.equal(flow.hasCheckpoint, true, 'riskli satırda geri yükleme noktası kutusu yok');
        assert.equal(flow.checkpointChecked, true, 'geri yükleme noktası kutusu varsayılan açık değil');
        assert.equal(flow.checkpointOff, true, 'geri yükleme noktası kutusu kapanmadı');
        assert.equal(flow.checkpointBack, true, 'geri yükleme noktası kutusu geri açılmadı');
        assert.equal(flow.stillOpen, true, 'pasif düğme diyaloğu kapatıp işlemi yaptı');
        assert.equal(flow.cancelled, 0, 'vazgeçilen onarım günlüğe düştü');
        assert.equal(flow.plainNeedsAck, false, 'salt okunur onarım da onay istiyor');
        assert.equal(flow.plainCheckpoint, false, 'salt okunur onarımda geri yükleme noktası kutusu çıktı');
        assert.ok(['done', 'partial', 'failed'].includes(flow.status), `rapor durumu: ${flow.status}`);
        assert.ok(flow.reportLines >= 1, 'rapor içeriği çizilmedi');
        if (flow.status === 'done') assert.ok(flow.findings >= 1, 'denetim bulgusu çizilmedi');
        assert.ok(/exit/.test(flow.exitText), `çıkış kodu raporlanmadı: ${flow.exitText}`);
        assert.ok(flow.rowBadge.length > 0, 'satır sonucu rozetlenmedi');
        assert.ok(flow.lastLine.length > 0, 'son çalıştırma satırda görünmüyor');
        assert.ok(flow.logRows >= 1, 'çalışan onarım geçmiş listesinde yok');
        assert.equal(flow.bulkEnabled, true, 'güvenli adımlar düğmesi pasif');
        assert.equal(flow.refusedStatus, 'refused', `yazan satır deneme modunda geçmedi: ${flow.refusedStatus}`);
        assert.equal(flow.rowStatus, 'refused', 'ret satıra işlenmedi');
        for (const card of flow.overflow) {
          assert.ok(!card.missing && card.sw <= card.cw + 1, `Onar sayfası yatay taşıyor: ${JSON.stringify(card)}`);
        }
        assert.equal(store.get().repairLog.length, 0, 'geçmişi silme düğmesi diske yazmadı');
      } finally {
        store.update((data) => {
          data.repairLog = previousLog;
        });
      }
    });

    /*
      1.1.0 (madde 8): the security card sits under the repair catalogue. Two cheap layers are picked so the
      probe never waits on a disk walk, and everything a person can touch is touched: the layer chips, the
      deep switch, the scan button, the progress bar, the verdict panel, a hidden finding, the pasted hash
      list and the history clear.
    */
    await check('security scan card: layer chips, live progress, verdict, hide list and history', async () => {
      const previousLog = store.get().securityLog ?? [];
      const previousRules = store.get().securityRules ?? null;
      try {
        store.update((data) => {
          data.securityLog = [];
          data.securityRules = { hashes: [], ignored: [] };
        });
        /* 1.2.0: seed one cheap hosts scan so the probe's own scan has a previous row to diff against. */
        await security.scan({ ids: ['hosts'] });
        const flow = await probe(`(async () => {
          const wait = async (fn, ms = 70000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 120)); }
            return false;
          };
          const setValue = (el, value) => {
            const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
            el.dispatchEvent(new Event('input', { bubbles: true }));
          };
          const chips = () => [...document.querySelectorAll('[data-security-layer]')];
          const picked = () => chips().filter((el) => el.getAttribute('data-security-layer-active') === '1').map((el) => el.getAttribute('data-security-layer')).sort().join(',');
          const findings = () => [...document.querySelectorAll('[data-security-finding]')];
          location.hash = '#/repair';
          if (!await wait(() => document.querySelector('[data-security-card]'))) return { ok: false, step: 'mount' };
          if (!await wait(() => chips().length === 6)) return { ok: false, step: 'chips', got: chips().length };
          const allOn = picked() === 'files,hosts,posture,processes,signatures,startup';
          chips().filter((el) => !['hosts', 'posture'].includes(el.getAttribute('data-security-layer'))).forEach((el) => el.click());
          if (!await wait(() => picked() === 'hosts,posture')) return { ok: false, step: 'narrow', got: picked() };
          const scanLabel = document.querySelector('[data-security-scan]')?.innerText ?? '';
          const deepBox = document.querySelector('[data-security-deep]');
          deepBox.click();
          const deepOn = deepBox.checked === true;
          document.querySelector('[data-security-scan]').click();
          if (!await wait(() => document.querySelector('[data-security-progress]'))) return { ok: false, step: 'progress' };
          const locked = document.querySelector('[data-security-scan]')?.disabled === true;
          if (!await wait(() => document.querySelector('[data-security-verdict]'), 70000)) return { ok: false, step: 'verdict' };
          const verdict = document.querySelector('[data-security-verdict]')?.getAttribute('data-security-verdict');
          const score = (document.querySelector('[data-security-score]')?.innerText ?? '').trim();
          const layerRows = document.querySelectorAll('[data-security-layer-row]').length;
          const badges = ['high', 'medium', 'low', 'info'].map((key) => document.querySelector('[data-security-count="' + key + '"]')?.innerText ?? '');
          const findingRows = findings().length;
          const emptyNote = Boolean(document.querySelector('[data-security-empty]'));
          const diffEl = document.querySelector('[data-security-diff]');
          const diffNew = diffEl?.getAttribute('data-security-diff-new') ?? '';
          const diffResolved = diffEl?.getAttribute('data-security-diff-resolved') ?? '';
          const diffText = diffEl?.innerText ?? '';
          const newMarked = findings().filter((el) => el.getAttribute('data-security-new') === '1').length;
          const logRows = document.querySelectorAll('[data-security-log-row]').length;
          /* React settles one frame later than the click, so every read after a click has to wait. */
          document.querySelector('[data-security-filter="high"]')?.click();
          if (!await wait(() => document.querySelector('[data-security-filter="high"]')?.getAttribute('data-security-filter-active') === '1')) {
            return { ok: false, step: 'filter', got: document.querySelector('[data-security-filter="high"]')?.getAttribute('data-security-filter-active') };
          }
          const highRows = findings().length;
          const filterActive = document.querySelector('[data-security-filter="high"]')?.getAttribute('data-security-filter-active');
          document.querySelector('[data-security-filter="all"]')?.click();
          if (!await wait(() => document.querySelector('[data-security-filter="all"]')?.getAttribute('data-security-filter-active') === '1')) return { ok: false, step: 'filter-all' };
          let hid = null;
          if (findings().length) {
            const countBefore = findings().length;
            document.querySelector('[data-security-hide]')?.click();
            hid = await wait(() => document.querySelectorAll('[data-security-finding]').length < countBefore, 15000);
          }
          setValue(document.querySelector('[data-security-hash-box]'), 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa Trojan.Gen');
          const importEnabled = document.querySelector('[data-security-import]')?.disabled !== true;
          document.querySelector('[data-security-import]').click();
          if (!await wait(() => /1/.test(document.querySelector('[data-security-hash-count]')?.innerText ?? ''))) return { ok: false, step: 'hash' };
          document.querySelector('[data-security-reload]').click();
          if (!await wait(() => document.querySelectorAll('[data-security-log-row]').length >= 1)) return { ok: false, step: 'reload' };
          const signature = document.querySelector('[data-security-signature]')?.innerText ?? '';
          const overflow = ['[data-security-card]', '[data-repair-page]'].map((sel) => {
            const el = document.querySelector(sel);
            return el ? { sel, sw: el.scrollWidth, cw: el.clientWidth } : { sel, missing: true };
          });
          document.querySelector('[data-security-clear]').click();
          if (!await wait(() => !document.querySelector('[data-security-log-row]'))) return { ok: false, step: 'clear' };
          location.hash = '#/hub';
          return { ok: true, allOn, scanLabel, deepOn, locked, verdict, score, layerRows, badges, findingRows, emptyNote, diffNew, diffResolved, diffText, newMarked, logRows, highRows, filterActive, hid, importEnabled, signature, overflow };
        })()`);
        assert.ok(flow?.ok, `Güvenlik Taraması kartı: ${JSON.stringify(flow)}`);
        assert.equal(flow.allOn, true, 'altı katman birden seçili başlamıyor');
        assert.ok(/[0-9]/.test(flow.scanLabel), `çalıştırma düğmesi katman sayısını taşımıyor: ${flow.scanLabel}`);
        assert.equal(flow.deepOn, true, 'derin tarama kutusu işaretlenmedi');
        assert.equal(flow.locked, true, 'tarama sürerken düğme pasif değil');
        assert.ok(['clean', 'caution', 'risk', 'severe'].includes(flow.verdict), `karar çizilmedi: ${flow.verdict}`);
        assert.ok(/^\d+$/.test(flow.score), `puç görünmüyor: ${flow.score}`);
        assert.equal(flow.layerRows, 2, `katman satır sayısı: ${flow.layerRows}`);
        assert.deepEqual(flow.badges.map((row) => (/[0-9]/.test(row) ? 1 : 0)), [1, 1, 1, 1], 'şiddet sayaçları çizilmedi');
        if (!flow.findingRows) assert.equal(flow.emptyNote, true, 'boş bulgu listesi açıklanmadı');
        assert.match(flow.diffNew, /^\d+$/, `tarama farkı yeni sayısı okunmadı: ${flow.diffNew}`);
        assert.match(flow.diffResolved, /^\d+$/, `tarama farkı kalkan sayısı okunmadı: ${flow.diffResolved}`);
        assert.ok(flow.diffText.length > 0, 'tarama farkı satırı boş');
        assert.ok(flow.newMarked <= Number(flow.diffNew), `yeni işaretli bulgu fark sayısını aşıyor: ${flow.newMarked}/${flow.diffNew}`);
        assert.ok(flow.highRows <= flow.findingRows, 'şiddet filtresi listeyi daraltmadı');
        assert.equal(flow.filterActive, '1', 'şiddet filtresi seçili görünmüyor');
        if (flow.findingRows) assert.equal(flow.hid, true, 'bulgu gizleme listeye düşmedi');
        assert.equal(flow.importEnabled, true, 'hash yazılıyken içe aktarma pasif');
        assert.ok(/\d/.test(flow.signature), `imza künyesi çizilmedi: ${flow.signature}`);
        assert.ok(flow.logRows >= 1, 'tarama geçmişe düşmedi');
        for (const card of flow.overflow) {
          assert.ok(!card.missing && card.sw <= card.cw + 1, `Güvenlik kartı yatay taşıyor: ${JSON.stringify(card)}`);
        }
        assert.equal(store.get().securityLog.length, 0, 'geçmişi silme düğmesi diske yazmadı');
        assert.equal(store.get().securityRules.hashes.length, 1, 'içe aktarılan hash kalıcı değil');
      } finally {
        store.update((data) => {
          data.securityLog = previousLog;
          data.securityRules = previousRules ?? { hashes: [], ignored: [] };
        });
      }
    });

    /* 1.1.0 (madde 10): the redesigned page. The map fills while the walk is still running, the three
       modes draw the same scan, and none of the six view switches may push a tile out of the box. */
    await check('disk map page: live scan, three map modes and the view switches', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 25000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 120)); }
          return false;
        };
        const bounds = (ignoreBottom) => {
          const map = document.querySelector('[data-disk-map]');
          if (!map) return { tiles: 0, empty: 1, over: 9999, mode: 'none' };
          const m = map.getBoundingClientRect();
          let worst = 0, name = '', empty = 0;
          const tiles = [...map.querySelectorAll('[data-disk-tile]')];
          for (const el of tiles) {
            const r = el.getBoundingClientRect();
            if (!(r.width > 0 && r.height > 0)) empty += 1;
            const over = Math.max(m.left - r.left, m.top - r.top, r.right - m.right, ignoreBottom ? 0 : r.bottom - m.bottom, 0);
            if (over > worst) { worst = over; name = el.getAttribute('data-disk-tile'); }
          }
          return { tiles: tiles.length, empty, over: Number(worst.toFixed(2)), name, mode: map.getAttribute('data-disk-map-mode'), scroll: map.scrollHeight > map.clientHeight + 1 };
        };
        const styleAll = () => [...document.querySelectorAll('[data-disk-tile]')].map((el) => el.getAttribute('style') || '').join('|');
        const pick = (group, value) => { const el = document.querySelector('[data-disk-view="' + group + '"] [data-disk-view-option="' + value + '"]'); if (el) el.click(); return Boolean(el); };
        const setValue = (el, value) => {
          Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, String(value));
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        };
        location.hash = '#/disk';
        // The harness window is never shown, so a route swap can take a beat longer than on
        // screen — and by now the suite has already run a real scheduled clean plus its report.
        if (!await wait(() => document.querySelector('[data-disk-page]'), 15000)) return { ok: false, step: 'mount' };
        if (!await wait(() => document.querySelectorAll('[data-disk-drive]').length >= 1, 15000)) return { ok: false, step: 'drives' };
        const bridge = ['drives', 'scan', 'pick', 'health', 'types', 'largest', 'duplicates', 'empty', 'recent', 'hogs', 'users', 'snapshots', 'diff', 'clearSnapshots', 'export', 'onProgress']
          .filter((key) => typeof ((window.novus || {}).disk || {})[key] !== 'function');
        const driveCount = document.querySelectorAll('[data-disk-drive]').length;
        document.querySelector('[data-disk-drive]').click();
        /* The promise of the redesign: tiles arrive before the walk is over. */
        const sawLive = await wait(() => document.querySelector('[data-disk-result][data-disk-busy="1"] [data-disk-progress]') && document.querySelector('[data-disk-result][data-disk-busy="1"] [data-disk-tile]'), 20000);
        if (!await wait(() => document.querySelector('[data-disk-result][data-disk-busy="0"]') && document.querySelector('[data-disk-list] [data-disk-row]'), 45000)) {
          return { ok: false, step: 'scan', sawLive, text: (document.querySelector('[data-disk-page]')?.innerText ?? '').slice(0, 200) };
        }
        await new Promise((r) => setTimeout(r, 400));
        const page = document.querySelector('[data-disk-page]');
        const card = document.querySelector('[data-disk-result]');
        const list = document.querySelector('[data-disk-list]');
        const out = {
          ok: true, bridge, driveCount, sawLive, mapCard: true,
          choices: ['mode', 'color', 'sort'].map((key) => document.querySelectorAll('[data-disk-view="' + key + '"] [data-disk-view-option]').length),
          rows: document.querySelectorAll('[data-disk-row]').length,
          kinds: document.querySelectorAll('[data-disk-row-kind="file"]').length,
          crumbs: document.querySelectorAll('[data-disk-crumb]').length,
          total: document.querySelector('[data-disk-total]')?.innerText ?? '',
          partial: Boolean(document.querySelector('[data-disk-partial]')),
          pageOverflow: { sw: page.scrollWidth, cw: page.clientWidth },
          resultOverflow: { sw: card.scrollWidth, cw: card.clientWidth },
          listOverflow: { sw: list.scrollWidth, cw: list.clientWidth },
          toolbarOverflow: (() => { const el = document.querySelector('[data-disk-toolbar]'); return el ? { sw: el.scrollWidth, cw: el.clientWidth } : null; })(),
        };
        if (!out.choices.every((count, index) => count === [3, 3, 4][index])) return { ok: false, step: 'toolbar', choices: out.choices };
        out.treemap = bounds(false);

        /* Colour by age has to repaint the same tiles, not redraw different ones. */
        const beforeStyle = styleAll();
        pick('color', 'age');
        await new Promise((r) => setTimeout(r, 350));
        out.ageRecolored = styleAll() !== beforeStyle;
        out.ageBounds = bounds(false);
        pick('color', 'cat');
        await new Promise((r) => setTimeout(r, 300));
        out.catBounds = bounds(false);
        out.catRecolored = styleAll() !== beforeStyle;
        pick('color', 'index');
        await new Promise((r) => setTimeout(r, 300));

        pick('mode', 'rings');
        if (!await wait(() => document.querySelector('[data-disk-map][data-disk-map-mode="rings"] [data-disk-tile]'), 10000)) return { ok: false, step: 'rings', out };
        await new Promise((r) => setTimeout(r, 300));
        out.rings = bounds(false);
        out.ringsText = document.querySelector('[data-disk-map][data-disk-map-mode="rings"] svg text')?.textContent ?? '';
        out.ringsLegend = document.querySelectorAll('[data-disk-map][data-disk-map-mode="rings"] li').length;

        pick('mode', 'bars');
        if (!await wait(() => document.querySelector('[data-disk-map][data-disk-map-mode="bars"] [data-disk-tile]'), 10000)) return { ok: false, step: 'bars', out };
        await new Promise((r) => setTimeout(r, 300));
        out.bars = bounds(true);
        const tileNames = () => [...document.querySelectorAll('[data-disk-map] [data-disk-tile]')].map((el) => el.getAttribute('data-disk-tile'));
        const bySize = tileNames();
        pick('sort', 'name');
        await new Promise((r) => setTimeout(r, 350));
        const names = tileNames();
        /* Judged with the collator the map itself uses (localeTag in src/renderer/lib/format.js), so the
           interface language cannot make a correctly ordered list look broken here. */
        const tag = document.documentElement.lang === 'en' ? 'en-GB' : 'tr-TR';
        let firstBad = null;
        for (let i = 1; i < names.length; i++) { if (names[i].localeCompare(names[i - 1], tag) < 0) { firstBad = [names[i - 1], names[i]]; break; } }
        out.sorted = { count: names.length, asc: !firstBad, firstBad, changed: names.join('|') !== bySize.join('|') };
        out.barsSorted = bounds(true);

        /* The floor hides small entries from the drawing only; the measured total never moves. */
        const tilesBefore = document.querySelectorAll('[data-disk-map] [data-disk-tile]').length;
        const slider = document.querySelector('[data-disk-view-min] input');
        setValue(slider, 8);
        await new Promise((r) => setTimeout(r, 400));
        out.floor = { tiles: document.querySelectorAll('[data-disk-map] [data-disk-tile]').length, before: tilesBefore, label: document.querySelector('[data-disk-view-count]')?.innerText ?? '', total: document.querySelector('[data-disk-total]')?.innerText ?? '' };
        setValue(slider, 0);
        await new Promise((r) => setTimeout(r, 350));

        pick('mode', 'treemap');
        await new Promise((r) => setTimeout(r, 350));
        const box = document.querySelector('[data-disk-view-showfiles] input');
        box.click();
        await new Promise((r) => setTimeout(r, 400));
        out.filesOff = { tiles: document.querySelectorAll('[data-disk-map] [data-disk-tile]').length, rows: document.querySelectorAll('[data-disk-list] [data-disk-row]').length };
        box.click();
        await new Promise((r) => setTimeout(r, 300));
        out.restored = { tiles: document.querySelectorAll('[data-disk-map] [data-disk-tile]').length, total: document.querySelector('[data-disk-total]')?.innerText ?? '', checked: box.checked };
        pick('sort', 'size');
        await new Promise((r) => setTimeout(r, 300));
        out.finalMode = document.querySelector('[data-disk-map]')?.getAttribute('data-disk-map-mode');
        out.finalBounds = bounds(false);
        location.hash = '#/hub';
        await new Promise((r) => setTimeout(r, 400));
        return out;
      })()`);
      assert.ok(result?.ok, `disk haritası arayüzü başarısız: ${JSON.stringify(result)}`);
      assert.deepEqual(result.bridge, [], `disk köprüsü eksik: ${result.bridge.join(',')}`);
      assert.ok(result.driveCount >= 1, 'sürücü düğmesi yok');
      assert.equal(result.sawLive, true, 'harita tarama sırasında dolmadı (akış çalışmıyor)');
      assert.ok(result.rows >= 1, 'en büyük kalemler listesi boş');
      assert.ok(result.total && result.total !== '0 B', `toplam boyut okunamadı: ${result.total}`);
      assert.ok(result.crumbs >= 1, 'klasör yolu kırıntısı yok');
      assert.equal(result.finalMode, 'treemap', 'görünüm düğmeleri haritayı modlar arasında dolaştırmadı');
      for (const key of ['treemap', 'ageBounds', 'catBounds', 'rings', 'bars', 'barsSorted', 'finalBounds']) {
        const box = result[key];
        assert.ok(box.tiles >= 1, `${key} modunda karo çizilmedi`);
        assert.equal(box.empty, 0, `${key} modunda ölçüsü olmayan karo var`);
        assert.ok(box.over <= 1.5, `${key} karoları kapsayıcının dışına taşmış: ${JSON.stringify(box)}`);
      }
      assert.ok(result.ringsText.replace(/\s/g, '').length > 0, 'halka merkezin toplamı yok');
      assert.ok(result.ringsLegend >= 1, 'halka lejantı çizilmedi');
      assert.ok(result.ageRecolored && result.catRecolored, 'renk modu karoları boyamadı');
      assert.equal(result.sorted.asc, true, 'ada göre sıralama uygulanmadı: ' + JSON.stringify(result.sorted.firstBad));
      assert.equal(result.sorted.changed, true, 'ada göre sıralama listeyi yeniden düzenlemedi');
      assert.ok(result.floor.tiles <= result.floor.before && result.floor.total === result.total, `eşik toplamı bozdu: ${JSON.stringify(result.floor)}`);
      assert.ok(result.filesOff.tiles >= 1 && result.filesOff.tiles <= result.treemap.tiles, 'dosya gizleme anahtarı haritayı bozdu');
      assert.equal(result.restored.total, result.total, 'görünüm ayarları ölçülen toplamı değiştirdi');
      assert.equal(result.restored.checked, true, 'dosya anahtarı geri alınmadı');
      assert.ok(result.pageOverflow.sw <= result.pageOverflow.cw + 1, `disk sayfası yatay taşıyor: ${JSON.stringify(result.pageOverflow)}`);
      assert.ok(result.resultOverflow.sw <= result.resultOverflow.cw + 1, `disk sonuç kartı taşıyor: ${JSON.stringify(result.resultOverflow)}`);
      assert.ok(result.listOverflow.sw <= result.listOverflow.cw + 1, `kalem listesi taşıyor: ${JSON.stringify(result.listOverflow)}`);
      assert.ok(result.toolbarOverflow && result.toolbarOverflow.sw <= result.toolbarOverflow.cw + 1, `görünüm çubuğu taşıyor: ${JSON.stringify(result.toolbarOverflow)}`);
    });

    /* 1.1.0 (madde 10): the ten analyses on a sandbox whose content is known, the eater list linked to
       Onar, and the switches that have to survive in the profile. */
    await check('disk map page: analyses, eaters, snapshots and remembered view', async () => {
      const uiRoot = path.join(os.tmpdir(), `novus-diskui-${process.pid}`);
      fs.rmSync(uiRoot, { recursive: true, force: true });
      const put = (name, size, seed) => {
        const file = path.join(uiRoot, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, Buffer.alloc(size, seed ?? 1));
      };
      try {
        put('media/movie.mp4', 12 * 1024 * 1024, 3);
        put('media/clip.mp4', 9 * 1024 * 1024, 5);
        put('media/clip2.mp4', 9 * 1024 * 1024, 5);
        put('docs/report.pdf', 11 * 1024 * 1024, 7);
        put('notes.txt', 4096);
        fs.mkdirSync(path.join(uiRoot, 'junk', 'emptydir'), { recursive: true });
        const before = {
          mode: store.get().settings.diskMapMode,
          color: store.get().settings.diskColorBy,
          sort: store.get().settings.diskSortBy,
          budget: store.get().settings.diskBudgetMs,
          files: store.get().settings.diskShowFiles,
          snaps: store.get().diskSnapshots,
        };
        try {
          const result = await probe(`(async () => {
            const wait = async (fn, ms = 25000) => {
              const deadline = Date.now() + ms;
              while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 120)); }
              return false;
            };
            const runCard = async (id, ms) => {
              const btn = () => document.querySelector('[data-disk-run="' + id + '"]');
              if (!btn()) return { found: false };
              /* A sandbox read finishes in tens of milliseconds, so polling every 120 ms can miss the
                 whole busy window. The observer records the attribute change the moment it happens. */
              const busy = new Promise((resolve) => {
                const host = document.querySelector('[data-disk-analysis="' + id + '"]');
                if (!host) return resolve(false);
                const obs = new MutationObserver(() => { if (btn()?.disabled) { obs.disconnect(); resolve(true); } });
                obs.observe(host, { attributes: true, attributeFilter: ['disabled'], subtree: true, childList: true, characterData: true });
                setTimeout(() => { obs.disconnect(); resolve(false); }, ms);
              });
              btn().click();
              const started = await busy;
              const done = await wait(() => !btn().disabled, ms);
              const card = document.querySelector('[data-disk-analysis="' + id + '"]');
              return {
                found: true, started, done,
                error: card?.querySelector('[data-disk-analysis-error]')?.innerText ?? '',
                rows: card?.querySelectorAll('[data-disk-find-row], [data-disk-type], [data-disk-dup]').length ?? 0,
                badge: card?.querySelector('[data-disk-wasted], [data-disk-empty-count], [data-disk-recent-count]')?.innerText ?? '',
                overflow: card ? { sw: card.scrollWidth, cw: card.clientWidth } : null,
              };
            };
            location.hash = '#/disk?path=' + encodeURIComponent(${JSON.stringify(uiRoot)});
            if (!await wait(() => document.querySelector('[data-disk-page]'), 15000)) return { ok: false, step: 'mount' };
            /* The deep link must start the walk on its own, without a drive click. */
            if (!await wait(() => document.querySelector('[data-disk-result][data-disk-busy="0"]') && document.querySelector('[data-disk-list] [data-disk-row]'), 30000)) {
              return { ok: false, step: 'deeplink', text: (document.querySelector('[data-disk-page]')?.innerText ?? '').slice(0, 200) };
            }
            const crumbs = document.querySelectorAll('[data-disk-crumb]').length;
            const tiles = document.querySelectorAll('[data-disk-tile]').length;
            const types = await runCard('types', 30000);
            /* Opening a bucket names the files behind it. */
            const chip = document.querySelector('[data-disk-type="video"]');
            chip?.click();
            const opened = await wait(() => document.querySelector('[data-disk-type-examples="video"]'), 4000);
            const examples = document.querySelectorAll('[data-disk-type-examples="video"] li').length;
            const largest = await runCard('largest', 30000);
            const dupes = await runCard('duplicates', 40000);
            const empties = await runCard('empty', 30000);
            const recent = await runCard('recent', 30000);
            const eaters = await wait(() => document.querySelectorAll('[data-disk-eater]').length >= 10, 40000);
            const eaterRows = [...document.querySelectorAll('[data-disk-eater]')].map((el) => el.getAttribute('data-disk-eater-state'));
            const measured = document.querySelectorAll('[data-disk-eater-state="ok"], [data-disk-eater-state="partial"]').length;
            const users = document.querySelector('[data-disk-users-run]');
            users?.click();
            const userRows = await wait(() => document.querySelectorAll('[data-disk-user]').length >= 1, 30000);
            const snapshots = Boolean(document.querySelector('[data-disk-diff-clear]'));
            document.querySelector('[data-disk-diff-run]')?.click();
            const diffDone = await wait(() => document.querySelector('[data-disk-diff-row]') || (document.querySelector('[data-disk-diff]')?.innerText ?? '').length > 24, 20000);
            const exportOn = ['csv', 'json'].every((kind) => document.querySelector('[data-disk-export-' + kind + ']')?.disabled === false);
            /* The view switches are stored, not just painted. */
            document.querySelector('[data-disk-view="mode"] [data-disk-view-option="bars"]')?.click();
            const budgetSel = document.querySelector('[data-disk-view-budget] select');
            Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set.call(budgetSel, '4000');
            budgetSel.dispatchEvent(new Event('change', { bubbles: true }));
            await new Promise((r) => setTimeout(r, 700));
            const repairLinks = document.querySelectorAll('[data-disk-eater-repair]').length;
            const cards = [...document.querySelectorAll('[data-disk-analysis]')].map((el) => el.getAttribute('data-disk-analysis'));
            const page = document.querySelector('[data-disk-page]');
            const out = {
              ok: true, crumbs, tiles, types, largest, dupes, empties, recent, examples,
              opened, eaters, eaterRows, measured, userRows, snapshots, diffDone, exportOn, repairLinks, cards,
              bars: document.querySelector('[data-disk-map]')?.getAttribute('data-disk-map-mode'),
              pageOverflow: { sw: page.scrollWidth, cw: page.clientWidth },
              nav: false,
            };
            document.querySelector('[data-disk-eater-repair]')?.click();
            await new Promise((r) => setTimeout(r, 500));
            out.nav = location.hash.indexOf('repair') >= 0;
            location.hash = '#/hub';
            await new Promise((r) => setTimeout(r, 300));
            return out;
          })()`);
          assert.ok(result?.ok, `disk analizleri başarısız: ${JSON.stringify(result)}`);
          assert.ok(result.crumbs >= 1, 'kırıntı çizilmedi');
          assert.ok(result.tiles >= 1, 'harita karoları boş');
          assert.deepEqual(result.cards, ['types', 'largest', 'duplicates', 'empty', 'recent'], 'analiz kartları eksik');
          for (const [name, card] of [['types', result.types], ['largest', result.largest], ['duplicates', result.dupes], ['empty', result.empties], ['recent', result.recent]]) {
            assert.equal(card.found, true, `${name} kartı yok`);
            assert.equal(card.started, true, `${name} kartı çalışmaya başlamadı`);
            assert.equal(card.done, true, `${name} kartı bitmedi`);
            assert.equal(card.error, '', `${name} kartı hata verdi`);
            assert.ok(card.overflow && card.overflow.sw <= card.overflow.cw + 1, `${name} kartı taşıyor`);
          }
          assert.ok(result.types.rows >= 2, `tür dağılımı tek kalem döndü: ${result.types.rows}`);
          assert.equal(result.opened, true, 'tür kovası örneklerini açmadı');
          assert.ok(result.examples >= 1, 'örnek dosyalar listelenmedi');
          assert.ok(result.largest.rows >= 2, `en büyük dosyalar bulunamadı: ${result.largest.rows}`);
          assert.ok(result.dupes.rows >= 1, 'bilinen kopya çifti bulunamadı');
          assert.ok(result.dupes.badge.length > 0, 'kopya kartında kayıp alan rozeti yok');
          assert.ok(result.empties.rows >= 1, 'bilinen boş klasör bulunamadı');
          assert.ok(result.recent.rows >= 1, 'son yazılanlar boş');
          assert.equal(result.eaters, true, 'sistem yiyenler listesi gelmedi');
          assert.ok(result.eaterRows.length >= 8, `yiyen satırı eksik: ${result.eaterRows.length}`);
          assert.ok(result.eaterRows.every((state) => ['ok', 'partial', 'locked', 'missing', 'skipped'].includes(state)), 'geçersiz yiyen durumu');
          assert.equal(result.eaterRows.filter((state) => state === 'skipped').length, 0, 'bütçe dolmadan satır atlandı');
          assert.ok(result.measured >= 1, 'hiçbir yiyen ölçülmedi');
          assert.ok(result.repairLinks >= 1, 'yiyen satırı Onar\'a bağlanmıyor');
          assert.equal(result.nav, true, 'Onar bağlantısı çalışmıyor');
          assert.equal(result.userRows, true, 'kullanıcı toplamları gelmedi');
          assert.equal(result.diffDone, true, 'anlık görüntü farkı kartı bir durum göstermedi');
          assert.equal(result.exportOn, true, 'dışa aktarma düğmeleri pasif');
          assert.equal(result.snapshots, true, 'tarama geçmişi kaydedilmedi');
          assert.equal(result.bars, 'bars', 'görünüm düğmesi haritayı çevirmedi');
          assert.equal(store.get().settings.diskMapMode, 'bars', 'görünüm tercihi profile yazılmadı');
          assert.equal(store.get().settings.diskBudgetMs, 4000, 'bütçe tercihi profile yazılmadı');
          assert.ok(result.pageOverflow.sw <= result.pageOverflow.cw + 1, `disk sayfası yatay taşıyor: ${JSON.stringify(result.pageOverflow)}`);
        } finally {
          store.update((doc) => {
            doc.settings.diskMapMode = before.mode;
            doc.settings.diskColorBy = before.color;
            doc.settings.diskSortBy = before.sort;
            doc.settings.diskBudgetMs = before.budget;
            doc.settings.diskShowFiles = before.files;
            doc.diskSnapshots = Array.isArray(before.snaps) ? before.snaps : [];
          });
        }
      } finally {
        fs.rmSync(uiRoot, { recursive: true, force: true });
      }
    });

    /* 1.3.0: geçmiş paneli. Ctrl+H paneli açar, üç tohum kayıt en yeni önce listelenir, arama kutusu
       main tarafındaki süzgeçle tek satıra indirir, satırın × düğmesi kaydı profilden siler ve Escape
       paneli kapatır — overlay sayacı da sıfıra dönmelidir. */
    await check('browser: Ctrl+H history panel lists, searches, removes and closes with Escape', async () => {
      const dict = require(`../shared/locales/${lang.currentLang()}.json`);
      const before = JSON.parse(JSON.stringify(store.get().history ?? []));
      tabs.disposeAll();
      tabs.closedStack.length = 0;
      try {
        history.clear();
        history.record('https://novus.invalid/gecmis-a', 'Geçmiş Alfa');
        history.record('https://novus.invalid/gecmis-b', 'Geçmiş Beta');
        history.record('https://novus.invalid/gecmis-c', 'Geçmiş Gama');
        const seeded = history.list().items.map((row) => row.id);
        assert.deepEqual(history.list().items.map((row) => row.url), [
          'https://novus.invalid/gecmis-c',
          'https://novus.invalid/gecmis-b',
          'https://novus.invalid/gecmis-a',
        ], 'geçmiş kayıtları en yeni önce sıralanmadı');
        assert.equal(seeded.length, 3, 'tohum geçmiş üç kayıt olmalı');
        tabs.createTab('about:blank', { title: 'Geçmiş', activate: true });
        const result = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const setValue = (input, value) => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
          };
          const overlays = () => String(document.documentElement.dataset.overlays ?? '').trim();
          const rows = () => document.querySelectorAll('[data-history-row]');
          const go = async (hash, view) => {
            location.hash = hash;
            return wait(() => {
              const views = document.querySelectorAll('[data-view]');
              return views.length === 1 && views[0].getAttribute('data-view') === view;
            }, 8000);
          };
          if (!await go('#/browser', 'browser')) return { ok: false, reason: 'tarayıcı sayfası açılmadı' };
          if (!await wait(() => Boolean(document.querySelector('[data-history-toggle]')))) return { ok: false, reason: 'geçmiş düğmesi çizilmedi' };
          if (document.querySelector('[data-history-panel]')) return { ok: false, reason: 'geçmiş paneli kapalıyken görünüyor' };
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', ctrlKey: true, bubbles: true, cancelable: true }));
          if (!await wait(() => Boolean(document.querySelector('[data-history-panel]')))) return { ok: false, reason: 'Ctrl+H geçmiş panelini açmadı' };
          if (!await wait(() => rows().length >= 3)) return { ok: false, reason: 'geçmiş satırları listelenmedi: ' + rows().length };
          if (!await wait(() => overlays().split(' ').includes('history:1'), 3000)) return { ok: false, reason: 'geçmiş paneli katman sayacına yazılmadı: ' + overlays() };
          const overlaysOpen = overlays();
          const countBefore = document.querySelector('[data-history-count]')?.textContent?.trim() ?? '';
          const order = [...rows()].map((row) => row.getAttribute('data-history-id'));
          const input = document.querySelector('[data-history-input]');
          if (!input) return { ok: false, reason: 'geçmiş arama kutusu yok' };
          setValue(input, 'Beta');
          if (!await wait(() => rows().length === 1)) return { ok: false, reason: 'geçmiş araması tek satıra daralmadı: ' + rows().length };
          const hit = document.querySelector('[data-history-open]');
          const foundUrl = hit?.getAttribute('title') ?? '';
          const foundText = hit?.innerText ?? '';
          setValue(input, '');
          if (!await wait(() => rows().length >= 3)) return { ok: false, reason: 'arama temizlenince satırlar dönmedi' };
          const top = rows()[0];
          const firstId = top?.getAttribute('data-history-id') ?? '';
          const removeBtn = top?.querySelector('[data-history-remove]');
          if (!removeBtn) return { ok: false, reason: 'geçmiş satırı silme düğmesi yok' };
          removeBtn.click();
          if (!await wait(() => rows().length === 2 && !document.querySelector('[data-history-id="' + firstId + '"]'))) return { ok: false, reason: 'geçmiş satırı silinmedi' };
          const countAfter = document.querySelector('[data-history-count]')?.textContent?.trim() ?? '';
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          if (!await wait(() => !document.querySelector('[data-history-panel]'), 3000)) return { ok: false, reason: 'Escape geçmiş panelini kapatmadı' };
          await sleep(250);
          const overlaysClosed = overlays() || 'yok';
          if (!await go('#/hub', 'hub')) return { ok: false, reason: 'hub sayfasına dönülemedi' };
          await sleep(250);
          return { ok: true, overlaysOpen, overlaysClosed, countBefore, countAfter, order, firstId, foundUrl, foundText };
        })()`);
        assert.ok(result?.ok, `geçmiş paneli doğrulanamadı: ${JSON.stringify(result)}`);
        assert.deepEqual(result.order, seeded, 'geçmiş satırları en yeni önce sıralanmadı');
        assert.equal(result.firstId, seeded[0], 'ilk satır en yeni kayıt değil');
        assert.equal(result.countBefore, dict['hist.count'].replace('{count}', '3'), 'panel sayacı üç kayıt göstermedi');
        assert.equal(result.countAfter, dict['hist.count'].replace('{count}', '2'), 'silmeden sonra sayacı ikiye düşmedi');
        assert.ok(result.foundUrl.includes('novus.invalid/gecmis-b'), `arama yanlış adresi buldu: ${result.foundUrl}`);
        assert.ok(result.foundText.includes('Geçmiş Beta'), `arama sonucu başlığı taşımıyor: ${result.foundText}`);
        assert.ok(result.overlaysOpen.split(' ').includes('history:1'), `panel katman sayacına yazılmadı: ${result.overlaysOpen}`);
        assert.ok(result.overlaysClosed.startsWith('0'), `panel kapanınca katman sayacı temizlenmedi: ${result.overlaysClosed}`);
        const remaining = history.list();
        assert.equal(remaining.total, 2, 'geçmiş kaydı kalıcı silinmedi');
        assert.ok(!remaining.items.some((row) => row.id === seeded[0]), 'silinen satır listede kaldı');
      } finally {
        tabs.disposeAll();
        tabs.closedStack.length = 0;
        store.update((doc) => { doc.history = Array.isArray(before) ? before : []; });
        await probe(`(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          location.hash = '#/hub';
          await new Promise((r) => setTimeout(r, 300));
          return true;
        })()`);
      }
    });

    /* 1.3.0: çalışma alanları paneli. Yerel sunucudaki iki sekme "Set UI" adıyla kaydedilir; "Aç" şeridi
       kümeyle değiştirir, "Ekle" küneyi açık sekmelerin arkasına katar, çöp kutusu kümeyi siler —
       satır sayacı, sekme sayısı ve overlay sayacı renderer'dan okunur. */
    await check('browser: workspace panel saves, replaces, appends and removes from the strip', async () => {
      const dict = require(`../shared/locales/${lang.currentLang()}.json`);
      const before = JSON.parse(JSON.stringify(store.get().workspaces ?? []));
      const html = (title) => '<!doctype html><html><head><meta charset="utf-8"><title>' + title + '</title></head><body><h1>' + title + '</h1></body></html>';
      const server = http.createServer((req, res) => {
        if (req.url === '/ws-a') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html('Küme A')); return; }
        if (req.url === '/ws-b') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html('Küme B')); return; }
        res.writeHead(404); res.end('yok');
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const base = 'http://127.0.0.1:' + server.address().port;
      const urlA = base + '/ws-a';
      const urlB = base + '/ws-b';
      tabs.disposeAll();
      tabs.closedStack.length = 0;
      try {
        store.update((doc) => { doc.workspaces = []; });
        const tabA = tabs.createTab(urlA, { defer: true, title: 'A', activate: true });
        const tabB = tabs.createTab(urlB, { defer: true, title: 'B', activate: false });
        assert.ok(tabA?.id != null && tabB?.id != null, 'çalışma alanı sekmeleri açılamadı');
        const saved = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const setValue = (input, value) => {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
          };
          const overlays = () => String(document.documentElement.dataset.overlays ?? '').trim();
          const go = async (hash, view) => {
            location.hash = hash;
            return wait(() => {
              const views = document.querySelectorAll('[data-view]');
              return views.length === 1 && views[0].getAttribute('data-view') === view;
            }, 8000);
          };
          if (!await go('#/browser', 'browser')) return { ok: false, reason: 'tarayıcı sayfası açılmadı' };
          if (!await wait(() => Boolean(document.querySelector('[data-workspaces-toggle]')))) return { ok: false, reason: 'çalışma alanı düğmesi çizilmedi' };
          if (document.querySelector('[data-workspaces-panel]')) return { ok: false, reason: 'çalışma alanı paneli kapalıyken görünüyor' };
          document.querySelector('[data-workspaces-toggle]').click();
          if (!await wait(() => Boolean(document.querySelector('[data-workspaces-panel]')))) return { ok: false, reason: 'çalışma alanı paneli açılmadı' };
          if (!await wait(() => Boolean(document.querySelector('[data-workspaces-empty]')))) return { ok: false, reason: 'boş çalışma alanı durumu görünmedi' };
          if (!await wait(() => overlays().split(' ').includes('workspaces:1'), 3000)) return { ok: false, reason: 'panel katman sayacına yazılmadı: ' + overlays() };
          const overlaysOpen = overlays();
          const saveBtn = document.querySelector('[data-workspaces-save]');
          const input = document.querySelector('[data-workspaces-input]');
          if (!saveBtn || !input) return { ok: false, reason: 'kaydetme alanı eksik' };
          const disabledBefore = Boolean(saveBtn.disabled);
          const emptyBefore = document.querySelector('[data-workspaces-count]')?.textContent?.trim() ?? '';
          setValue(input, 'Set UI');
          if (!await wait(() => !document.querySelector('[data-workspaces-save]').disabled)) return { ok: false, reason: 'ad yazılınca kaydet düğmesi açılmadı' };
          document.querySelector('[data-workspaces-save]').click();
          if (!await wait(() => document.querySelectorAll('[data-workspace-row]').length === 1)) return { ok: false, reason: 'kaydedilen küme satırı çizilmedi' };
          const row = document.querySelector('[data-workspace-row]');
          const countAfter = document.querySelector('[data-workspaces-count]')?.textContent?.trim() ?? '';
          const tabsText = row.querySelector('[data-workspace-tabs]')?.textContent?.trim() ?? '';
          const name = row.querySelector('span[title]')?.getAttribute('title') ?? '';
          const inputAfter = document.querySelector('[data-workspaces-input]')?.value ?? '';
          return { ok: true, overlaysOpen, disabledBefore, emptyBefore, countAfter, tabsText, name, inputAfter, id: row.getAttribute('data-workspace-id') ?? '' };
        })()`);
        assert.ok(saved?.ok, `çalışma alanı kaydedilemedi: ${JSON.stringify(saved)}`);
        assert.equal(saved.disabledBefore, true, 'boş adla kaydet düğmesi açıktı');
        assert.equal(saved.emptyBefore, dict['ws.count'].replace('{count}', '0'), 'boş panel sayacı sıfır değil');
        assert.equal(saved.name, 'Set UI', 'kaydedilen küme adı satırda yok');
        assert.equal(saved.tabsText, dict['ws.tabs'].replace('{count}', '2'), 'küme satırı iki sekme göstermedi');
        assert.equal(saved.countAfter, dict['ws.count'].replace('{count}', '1'), 'kayıttan sonra panel sayacı bir değil');
        assert.equal(saved.inputAfter, '', 'kayıttan sonra ad kutusu temizlenmedi');
        assert.ok(saved.overlaysOpen.split(' ').includes('workspaces:1'), `panel katman sayacına yazılmadı: ${saved.overlaysOpen}`);
        const listed = workspaces.list();
        assert.equal(listed.total, 1, 'küme store kaydına yazılmadı');
        const item = listed.items[0];
        assert.equal(item.id, saved.id, 'kaydedilen küme kimliği satırla eşleşmiyor');
        assert.equal(item.name, 'Set UI', 'küme adı kaydı tutmuyor');
        assert.deepEqual(item.tabs.map((tab) => tab.url), [urlA, urlB], 'küme açık şeridin adreslerini saklamadı');

        const replaced = await probe(`(async () => {
          const wait = async (fn, ms = 6000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const row = document.querySelector('[data-workspace-row]');
          const btn = row?.querySelector('[data-workspace-open]');
          if (!btn) return { ok: false, reason: 'Aç düğmesi yok' };
          btn.click();
          if (!await wait(() => !document.querySelector('[data-workspaces-panel]'))) return { ok: false, reason: 'panel kapanmadı' };
          await sleep(500);
          return { ok: true };
        })()`);
        assert.ok(replaced?.ok, `çalışma alanı uygulanamadı: ${JSON.stringify(replaced)}`);
        await new Promise((resolve) => setTimeout(resolve, 400));
        let snap = tabs.snapshot();
        assert.equal(snap.tabs.length, 2, 'değiştirme sonrası sekme sayısı iki değil');
        assert.deepEqual(snap.tabs.map((tab) => tab.url), [urlA, urlB], 'değiştirme şeridi kümeden kurmadı');
        assert.equal(snap.activeId, snap.tabs[0].id, 'ilk normal sekme etkinleşmedi');
        assert.ok(tabs.viewOf(snap.activeId), 'etkin sekmenin görünümü yok');
        const afterReplaceActive = snap.activeId;

        const appended = await probe(`(async () => {
          const wait = async (fn, ms = 6000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const toggle = document.querySelector('[data-workspaces-toggle]');
          if (!toggle) return { ok: false, reason: 'çalışma alanı düğmesi yok' };
          toggle.click();
          if (!await wait(() => Boolean(document.querySelector('[data-workspace-row]')))) return { ok: false, reason: 'panelde küme satırı yok' };
          const btn = document.querySelector('[data-workspace-row] [data-workspace-append]');
          if (!btn) return { ok: false, reason: 'Ekle düğmesi yok' };
          btn.click();
          if (!await wait(() => !document.querySelector('[data-workspaces-panel]'))) return { ok: false, reason: 'panel kapanmadı' };
          await sleep(500);
          return { ok: true };
        })()`);
        assert.ok(appended?.ok, `çalışma alanı eklenemedi: ${JSON.stringify(appended)}`);
        await new Promise((resolve) => setTimeout(resolve, 400));
        snap = tabs.snapshot();
        assert.equal(snap.tabs.length, 4, 'ekleme sonrası sekme sayısı dört değil');
        assert.deepEqual(snap.tabs.map((tab) => tab.url), [urlA, urlB, urlA, urlB], 'eklenen sekmeler şeridin sonuna gelmedi');
        assert.equal(snap.activeId, afterReplaceActive, 'ekleme etkin sekmeyi değiştirdi');

        const removed = await probe(`(async () => {
          const wait = async (fn, ms = 6000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const overlays = () => String(document.documentElement.dataset.overlays ?? '').trim();
          const go = async (hash, view) => {
            location.hash = hash;
            return wait(() => {
              const views = document.querySelectorAll('[data-view]');
              return views.length === 1 && views[0].getAttribute('data-view') === view;
            }, 8000);
          };
          const toggle = document.querySelector('[data-workspaces-toggle]');
          if (!toggle) return { ok: false, reason: 'çalışma alanı düğmesi yok' };
          toggle.click();
          if (!await wait(() => Boolean(document.querySelector('[data-workspace-row]')))) return { ok: false, reason: 'panelde küme satırı yok' };
          const btn = document.querySelector('[data-workspace-row] [data-workspace-remove]');
          if (!btn) return { ok: false, reason: 'silme düğmesi yok' };
          btn.click();
          if (!await wait(() => document.querySelectorAll('[data-workspace-row]').length === 0 && Boolean(document.querySelector('[data-workspaces-empty]')))) return { ok: false, reason: 'küme satırı silinmedi' };
          const countZero = document.querySelector('[data-workspaces-count]')?.textContent?.trim() ?? '';
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          if (!await wait(() => !document.querySelector('[data-workspaces-panel]'), 3000)) return { ok: false, reason: 'Escape paneli kapatmadı' };
          await sleep(250);
          const overlaysClosed = overlays() || 'yok';
          if (!await go('#/hub', 'hub')) return { ok: false, reason: 'hub sayfasına dönülemedi' };
          await sleep(250);
          return { ok: true, countZero, overlaysClosed };
        })()`);
        assert.ok(removed?.ok, `çalışma alanı paneli doğrulanamadı: ${JSON.stringify(removed)}`);
        assert.equal(removed.countZero, dict['ws.count'].replace('{count}', '0'), 'silindikten sonra panel sayacı sıfırlanmadı');
        assert.ok(removed.overlaysClosed.startsWith('0'), `panel kapanınca katman sayacı temizlenmedi: ${removed.overlaysClosed}`);
        assert.equal(workspaces.list().total, 0, 'küme kayıttan silinmedi');
      } finally {
        tabs.disposeAll();
        tabs.closedStack.length = 0;
        store.update((doc) => { doc.workspaces = Array.isArray(before) ? before : []; });
        await probe(`(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          location.hash = '#/hub';
          await new Promise((r) => setTimeout(r, 300));
          return true;
        })()`);
        server.closeAllConnections?.();
        server.close();
      }
    });

    /* 1.3.0: uyuyan sekmeler arayüzden. Arka plan sekmesinin menüsünde "Bu sekmeyi uyut" satırı vardır,
       tıklanınca görünüm kapanır ve şeritte uyku işareti belirir; etkin sekmenin menüsünde bu satır
       yoktur ve uyuyan sekmeye tıklamak onu yeniden uyandırır. */
    await check('browser: tab menu sleeps a background tab and clicking it wakes the tab', async () => {
      tabs.disposeAll();
      tabs.closedStack.length = 0;
      try {
        const act = tabs.createTab('about:blank', { title: 'Etkin', activate: true });
        const bg = tabs.createTab('about:blank', { title: 'Uyku', activate: false });
        assert.ok(act?.id != null && bg?.id != null, 'uyku sekmeleri açılamadı');
        const slept = await probe(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const wait = async (fn, ms = 9000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const go = async (hash, view) => {
            location.hash = hash;
            return wait(() => {
              const views = document.querySelectorAll('[data-view]');
              return views.length === 1 && views[0].getAttribute('data-view') === view;
            }, 8000);
          };
          const root = () => document.querySelector('[data-view="browser"] [data-tab-layout]');
          const pick = (id) => {
            const els = [...document.querySelectorAll('[data-view="browser"] [data-tab-layout] [data-tab-id="' + id + '"]')];
            return els.length ? els[els.length - 1] : null;
          };
          const openDropdown = () => {
            if ((root()?.getAttribute('data-tab-layout') ?? '') !== 'switcher') return;
            const toggle = root()?.querySelector('button[aria-expanded]');
            if (toggle && toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
          };
          if (!await go('#/browser', 'browser')) return { ok: false, reason: 'tarayıcı sayfası açılmadı' };
          if (!await wait(() => Boolean(root()))) return { ok: false, reason: 'sekme şeridi çizilmedi' };
          openDropdown();
          if (!await wait(() => Boolean(pick(${act.id})) && Boolean(pick(${bg.id})))) return { ok: false, reason: 'sekme satırları şeritte yok' };
          const beforeAttr = pick(${bg.id}).getAttribute('data-tab-sleeping') ?? '';
          const chipBefore = Boolean(pick(${bg.id}).querySelector('[data-tab-sleeping-mark="1"]'));
          pick(${bg.id}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 320, clientY: 96 }));
          if (!await wait(() => Boolean(document.querySelector('[data-tab-menu]')))) return { ok: false, reason: 'sekme menüsü açılmadı' };
          const items = [...document.querySelectorAll('[data-tab-menu] [data-menu-action]')].map((el) => el.getAttribute('data-menu-action'));
          const sleepBtn = document.querySelector('[data-tab-menu] [data-menu-action="sleep"]');
          if (!sleepBtn) return { ok: false, reason: 'menüde uyut satırı yok', items };
          sleepBtn.click();
          await sleep(220);
          openDropdown();
          if (!await wait(() => pick(${bg.id})?.getAttribute('data-tab-sleeping') === '1')) return { ok: false, reason: 'uyuyan sekme işareti şeritte belirmedi' };
          const chip = Boolean(pick(${bg.id})?.querySelector('[data-tab-sleeping-mark="1"]') || pick(${bg.id})?.parentElement?.querySelector('[data-tab-sleeping-mark="1"]'));
          const menuGone = await wait(() => !document.querySelector('[data-tab-menu]'), 3000);
          return { ok: true, beforeAttr, chipBefore, chip, menuGone, items };
        })()`);
        assert.ok(slept?.ok, `elle uyutma menüsü doğrulanamadı: ${JSON.stringify(slept)}`);
        assert.equal(slept.beforeAttr, '', 'uyanık sekme baştan uyuyor görünüyor');
        assert.equal(slept.chipBefore, false, 'uyanık sekmede uyku işareti vardı');
        assert.ok(slept.items.includes('sleep'), `menüde uyut satırı yok: ${JSON.stringify(slept.items)}`);
        assert.equal(slept.chip, true, 'uyuyan sekmede uyku işareti belirmedi');
        assert.equal(slept.menuGone, true, 'menü seçimden sonra kapanmadı');
        await new Promise((resolve) => setTimeout(resolve, 250));
        let snap = tabs.snapshot();
        assert.equal(snap.tabs.find((tab) => tab.id === bg.id)?.sleeping, true, 'arka plan sekmesi uyumadı');
        assert.equal(tabs.viewOf(bg.id), null, 'uyuyan sekmenin görünümü kaldı');

        const activeMenu = await probe(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const wait = async (fn, ms = 6000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const root = () => document.querySelector('[data-view="browser"] [data-tab-layout]');
          const pick = (id) => {
            const els = [...document.querySelectorAll('[data-view="browser"] [data-tab-layout] [data-tab-id="' + id + '"]')];
            return els.length ? els[els.length - 1] : null;
          };
          if ((root()?.getAttribute('data-tab-layout') ?? '') === 'switcher') {
            const btn = root()?.querySelector('button[aria-expanded]');
            if (btn && btn.getAttribute('aria-expanded') !== 'true') btn.click();
          }
          if (!await wait(() => Boolean(pick(${act.id})))) return { ok: false, reason: 'etkin sekme satırı yok' };
          pick(${act.id}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 220, clientY: 96 }));
          if (!await wait(() => Boolean(document.querySelector('[data-tab-menu]')))) return { ok: false, reason: 'sekme menüsü açılmadı' };
          const actions = [...document.querySelectorAll('[data-tab-menu] [data-menu-action]')].map((el) => el.getAttribute('data-menu-action'));
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          const closed = await wait(() => !document.querySelector('[data-tab-menu]'), 3000);
          await sleep(200);
          return { ok: true, closed, actions };
        })()`);
        assert.ok(activeMenu?.ok, `etkin sekme menüsü doğrulanamadı: ${JSON.stringify(activeMenu)}`);
        assert.equal(activeMenu.closed, true, 'Escape sekme menüsünü kapatmadı');
        assert.ok(!activeMenu.actions.includes('sleep'), `etkin sekme menüsünde uyut satırı var: ${JSON.stringify(activeMenu.actions)}`);
        assert.ok(activeMenu.actions.includes('activate') && activeMenu.actions.includes('pin') && activeMenu.actions.includes('close'), `etkin sekme menüsü beklenen satırları taşımıyor: ${JSON.stringify(activeMenu.actions)}`);

        const woke = await probe(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const wait = async (fn, ms = 9000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const go = async (hash, view) => {
            location.hash = hash;
            return wait(() => {
              const views = document.querySelectorAll('[data-view]');
              return views.length === 1 && views[0].getAttribute('data-view') === view;
            }, 8000);
          };
          const root = () => document.querySelector('[data-view="browser"] [data-tab-layout]');
          const pick = (id) => {
            const els = [...document.querySelectorAll('[data-view="browser"] [data-tab-layout] [data-tab-id="' + id + '"]')];
            return els.length ? els[els.length - 1] : null;
          };
          if ((root()?.getAttribute('data-tab-layout') ?? '') === 'switcher') {
            const btn = root()?.querySelector('button[aria-expanded]');
            if (btn && btn.getAttribute('aria-expanded') !== 'true') btn.click();
          }
          if (!await wait(() => Boolean(pick(${bg.id})))) return { ok: false, reason: 'uyuyan sekme satırı yok' };
          pick(${bg.id}).click();
          const wokeUp = await wait(() => {
            const els = [...document.querySelectorAll('[data-view="browser"] [data-tab-layout] [data-tab-id="' + ${bg.id} + '"]')];
            return els.some((el) => el.getAttribute('data-tab-active') === '1' && el.getAttribute('data-tab-sleeping') !== '1');
          });
          if (!wokeUp) return { ok: false, reason: 'tıklanan uyuyan sekme uyanmadı' };
          await sleep(250);
          if (!await go('#/hub', 'hub')) return { ok: false, reason: 'hub sayfasına dönülemedi' };
          await sleep(250);
          return { ok: true };
        })()`);
        assert.ok(woke?.ok, `uyuyan sekme uyandırılamadı: ${JSON.stringify(woke)}`);
        await new Promise((resolve) => setTimeout(resolve, 250));
        snap = tabs.snapshot();
        assert.equal(snap.activeId, bg.id, 'uyandırılan sekme etkinleşmedi');
        assert.equal(snap.tabs.find((tab) => tab.id === bg.id)?.sleeping, false, 'uyandırılan sekme hâlâ uyuyor');
        assert.ok(tabs.viewOf(bg.id), 'uyandırılan sekmenin görünümü yok');
      } finally {
        tabs.disposeAll();
        tabs.closedStack.length = 0;
        await probe(`(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          location.hash = '#/hub';
          await new Promise((r) => setTimeout(r, 300));
          return true;
        })()`);
      }
    });

    /* 1.3.0: ayarlar araması. "reklam" yalnızca reklam engelleme kartını bırakır ve sayaç 1/15 olur,
       eşleşmeyen sorgu boş durumu çizer, temizle düğmesi ve Escape sorguyu silip bütün kartları geri getirir.
       1.4.0: Sansür kartı eklendiği için kart sayısı `total` üzerinden yürür. */
    await check('settings: search filters cards, reports counts and clears on Escape', async () => {
      const dict = require(`../shared/locales/${lang.currentLang()}.json`);
      const total = 15;
      const countText = (shown) => dict['set.searchCount'].replace('{shown}', String(shown)).replace('{total}', String(total));
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 9000) => {
          const end = Date.now() + ms;
          while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
          return false;
        };
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const setValue = (input, value) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(input, value);
          input.dispatchEvent(new Event('input', { bubbles: true }));
        };
        const input = () => document.querySelector('[data-settings-search]');
        const hidden = () => document.querySelectorAll('[data-settings-card][data-settings-hidden="1"]').length;
        const count = () => document.querySelector('[data-settings-search-count]')?.textContent?.trim() ?? '';
        const card = (id) => document.querySelector('[data-settings-card="' + id + '"]');
        const snap = () => ({
          hidden: hidden(),
          count: count(),
          empty: Boolean(document.querySelector('[data-settings-empty]')),
          clear: Boolean(document.querySelector('[data-settings-search-clear]')),
          value: input()?.value ?? '',
          adHidden: card('adblock')?.getAttribute('data-settings-hidden') ?? '',
          aboutHidden: card('about')?.getAttribute('data-settings-hidden') ?? '',
        });
        const go = async (hash, view) => {
          location.hash = hash;
          return wait(() => {
            const views = document.querySelectorAll('[data-view]');
            return views.length === 1 && views[0].getAttribute('data-view') === view;
          }, 8000);
        };
        if (!await go('#/settings', 'settings')) return { ok: false, reason: 'ayarlar sayfası açılmadı' };
        if (!await wait(() => document.querySelectorAll('[data-settings-card]').length === ${total} && Boolean(input()))) return { ok: false, reason: 'ayar kartları çizilmedi: ' + document.querySelectorAll('[data-settings-card]').length };
        const initial = snap();
        setValue(input(), 'reklam');
        if (!await wait(() => hidden() === ${total - 1} && card('adblock')?.getAttribute('data-settings-hidden') === '0')) return { ok: false, reason: 'reklam araması yalnızca reklam kartını bırakmadı: ' + hidden() };
        const adOnly = snap();
        setValue(input(), 'zzzznomatch');
        if (!await wait(() => hidden() === ${total} && Boolean(document.querySelector('[data-settings-empty]')))) return { ok: false, reason: 'eşleşmeyen aramada boş durum çizilmedi' };
        const none = snap();
        document.querySelector('[data-settings-search-clear]')?.click();
        if (!await wait(() => input()?.value === '' && hidden() === 0 && !document.querySelector('[data-settings-empty]'))) return { ok: false, reason: 'temizle düğmesi aramayı sıfırlamadı' };
        const cleared = snap();
        setValue(input(), 'reklam');
        if (!await wait(() => hidden() === ${total - 1})) return { ok: false, reason: 'ikinci arama karta daralmadı' };
        input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        if (!await wait(() => input()?.value === '' && hidden() === 0 && !document.querySelector('[data-settings-empty]'))) return { ok: false, reason: 'Escape aramayı temizlemedi' };
        const afterEsc = snap();
        if (!await go('#/hub', 'hub')) return { ok: false, reason: 'hub sayfasına dönülemedi' };
        await sleep(250);
        return { ok: true, initial, adOnly, none, cleared, afterEsc };
      })()`);
      assert.ok(result?.ok, `ayarlar araması doğrulanamadı: ${JSON.stringify(result)}`);
      assert.equal(result.initial.hidden, 0, 'başlangıçta gizli kart var');
      assert.equal(result.initial.count, countText(total), 'başlangıç sayacı tüm kartları göstermiyor');
      assert.equal(result.initial.empty, false, 'başlangıçta boş durum çizildi');
      assert.equal(result.initial.clear, false, 'boş aramada temizle düğmesi göründü');
      assert.equal(result.adOnly.hidden, total - 1, `reklam araması ${total - 1} kartı gizlemedi`);
      assert.equal(result.adOnly.adHidden, '0', 'reklam kartı açık kalmalıydı');
      assert.equal(result.adOnly.aboutHidden, '1', 'hakkında kartı gizlenmedi');
      assert.equal(result.adOnly.count, countText(1), 'reklam aramasının sayacı 1/15 değil');
      assert.equal(result.adOnly.clear, true, 'aramada temizle düğmesi çıkmadı');
      assert.equal(result.adOnly.empty, false, 'reklam aramasında boş durum çizildi');
      assert.equal(result.none.hidden, total, 'eşleşmeyen aramada bütün kartlar gizlenmedi');
      assert.equal(result.none.count, countText(0), 'eşleşmeyen arama sayacı 0/15 değil');
      assert.equal(result.none.empty, true, 'eşleşmeyen aramada boş durum çizilmedi');
      assert.equal(result.cleared.hidden, 0, 'temizle düğmesi kartları geri getirmedi');
      assert.equal(result.cleared.count, countText(total), 'temizle sonrası sayaç kart sayısını göstermiyor');
      assert.equal(result.cleared.empty, false, 'temizle sonrası boş durum kaldı');
      assert.equal(result.cleared.clear, false, 'temizle sonrası temizle düğmesi kaldı');
      assert.equal(result.cleared.value, '', 'temizle sonrası arama kutusu boş değil');
      assert.equal(result.afterEsc.hidden, 0, 'Escape kartları geri getirmedi');
      assert.equal(result.afterEsc.count, countText(total), 'Escape sonrası sayaç kart sayısını göstermiyor');
      assert.equal(result.afterEsc.value, '', 'Escape sonrası arama kutusu boş değil');
      assert.equal(result.afterEsc.clear, false, 'Escape sonrası temizle düğmesi kaldı');
    });

    /* 1.3.0: F1 kısayol penceresi. Hub sayfasındayken F1 ile açılır, üç grupta yirmi bir satır
       (1.4.0: gizli sekme ve sansür eklendi) çizer, overlay sayacına "dialog" yazar ve Escape ile kapanır. */
    await check('shell: F1 opens the shortcuts dialog with every bound group', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 9000) => {
          const end = Date.now() + ms;
          while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
          return false;
        };
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const go = async (hash, view) => {
          location.hash = hash;
          return wait(() => {
            const views = document.querySelectorAll('[data-view]');
            return views.length === 1 && views[0].getAttribute('data-view') === view;
          }, 8000);
        };
        const dialog = () => document.querySelector('[data-shortcuts-dialog]');
        const overlays = () => (document.documentElement.dataset.overlays ?? '').trim();
        if (!await go('#/hub', 'hub')) return { ok: false, reason: 'hub sayfası açılmadı' };
        if (!await wait(() => Boolean(document.querySelector('[data-hub-view]')))) return { ok: false, reason: 'hub görünümü çizilmedi' };
        if (dialog()) return { ok: false, reason: 'pencere kendiliğinden açık' };
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F1', bubbles: true, cancelable: true }));
        if (!await wait(() => Boolean(dialog()))) return { ok: false, reason: 'F1 pencereyi açmadı' };
        if (!await wait(() => document.querySelectorAll('[data-shortcut-dialog]').length >= 21)) return { ok: false, reason: 'kısayol satırları eksik: ' + document.querySelectorAll('[data-shortcut-dialog]').length };
        await wait(() => overlays().includes('dialog:1'), 3000);
        const overlaysOpen = overlays();
        const groups = [...document.querySelectorAll('[data-shortcuts-group]')].map((el) => el.getAttribute('data-shortcuts-group'));
        const keys = [...document.querySelectorAll('[data-shortcut-dialog]')].map((el) => el.getAttribute('data-shortcut-dialog'));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        if (!await wait(() => !dialog(), 3000)) return { ok: false, reason: 'Escape pencereyi kapatmadı' };
        await sleep(300);
        const overlaysClosed = overlays();
        if (!await go('#/hub', 'hub')) return { ok: false, reason: 'hub sayfasına dönülemedi' };
        await sleep(250);
        return { ok: true, groups, keys, overlaysOpen, overlaysClosed };
      })()`);
      assert.ok(result?.ok, `kısayol penceresi doğrulanamadı: ${JSON.stringify(result)}`);
      assert.deepEqual(result.groups, ['general', 'browser', 'hub'], 'kısayol grupları eksik ya da sırasız');
      assert.equal(result.keys.length, 21, 'kısayol satırı sayısı yirmi bir değil');
      for (const key of ['F1', 'Ctrl K', 'Ctrl T', 'Ctrl W', 'Ctrl Shift T', 'Ctrl H', 'Ctrl F', 'Ctrl Shift D', 'Ctrl Shift P', 'Ctrl Shift X']) {
        assert.ok(result.keys.includes(key), `kısayol satırı yok: ${key}`);
      }
      assert.ok(result.overlaysOpen.split(' ').includes('dialog:1'), `açık pencere overlay sayacına yazılmadı: ${result.overlaysOpen || 'yok'}`);
      assert.ok(result.overlaysClosed.startsWith('0'), `kapanan pencere overlay sayacından düşmedi: ${result.overlaysClosed || 'yok'}`);
    });

    /* 1.3.0: reklam listesi yenileme. Ayarlardan içe aktarılan liste kartta görünür; dosya diskten
       silinip "Yenile"ye basılınca satır eksik işaretlenir ama liste ayarlardan düşmez. */
    await check('settings: adblock refresh flags a missing imported list in the card', async () => {
      const before = JSON.parse(JSON.stringify(store.get().adBlock ?? {}));
      const uiRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'novus-adrefresh-ui-'));
      const listFile = path.join(uiRoot, 'ui-list.txt');
      fs.writeFileSync(listFile, '||ui.novus-adrefresh.invalid^\n', 'utf8');
      try {
        store.update((doc) => {
          doc.adBlock = { ...(before && typeof before === 'object' ? before : {}), enabled: true, custom: [], lists: [], allowlist: [] };
        });
        adblock.reload();
        const imported = adblock.importList(listFile);
        assert.ok(imported?.ok, `liste içe aktarılamadı: ${JSON.stringify(imported)}`);
        assert.equal(adblock.status().listFiles.length, 1, 'içe aktarılan liste durumda görünmüyor');
        const first = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const go = async (hash, view) => {
            location.hash = hash;
            return wait(() => {
              const views = document.querySelectorAll('[data-view]');
              return views.length === 1 && views[0].getAttribute('data-view') === view;
            }, 8000);
          };
          const chip = () => document.querySelector('[data-adblock-list="ui-list.txt"]');
          if (!await go('#/settings', 'settings')) return { ok: false, reason: 'ayarlar sayfası açılmadı' };
          if (!await wait(() => Boolean(document.querySelector('[data-adblock-card]')))) return { ok: false, reason: 'reklam kartı çizilmedi' };
          if (!await wait(() => Boolean(chip()), 8000)) return { ok: false, reason: 'liste etiketi kartta yok' };
          return {
            ok: true,
            hasRefresh: Boolean(document.querySelector('[data-adblock-refresh]')),
            missingBefore: chip().getAttribute('data-adblock-list-missing') ?? '',
          };
        })()`);
        assert.ok(first?.ok, `reklam kartı doğrulanamadı: ${JSON.stringify(first)}`);
        assert.equal(first.hasRefresh, true, 'yenile düğmesi liste varken çizilmedi');
        assert.equal(first.missingBefore, '0', 'dosya yerindeyken liste eksik işaretli');
        fs.rmSync(listFile, { force: true });
        const second = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const chip = () => document.querySelector('[data-adblock-list="ui-list.txt"]');
          const go = async (hash, view) => {
            location.hash = hash;
            return wait(() => {
              const views = document.querySelectorAll('[data-view]');
              return views.length === 1 && views[0].getAttribute('data-view') === view;
            }, 8000);
          };
          const btn = document.querySelector('[data-adblock-refresh]');
          if (!btn) return { ok: false, reason: 'yenile düğmesi yok' };
          btn.click();
          if (!await wait(() => chip()?.getAttribute('data-adblock-list-missing') === '1', 8000)) {
            return { ok: false, reason: 'eksik dosya işaretlenmedi: ' + (chip()?.getAttribute('data-adblock-list-missing') ?? 'etiket yok') };
          }
          const missingAfter = chip().getAttribute('data-adblock-list-missing') ?? '';
          if (!await go('#/hub', 'hub')) return { ok: false, reason: 'hub sayfasına dönülemedi' };
          await sleep(250);
          return { ok: true, missingAfter };
        })()`);
        assert.ok(second?.ok, `liste yenileme arayüzden doğrulanamadı: ${JSON.stringify(second)}`);
        assert.equal(second.missingAfter, '1', 'silinen liste eksik işaretlenmedi');
        assert.equal(adblock.status().listFiles.length, 1, 'eksik liste ayarlardan sessizce düştü');
        assert.deepEqual(adblock.status().listFiles, [listFile], 'eksik liste yolu ayarlarda kalmadı');
      } finally {
        store.update((doc) => {
          doc.adBlock = before && typeof before === 'object' ? before : {};
        });
        adblock.reload();
        await probe(`(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          location.hash = '#/hub';
          await new Promise((r) => setTimeout(r, 300));
          return true;
        })()`);
        fs.rmSync(uiRoot, { recursive: true, force: true });
      }
    });

    /* 1.3.0: onar sayfasında kurulu uygulamalar kartı. Kayıt defteri taraması satırları çizer;
       kaldırılabilir satırın düğmesi açıktır ama onay diyaloğu kapalı kalır. Üstteki güvenlik
       kartında Defender düğmesi boşta ve basılabilir durur (kendiliğinden taranmaz). */
    await check('repair: installed apps card lists rows and the defender card stays idle', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 9000) => {
          const end = Date.now() + ms;
          while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
          return false;
        };
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const go = async (hash, view) => {
          location.hash = hash;
          return wait(() => {
            const views = document.querySelectorAll('[data-view]');
            return views.length === 1 && views[0].getAttribute('data-view') === view;
          }, 8000);
        };
        if (!await go('#/repair', 'repair')) return { ok: false, reason: 'onar sayfası açılmadı' };
        if (!await wait(() => Boolean(document.querySelector('[data-installed-list]')))) return { ok: false, reason: 'kurulu uygulamalar kartı çizilmedi' };
        const card = document.querySelector('[data-installed-list]');
        if (!await wait(() => document.querySelectorAll('[data-installed-row]').length >= 1, 40000)) {
          return { ok: false, reason: 'kurulu uygulama satırı gelmedi: ' + (card?.innerText ?? '').slice(0, 160) };
        }
        const rows = [...document.querySelectorAll('[data-installed-row]')];
        const names = rows.map((el) => el.getAttribute('data-installed-name') ?? '');
        const killables = [...document.querySelectorAll('[data-installed-uninstall]')];
        const refresh = document.querySelector('[data-installed-refresh]');
        const def = document.querySelector('[data-security-defender]');
        const scan = def?.querySelector('[data-security-defender-scan]') ?? null;
        const snap = {
          rows: rows.length,
          namesOk: names.length === rows.length && names.every((name) => name.trim().length > 0),
          count: Boolean(document.querySelector('[data-installed-count]')),
          note: (document.querySelector('[data-installed-note]')?.textContent ?? '').trim().length,
          uninstallBtns: killables.length,
          uninstallable: killables.filter((el) => el.disabled === false).length,
          dialog: document.querySelectorAll('[data-installed-dialog]').length,
          refreshEnabled: refresh ? refresh.disabled === false : false,
          card: Boolean(document.querySelector('[data-security-card]')),
          defenderState: def?.getAttribute('data-security-defender-state') ?? '',
          scanBtn: Boolean(scan),
          scanEnabled: scan ? scan.disabled === false : false,
        };
        if (!await go('#/hub', 'hub')) return { ok: false, reason: 'hub sayfasına dönülemedi' };
        await sleep(250);
        return { ok: true, ...snap };
      })()`);
      assert.ok(result?.ok, `kurulu uygulamalar kartı doğrulanamadı: ${JSON.stringify(result)}`);
      assert.ok(result.rows >= 1, 'kurulu uygulama satırı yok');
      assert.equal(result.namesOk, true, 'satır adları boş');
      assert.equal(result.count, true, 'kurulu uygulama sayacı yok');
      assert.ok(result.note > 0, 'liste altı notu boş');
      assert.ok(result.uninstallBtns >= 1, 'kaldırma düğmesi çizilmedi');
      assert.ok(result.uninstallable >= 1, 'hiçbir satır kaldırılabilir değil');
      assert.equal(result.dialog, 0, 'onay diyaloğu kendiliğinden açık');
      assert.equal(result.refreshEnabled, true, 'yenile düğmesi tarama bittikten sonra da kapalı');
      assert.equal(result.card, true, 'güvenlik kartı yok');
      assert.equal(result.defenderState, 'idle', 'Defender kartı boşta değil');
      assert.equal(result.scanBtn, true, 'Defender hızlı tarama düğmesi yok');
      assert.equal(result.scanEnabled, true, 'Defender hızlı tarama düğmesi kapalı');
    });

    /* 1.3.0: bağlantı noktaları kartı. Canlı soket listesi satırları çizer; durumlar yalnızca
       listen/established olur, port ve pid sayısaldır, kapatma düğmeleri çizilir ama diyalog kapalıdır. */
    await check('boost: ports card lists live sockets with guarded kill buttons', async () => {
      const result = await probe(`(async () => {
        const wait = async (fn, ms = 9000) => {
          const end = Date.now() + ms;
          while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
          return false;
        };
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const go = async (hash, view) => {
          location.hash = hash;
          return wait(() => {
            const views = document.querySelectorAll('[data-view]');
            return views.length === 1 && views[0].getAttribute('data-view') === view;
          }, 8000);
        };
        if (!await go('#/boost', 'boost')) return { ok: false, reason: 'performans sayfası açılmadı' };
        if (!await wait(() => Boolean(document.querySelector('[data-ports-card]')))) return { ok: false, reason: 'bağlantı kartı çizilmedi' };
        const card = document.querySelector('[data-ports-card]');
        if (!await wait(() => document.querySelectorAll('[data-ports-row]').length >= 1, 40000)) {
          return { ok: false, reason: 'bağlantı satırı gelmedi: ' + (card?.innerText ?? '').slice(0, 160) };
        }
        const rows = [...document.querySelectorAll('[data-ports-row]')];
        const states = rows.map((el) => el.getAttribute('data-ports-state') ?? '');
        const portsOk = rows.every((el) => {
          const value = Number(el.getAttribute('data-ports-port'));
          return Number.isInteger(value) && value >= 0 && value <= 65535;
        });
        const pidsOk = rows.every((el) => {
          const value = Number(el.getAttribute('data-ports-pid'));
          return Number.isInteger(value) && value >= 0;
        });
        const refresh = document.querySelector('[data-ports-refresh]');
        const snap = {
          rows: rows.length,
          states,
          portsOk,
          pidsOk,
          count: Boolean(document.querySelector('[data-ports-count]')),
          note: (document.querySelector('[data-ports-note]')?.textContent ?? '').trim().length,
          error: Boolean(document.querySelector('[data-ports-error]')),
          refreshEnabled: refresh ? refresh.disabled === false : false,
          dialog: document.querySelectorAll('[data-ports-dialog]').length,
          killBtns: document.querySelectorAll('[data-ports-kill]').length,
        };
        if (!await go('#/hub', 'hub')) return { ok: false, reason: 'hub sayfasına dönülemedi' };
        await sleep(250);
        return { ok: true, ...snap };
      })()`);
      assert.ok(result?.ok, `bağlantı noktaları kartı doğrulanamadı: ${JSON.stringify(result)}`);
      assert.ok(result.rows >= 1, 'bağlantı satırı yok');
      assert.ok(result.states.every((state) => state === 'listen' || state === 'established'), `beklenmeyen soket durumu: ${JSON.stringify(result.states)}`);
      assert.equal(result.portsOk, true, 'satır portu sayısal değil');
      assert.equal(result.pidsOk, true, 'satır pid değeri sayısal değil');
      assert.equal(result.count, true, 'bağlantı sayacı yok');
      assert.ok(result.note > 0, 'liste altı notu boş');
      assert.equal(result.error, false, 'kart hata metni çizdi');
      assert.equal(result.refreshEnabled, true, 'yenile düğmesi tarama bittikten sonra da kapalı');
      assert.equal(result.dialog, 0, 'kapatma onayı kendiliğinden açık');
      assert.ok(result.killBtns >= 1, 'kapatma düğmesi çizilmedi');
    });
  }

  /* The three 0.9.0 checks below drive the renderer as well, so they need the same guard. */
  if (probe) {
    /* 0.9.0: the tear-off keyboard path. Both entry points — the shell's own listener and the
       native menu channel — have to land on the same main-side decision. */
    await check('Ctrl+Shift+D detaches the active tab and the second press brings it back', async () => {
      const until = async (fn, ms = 9000) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) { if (fn()) return true; await new Promise((resolve) => setTimeout(resolve, 100)); }
        return false;
      };
      const isDetached = (id) => Boolean(tabs?.snapshot()?.tabs?.find((tab) => tab.id === id)?.detached);
      // An earlier tear-off left behind would make the first press an undo instead of a detach.
      for (const tab of (tabs?.snapshot()?.tabs ?? []).filter((item) => item.detached)) tabs.reattachToMain(tab.id);
      await until(() => (tabs?.snapshot()?.tabs ?? []).every((tab) => !tab.detached));

      const opened = tabs?.createTab('https://example.com/detach-key', { activate: true });
      assert.ok(opened?.id, `sekme açılamadı: ${JSON.stringify(opened)}`);
      const id = opened.id;
      const dict = require(`../shared/locales/${lang.currentLang()}.json`);
      try {
        await until(() => tabs?.snapshot()?.activeId === id);
        await probe(`(async () => {
          (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', {
            key: 'd', code: 'KeyD', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true,
          }));
          return true;
        })()`);
        assert.ok(await until(() => isDetached(id)), 'Ctrl+Shift+D sekmeyi ayırmadı');
        const toastText = async () => String(await probe(`(() => [...document.querySelectorAll('[data-sonner-toast]')].map((n) => n.innerText).join(' | '))()`) ?? '');
        // Sonner keeps the previous toast on screen for a moment, so the expected line is waited
        // for instead of read once — an empty first hit is normal, not a failure.
        let detachedToast = '';
        const toastDeadline = Date.now() + 6000;
        do {
          detachedToast = await toastText();
          if (detachedToast.includes(dict['detach.done'])) break;
          await new Promise((resolve) => setTimeout(resolve, 200));
        } while (Date.now() < toastDeadline);
        assert.ok(detachedToast.includes(dict['detach.done']), `ayırma bildirimi yok: ${JSON.stringify(detachedToast)}`);

        // The native menu accelerator rides 'menu:invoke'; same action, different door.
        getWindow?.()?.webContents?.send('menu:invoke', { channel: 'menu:toggleDetach' });
        assert.ok(await until(() => !isDetached(id)), 'menü kısayolu sekmeyi geri almadı');
        let revertedToast = '';
        const revertDeadline = Date.now() + 6000;
        do {
          revertedToast = await toastText();
          if (revertedToast.includes(dict['detach.reverted'])) break;
          await new Promise((resolve) => setTimeout(resolve, 200));
        } while (Date.now() < revertDeadline);
        assert.ok(revertedToast.includes(dict['detach.reverted']), `geri alma bildirimi yok: ${JSON.stringify(revertedToast)}`);
        assert.ok(tabs?.snapshot()?.tabs?.some((tab) => tab.id === id), 'geri alınan sekme kayboldu');
        // The tab is back in the window, so its view must belong to the shell again.
        assert.equal(tabs?.detachedWindow(id), null, 'ayrı pencere kapanmadı');
      } finally {
        tabs?.close?.(id);
        await probe(`(location.hash = '#/hub', true)`);
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
    });

    /* 0.9.0: switching the language has to redraw the React shell *and* rebuild the native menu,
       without a reload. Reading the real application menu back is what proves main followed
       along instead of only the page changing. */
    await check('language card switches the shell and the native menu, then switches back', async () => {
      const tr = require('../shared/locales/tr.json');
      const en = require('../shared/locales/en.json');
      const previousLang = store.get().settings.lang ?? 'tr';
      const paletteLabel = () => {
        const menu = Menu.getApplicationMenu();
        const items = menu?.items?.flatMap((item) => item.submenu?.items ?? []) ?? [];
        return items.find((item) => item.accelerator === 'CmdOrCtrl+K')?.label ?? '';
      };
      /**
       * Pick one language in the Ayarlar card. The omni placeholder and the card body are read
       * instead of the rail labels, because a collapsed sidebar legitimately renders no text at
       * all — those two are dictionary-driven on every screen size.
       */
      const switchTo = (code, appliedToast) => probe(`(async () => {
        const wait = async (fn, ms = 9000) => {
          const deadline = Date.now() + ms;
          while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
          return false;
        };
        location.hash = '#/settings';
        if (!await wait(() => document.querySelector('[data-lang-card]') && document.querySelector('[data-omni]'))) return { ok: false, step: 'mount' };
        const before = { lang: document.documentElement.lang, omni: document.querySelector('[data-omni]')?.placeholder ?? '' };
        const button = document.querySelector('[data-lang-card] [data-lang-choice="${code}"]');
        if (!button) return { ok: false, step: 'choice' };
        button.click();
        if (!await wait(() => document.documentElement.lang === '${code}')) return { ok: false, step: 'apply' };
        if (!await wait(() => document.querySelector('[data-omni]')?.placeholder !== before.omni)) return { ok: false, step: 'omni' };
        /* Sonner stacks the previous check's toasts on screen for a moment, so the confirmation
           line is waited for instead of read once — the same reason the detach check polls. */
        const toastText = () => [...document.querySelectorAll('[data-sonner-toast]')].map((n) => n.innerText).join(' | ');
        let toast = toastText();
        await wait(() => { toast = toastText(); return toast.includes(${JSON.stringify(String(appliedToast))}); }, 4000);
        return {
          ok: true,
          before,
          omni: document.querySelector('[data-omni]')?.placeholder ?? '',
          aria: document.querySelector('[data-omni]')?.getAttribute('aria-label') ?? '',
          boost: document.querySelector('[data-nav="boost"]')?.innerText.trim() ?? '',
          card: document.querySelector('[data-lang-card]')?.innerText ?? '',
          toast,
          state: document.querySelector('[data-lang-state]')?.innerText ?? '',
          overflow: (() => { const el = document.querySelector('[data-lang-card]'); return el ? { sw: el.scrollWidth, cw: el.clientWidth } : null; })(),
        };
      })()`);
      try {
        const english = await switchTo('en', en['lang.applied'].replace('{name}', en['lang.name.en']));
        assert.ok(english?.ok, `ingilizceye geçilemedi: ${JSON.stringify(english)}`);
        assert.equal(english.omni, en['topbar.placeholder'], 'omni kutusu çevrilmedi');
        assert.equal(english.aria, en['topbar.omniAria'], 'omni erişilebilir adı çevrilmedi');
        assert.ok(english.card.includes(en['lang.cardTitle']), 'dil kartı başlığı çevrilmedi');
        assert.ok(english.card.includes(en['lang.cardDesc']), 'dil kartı açıklaması çevrilmedi');
        assert.ok(english.state.startsWith(en['lang.systemDetected'].split('{')[0].trim()), `sistem rozeti çevrilmedi: ${english.state}`);
        assert.ok(english.toast.includes(en['lang.applied'].replace('{name}', 'English')), `bildirim çevrilmedi: ${english.toast}`);
        // Rail labels only exist while the sidebar is expanded; then they must follow too. The
        // strip also paints the Alt+n index after the label, so the prefix is what is compared.
        if (english.boost) assert.ok(english.boost.startsWith(en['nav.boost.title']), `kenar çubuğu çevrilmedi: ${english.boost}`);
        assert.equal(store.get().settings.lang, 'en', 'tercih yazılmadı');
        assert.equal(store.get().settings.langAsked, true, 'ilk soru cevaplanmış sayılmadı');
        assert.equal(paletteLabel(), en['menu.palette'], `yerel menü yenilenmedi: ${paletteLabel()}`);
        assert.ok(english.overflow && english.overflow.sw <= english.overflow.cw + 1, `dil kartı yatay taşıyor: ${JSON.stringify(english.overflow)}`);

        const turkish = await switchTo('tr', tr['lang.applied'].replace('{name}', tr['lang.name.tr']));
        assert.ok(turkish?.ok, `türkçeye dönülemedi: ${JSON.stringify(turkish)}`);
        assert.equal(turkish.omni, tr['topbar.placeholder'], 'geri dönüşte omni Türkçe değil');
        assert.ok(turkish.card.includes(tr['lang.cardTitle']), 'geri dönüşte kart Türkçe değil');
        if (turkish.boost) assert.ok(turkish.boost.startsWith(tr['nav.boost.title']), `geri dönüşte kenar çubuğu Türkçe değil: ${turkish.boost}`);
        assert.equal(paletteLabel(), tr['menu.palette'], 'yerel menü Türkçeye dönmedi');
      } finally {
        // Leave the interface in the language the run started in, for every check that follows.
        if ((await probe(`document.documentElement.lang`)) !== previousLang) {
          await probe(`(async () => {
            location.hash = '#/settings';
            const deadline = Date.now() + 6000;
            while (Date.now() < deadline) {
              const btn = document.querySelector('[data-lang-card] [data-lang-choice="${previousLang}"]');
              if (btn) { btn.click(); await new Promise((r) => setTimeout(r, 350)); return true; }
              await new Promise((r) => setTimeout(r, 120));
            }
            return false;
          })()`);
        }
        store.setSettings({ lang: previousLang });
      }
    });

    /*
      1.0.0 (sekme oturumu) from the user's side: the Ayarlar card says what is saved, the switch
      reaches main, and clearing from the card really drops the stored strip. Only data attributes are
      read — every word on that card is copy and follows the language.
    */
    await check('settings: the session card reads the strip and the switch clears it', async () => {
      const before = store.get().settings.restoreSession;
      const beforeSession = JSON.parse(JSON.stringify(store.get().session ?? {}));
      try {
        store.setSettings({ restoreSession: true });
        const seed = (count) => store.update((data) => {
          data.session = {
            tabs: Array.from({ length: count }, (_unused, index) => ({ url: `https://novus.invalid/${index}`, title: `S${index}` })),
            active: 0,
            window: { x: 120, y: 80, width: 1440, height: 900 },
            at: Date.now(),
          };
        });
        seed(3);
        /* The Ayarlar card reads the summary out of `data:get`, which the shell fetches once at boot.
           Reloading is what a real restart does, so that is how the card is given the seeded strip —
           the injected script dies with the document, which the harness swallows as `false`. */
        await probe(`location.hash = '#/settings'; location.reload()`);
        let ready = false;
        const readyBy = Date.now() + 25000;
        while (Date.now() < readyBy && !ready) {
          await new Promise((resolve) => setTimeout(resolve, 200));
          ready = await probe(`document.documentElement.dataset.novusReady === '1' && Boolean(document.querySelector('[data-session-card]'))`);
        }
        assert.equal(Boolean(ready), true, 'kabuk oturum kartıyla birlikte yeniden yüklenmedi');
        const flow = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const state = () => document.querySelector('[data-session-toggle]')?.getAttribute('data-state') ?? '';
          const text = () => document.querySelector('[data-session-card]')?.innerText ?? '';
          if (!await wait(() => state() === 'checked')) return { ok: false, step: 'switch', state: state() };
          const seeded = text();
          const clearEnabled = document.querySelector('[data-session-clear]')?.disabled !== true;
          document.querySelector('[data-session-clear]')?.click();
          if (!await wait(() => !text().includes('1440'))) return { ok: false, step: 'clear', seeded, now: text() };
          location.hash = '#/hub';
          return { ok: true, seeded, clearEnabled };
        })()`);
        assert.ok(flow?.ok, `oturum kartı: ${JSON.stringify(flow)}`);
        // Numbers, not words: the card has to report the saved strip, and "1440×900" and the tab
        // count are the same digits in Turkish and English.
        assert.ok(flow.seeded.includes('1440') && flow.seeded.includes('900'), `kart kayıtlı pencereyi söylemiyor: ${flow.seeded}`);
        assert.ok(/\b3\b/.test(flow.seeded), `kart kayıtlı sekme sayısını söylemiyor: ${flow.seeded}`);
        assert.equal(flow.clearEnabled, true, 'kayıtlı oturum varken temizleme pasif');
        assert.equal(store.get().session.tabs.length, 0, 'karttan temizlenen oturum duruyor');
        assert.equal(store.get().session.window, null, 'temizleme pencere hatasını bırakıyor');

        /* Switching the preference off is the destructive half: main drops what was saved, so the
           next boot cannot reopen tabs the user just said they do not want (src/main/ipc.js). */
        seed(2);
        await probe(`location.hash = '#/settings'; location.reload()`);
        let reseeded = false;
        const againBy = Date.now() + 25000;
        while (Date.now() < againBy && !reseeded) {
          await new Promise((resolve) => setTimeout(resolve, 200));
          reseeded = await probe(`document.documentElement.dataset.novusReady === '1' && (document.querySelector('[data-session-card]')?.innerText ?? '').includes('1440')`);
        }
        assert.equal(Boolean(reseeded), true, 'yeniden yükleme kaydı karta taşımadı');
        const flipped = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          const state = () => document.querySelector('[data-session-toggle]')?.getAttribute('data-state') ?? '';
          const text = () => document.querySelector('[data-session-card]')?.innerText ?? '';
          if (!await wait(() => state() === 'checked')) return { ok: false, step: 'remount', state: state() };
          const on = text();
          document.querySelector('[data-session-toggle]')?.click();
          if (!await wait(() => state() === 'unchecked')) return { ok: false, step: 'toggle', state: state() };
          const off = text();
          document.querySelector('[data-session-toggle]')?.click();
          if (!await wait(() => state() === 'checked')) return { ok: false, step: 'retoggle', state: state() };
          location.hash = '#/hub';
          return { ok: true, on, off };
        })()`);
        assert.ok(flipped?.ok, `oturum anahtarı: ${JSON.stringify(flipped)}`);
        assert.equal(store.get().session.tabs.length, 0, 'anahtar kapatılınca kayıt düşmedi');
        assert.ok(flipped.off !== flipped.on, 'anahtar kartın durumunu değiştirmedi');
        assert.equal(store.get().settings.restoreSession, true, 'anahtar geri alınırken tercih bozuldu');
      } finally {
        store.setSettings({ restoreSession: before !== false });
        store.update((data) => { data.session = beforeSession; });
      }
    });

    /* 0.9.0: the update card against a feed served from this process. Nothing external is
       contacted and no installer is launched — the flow is walked up to the confirmation gate. */
    await check('update card: check, progress, verify and the two-step install', async () => {
      const dict = require(`../shared/locales/${lang.currentLang()}.json`);
      const payload = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(220 * 1024, 7)]);
      /* The feed has to outrank the running build, or the card is right to say "up to
         date". A fixed 0.99.0 stopped being newer the day the app reached 1.0.0. */
      const [maj, min, pat] = String(app.getVersion()).split('.').map((part) => Number(part) || 0);
      const newer = `${maj}.${min}.${pat + 1}`;
      const newerRe = new RegExp(newer.replace(/\./g, '\\.'));
      const artifact = `Novus-Setup-${newer}.exe`;
      const manifest = [
        `version: ${newer}`,
        'files:',
        `  - url: ${artifact}`,
        `    sha512: ${crypto.createHash('sha512').update(payload).digest('base64')}`,
        `    size: ${payload.length}`,
        'notes: |',
        '  ## selftest feed',
        '  - **kalın** satır',
        '  - `kod` parçası',
        '',
        '  düz paragraf',
      ].join('\n');
      /* Same bytes, same artifact, digest labelled the way GitHub labels an asset — the shape the
         shipped release feed answers with. Downloaded over http so the transfer itself hashes
         twice instead of trusting the constant. */
      const shaManifest = [
        `version: ${newer}`,
        'files:',
        `  - url: ${artifact}`,
        `    sha512: sha256:${crypto.createHash('sha256').update(payload).digest('hex')}`,
        `    size: ${payload.length}`,
        'notes: |',
        '  sha256 etiketli besleme',
      ].join('\n');
      let hits = 0;
      const server = http.createServer((req, res) => {
        hits += 1;
        if (req.url === '/latest.yml') {
          res.writeHead(200, { 'Content-Type': 'text/yaml; charset=utf-8' });
          res.end(manifest);
          return;
        }
        if (req.url === '/latest-sha256.yml') {
          res.writeHead(200, { 'Content-Type': 'text/yaml; charset=utf-8' });
          res.end(shaManifest);
          return;
        }
        if (req.url === `/${artifact}`) {
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(payload.length) });
          let offset = 0;
          const tick = () => {
            if (offset >= payload.length) { res.end(); return; }
            const take = Math.min(24576, payload.length - offset);
            res.write(payload.subarray(offset, offset + take));
            offset += take;
            if (offset < payload.length) setTimeout(tick, 45);
            else res.end();
          };
          tick();
          return;
        }
        res.writeHead(404);
        res.end('nope');
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const feed = `http://127.0.0.1:${server.address().port}/latest.yml`;
      const previous = { ...store.get().settings };
      store.setSettings({ updateUrl: feed, updateRepo: '', updateDir: '', updateChannel: 'stable', updateArmed: false });
      try {
        const result = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          location.hash = '#/launcher';
          if (!await wait(() => document.querySelector('[data-update-card]'))) return { ok: false, step: 'mount' };
          const steps = [];
          const off = window.novus.update.onProgress((s) => steps.push(s));
          document.querySelector('[data-update-check]').click();
          if (!await wait(() => document.querySelector('[data-update-download]'), 20000)) {
            off();
            return { ok: false, step: 'available', card: document.querySelector('[data-update-card]')?.innerText ?? '' };
          }
          const badge = document.querySelector('[data-update-state]')?.innerText.trim() ?? '';
          const notes = document.querySelector('[data-update-card]')?.innerText ?? '';
          const notesEl = document.querySelector('[data-update-notes]');
          const mdHeading = notesEl?.querySelector('h4, h5, h6')?.innerText.trim() ?? '';
          const mdBold = notesEl?.querySelector('strong')?.innerText.trim() ?? '';
          const mdCode = notesEl?.querySelector('code')?.innerText.trim() ?? '';
          const mdItems = notesEl?.querySelectorAll('li').length ?? 0;
          document.querySelector('[data-update-download]').click();
          const armed = await wait(() => document.querySelector('[data-update-install]'), 25000);
          await new Promise((r) => setTimeout(r, 250));
          off();
          if (!armed) return { ok: false, step: 'download', steps };
          document.querySelector('[data-update-install]').click();
          if (!await wait(() => document.querySelector('[data-update-confirm]'))) return { ok: false, step: 'confirm' };
          const blocked = document.querySelector('[data-update-run]')?.disabled !== false;
          document.querySelector('[data-update-ack]').click();
          if (!await wait(() => document.querySelector('[data-update-run]')?.disabled === false)) return { ok: false, step: 'arm' };
          const card = document.querySelector('[data-update-card]')?.innerText ?? '';
          const overflow = (() => { const el = document.querySelector('[data-update-card]'); return el ? { sw: el.scrollWidth, cw: el.clientWidth } : null; })();
          document.querySelector('[data-update-source]').click();
          await new Promise((r) => setTimeout(r, 300));
          const fields = ['url', 'repo', 'dir'].every((k) => document.querySelector('[data-update-' + k + ']').value !== undefined);
          const urlValue = document.querySelector('[data-update-url]')?.value ?? '';
          location.hash = '#/hub';
          await new Promise((r) => setTimeout(r, 300));
          return { ok: true, badge, notes, mdHeading, mdBold, mdCode, mdItems, card, steps, blocked, overflow, fields, urlValue };
        })()`);
        assert.ok(result?.ok, `güncelleme kartı: ${JSON.stringify(result)}`);
        assert.equal(hits >= 2, true, 'manifest ya da paket istenmedi');
        assert.ok(result.urlValue.includes('127.0.0.1'), `kaynak alanı dolu gelmedi: ${result.urlValue}`);
        assert.equal(result.blocked, true, 'onay verilmeden kurulum butonu açıktı');
        assert.ok(result.fields, 'kaynak alanlarından biri yok');
        const phases = (result.steps ?? []).map((step) => step.phase);
        assert.ok(phases.includes('start') && phases.includes('progress') && phases.includes('done'), `ilerleme olayları: ${phases.join(',')}`);
        const marks = (result.steps ?? []).filter((step) => step.phase === 'progress');
        assert.ok(marks.length >= 2, `tek bir ilerleme olayı bile yok: ${marks.length}`);
        assert.ok(marks.every((step) => step.received > 0 && step.total === payload.length), 'bayt sayacı yanlış');
        assert.ok(marks.some((step) => step.percent >= 1 && step.percent <= 99), 'yüzde hiç aralık görmedi');
        assert.ok(result.card.includes(dict['update.verified']), `doğrulama durumu kartta yok: ${result.card.slice(0, 220)}`);
        assert.ok(result.badge === dict['update.available'] || newerRe.test(result.badge), `rozet yeni sürümü söylemiyor: ${result.badge}`);
        assert.ok(newerRe.test(result.notes), 'yeni sürüm kartta görünmüyor');
        assert.ok(/selftest feed/.test(result.notes), 'sürüm notları kartta yok');
        assert.equal(result.mdHeading, 'selftest feed', `sürüm notu başlığı çizilmedi: ${result.mdHeading}`);
        assert.equal(result.mdBold, 'kalın', `sürüm notu kalın kısmı çizilmedi: ${result.mdBold}`);
        assert.equal(result.mdCode, 'kod', `sürüm notu kod parçası çizilmedi: ${result.mdCode}`);
        assert.ok(result.mdItems >= 2, `sürüm notu maddeleri çizilmedi: ${result.mdItems}`);
        assert.ok(result.overflow && result.overflow.sw <= result.overflow.cw + 1, `güncelleme kartı yatay taşıyor: ${JSON.stringify(result.overflow)}`);
        assert.equal(store.get().settings.updateArmed, true, 'onay anahtarı kaydedilmedi');

        /*
          1.0.0 (kurulumu kapanışta başlat), walked through the real buttons on a fresh mount of the
          card: choosing "kapanışta" changes the confirmation, running it parks the verified package
          instead of touching a live app, and the parked row can be given up again. Nothing is
          launched here — the queue is written, shown on the card, and cancelled.
        */
        const queuedFlow = await probe(`(async () => {
          const wait = async (fn, ms = 9000) => {
            const deadline = Date.now() + ms;
            while (Date.now() < deadline) { if (fn()) return true; await new Promise((r) => setTimeout(r, 90)); }
            return false;
          };
          location.hash = '#/launcher';
          if (!await wait(() => document.querySelector('[data-update-install]'))) return { ok: false, step: 'remount' };
          document.querySelector('[data-update-install]').click();
          if (!await wait(() => document.querySelector('[data-update-run]'))) return { ok: false, step: 'confirm' };
          /* A packaged build opens with “kapanışta” already selected, so the probe has to move to
             the other mode first: clicking the option that is already active would prove nothing. */
          const pick = async (want) => {
            const btn = document.querySelector('[data-update-when="' + want + '"]');
            if (!btn) return { ok: false, step: 'when-' + want };
            if (btn.getAttribute('aria-pressed') === 'true') return { ok: true };
            const before = document.querySelector('[data-update-run]')?.innerText.trim() ?? '';
            btn.click();
            if (!await wait(() => document.querySelector('[data-update-run]')?.innerText.trim() !== before)) return { ok: false, step: 'when-' + want };
            return { ok: true };
          };
          const nowStep = await pick('now');
          if (!nowStep.ok) return nowStep;
          const atOnce = document.querySelector('[data-update-run]')?.innerText.trim() ?? '';
          const offeredNow = Boolean(document.querySelector('[data-update-quit]'));
          const quitStep = await pick('quit');
          if (!quitStep.ok) return quitStep;
          const onQuit = document.querySelector('[data-update-run]')?.innerText.trim() ?? '';
          const offeredQuit = Boolean(document.querySelector('[data-update-quit]'));
          document.querySelector('[data-update-run]').click();
          if (!await wait(() => document.querySelector('[data-update-queued]'))) return { ok: false, step: 'queued' };
          const row = document.querySelector('[data-update-queued]')?.innerText ?? '';
          const badge = document.querySelector('[data-update-state]')?.innerText.trim() ?? '';
          document.querySelector('[data-update-cancel-queue]').click();
          if (!await wait(() => !document.querySelector('[data-update-queued]'))) return { ok: false, step: 'cancel' };
          location.hash = '#/hub';
          return { ok: true, atOnce, onQuit, offeredNow, offeredQuit, row, badge };
        })()`);
        assert.ok(queuedFlow?.ok, `kapanışa alma akışı: ${JSON.stringify(queuedFlow)}`);
        assert.ok(queuedFlow.atOnce && queuedFlow.onQuit !== queuedFlow.atOnce, 'kapanış modu onay düğmesini değiştirmedi');
        assert.equal(queuedFlow.offeredNow, false, 'hemen kurulum modunda kapanış düğmesi var');
        assert.equal(queuedFlow.offeredQuit, true, 'kapanış modunda “şimdi kapan” seçeneği yok');
        assert.equal(queuedFlow.badge, dict['update.queued'], 'rozet bekleyen kurulumu söylemiyor');
        assert.ok(queuedFlow.row.includes(artifact), `kuyruk kartta paketi söylemiyor: ${queuedFlow.row}`);
        assert.equal(update.pendingInstall().queued, false, 'karttan vazgeçilen kuyruk duruyor');
        assert.equal(store.get().settings.updateArmed, false, 'kuyruk sonrası onay düşmedi');

        /* The same feed with GitHub's `sha256:<hex>` label has to transfer *and* verify over the
           real socket path, which keeps a second hash running beside the sha512 the record shows. */
        store.setSettings({ updateUrl: `http://127.0.0.1:${server.address().port}/latest-sha256.yml` });
        const shaFeed = await update.check();
        assert.equal(shaFeed.available, true, `sha256 beslemesi: ${JSON.stringify(shaFeed)}`);
        assert.equal(shaFeed.artifact.algo, 'sha256', 'besleme özeti algoritmasız okundu');
        const shaPull = await update.download();
        assert.equal(shaPull.ok, true, `sha256 akış doğrulaması: ${JSON.stringify(shaPull)}`);
        assert.equal(shaPull.verified, true, 'sha256 akışı doğrulanmadı');
        assert.equal(shaPull.size, payload.length, 'sha256 akışı yarım indi');
      } finally {
        update.cancelQueue();
        server.close();
        store.setSettings({
          updateUrl: previous.updateUrl ?? '',
          updateRepo: previous.updateRepo ?? '',
          updateDir: previous.updateDir ?? '',
          updateChannel: previous.updateChannel ?? 'stable',
          updateArmed: false,
        });
        try { fs.rmSync(path.join(update.downloadsDir(), artifact), { force: true }); } catch { /* nothing landed */ }
      }
    });

    /* ===================================================================== 1.4.0 sansür + gizlilik */

    /** Sansür belgesini test için temiz bir hâle getirir; önceki kayıt `finally`'de geri konur. */
    const freshCensor = () => store.update((data) => {
      data.censor = { enabled: true, rules: [], budgets: {}, usage: { day: censor.today(), seconds: {} }, pinHash: '', pinSalt: '' };
    });

    /* Alan çıkarımı, alt alan kapsaması, üst kuralın dar satırları düşürmesi, anahtarın listeyi
       silmeden durdurması ve kural sınırı. Ağ hiç kullanılmaz. */
    await check('censor: host keys, subdomain coverage, the master switch and the rule cap', () => {
      const before = JSON.parse(JSON.stringify(store.get().censor ?? {}));
      try {
        assert.equal(censor.hostOf('https://WWW.Example.com/a?b=1#c'), 'www.example.com', 'adres alanı tam çıkmadı');
        assert.equal(censor.hostOf('ornek.test/yol'), 'ornek.test', 'çıplak alan işlenmedi');
        assert.equal(censor.hostOf('192.168.7.9:8080/x'), '192.168.7.9', 'portlu IP alanı bozuldu');
        assert.equal(censor.hostOf('uzayli bir sey'), '', 'adres olmayan metin kabul edildi');
        assert.equal(censor.hostOf(''), '', 'boş metin alan üretmedi');

        freshCensor();
        assert.equal(censor.add('https://alt.ornek.test/x').ok, true, 'alan eklenemedi');
        assert.ok(censor.isBlocked('https://alt.ornek.test/y'), 'eklenen alan engellemiyor');
        assert.equal(censor.isBlocked('https://notalt.ornek.test/'), false, 'benzer ad engellendi');
        const covered = censor.add('derin.alt.ornek.test');
        assert.equal(covered.already, true, 'kapsanan alan yeni satır açtı');
        assert.ok(String(covered.error).includes('alt.ornek.test'), 'kapsayan alan bildirilmedi');
        const twice = censor.add('alt.ornek.test');
        assert.equal(twice.already, true, 'tekrar ekleme bildirilmedi');
        assert.equal(censor.list().items.filter((row) => row.host === 'alt.ornek.test').length, 1, 'çift satır açıldı');
        const up = censor.add('ornek.test');
        assert.equal(up.ok, true, 'üst alan eklenemedi');
        assert.ok(up.dropped >= 1, 'üst alan dar satırları düşürmedi');
        assert.equal(censor.list().items.some((row) => row.host === 'alt.ornek.test'), false, 'dar satır listede kaldı');
        assert.ok(censor.isBlocked('https://a.b.ornek.test/'), 'üst alan alt alanı kapatmıyor');

        censor.setEnabled(false);
        assert.equal(censor.isBlocked('https://ornek.test/'), false, 'kapalı anahtar hâlâ engelliyor');
        assert.equal(censor.list().total, 1, 'kapatmak listeyi sildi');
        censor.setEnabled(true);
        assert.equal(censor.isBlocked('https://ornek.test/'), true, 'açınca liste geri gelmedi');

        store.update((data) => {
          data.censor.rules = Array.from({ length: censor.MAX_RULES }, (_, i) => ({ id: `cn-dolu-${i}`, host: `dolu${i}.test`, at: Date.now() }));
        });
        const full = censor.add('sigmayan.test');
        assert.ok(full.error && !full.ok, 'taşan listeye satır eklendi');
        assert.equal(censor.list().total, censor.MAX_RULES, 'taştan sonra liste bozuldu');
      } finally {
        store.update((data) => { data.censor = before; });
      }
    });

    /* Sekme tarafı: listedeki adres görünüm almaz, adres/başlık/ikon arayüze gitmez, şeride
       tıklayınca kendiliğinden açılmaz; menüden sansürle listeye yazar, kaldırmak geri getirir. */
    await check('censor: a listed tab keeps no view and its link never reaches the renderer', () => {
      const before = JSON.parse(JSON.stringify(store.get().censor ?? {}));
      try {
        tabs.disposeAll();
        tabs.closedStack.length = 0;
        freshCensor();
        censor.add('https://perde.test/gizli');

        const hit = tabs.createTab('https://perde.test/gizli', { activate: true });
        assert.equal(hit.censored, true, 'listede açılan sekme sansürlenmedi');
        assert.equal(hit.by, 'rule', 'sansür gerekçesi kural değil');
        const row = () => tabs.snapshot().tabs.find((tab) => tab.id === hit.id);
        assert.equal(row().url, '', 'sansürlü sekmenin adresi arayüze gitti');
        assert.equal(row().title, '', 'sansürlü sekmenin başlığı arayüze gitti');
        assert.equal(row().favicon, '', 'sansürlü sekmenin ikonu arayüze gitti');
        assert.equal(row().censored, true, 'sansür işareti sekme kaydında yok');
        assert.equal(row().censoredBy, 'rule', 'sansür türü sekme kaydında yok');
        assert.equal(tabs.viewOf(hit.id), null, 'sansürlü sekme görünüm aldı');
        tabs.activate(hit.id);
        assert.equal(row().censored, true, 'sansürlü sekme etkinlikte açıldı');

        const again = tabs.createTab('https://alt.perde.test/x', { activate: false });
        assert.equal(again.censored, true, 'alt alan kuralı kapsamadı');
        tabs.close(again.id);

        const free = tabs.createTab('https://serbest.test/', { activate: true });
        assert.equal(free.censored, false, 'serbest adres baştan kapalı');
        const marked = tabs.censorTab(free.id);
        assert.equal(marked.ok, true, `menüden sansür uygulanamadı: ${marked.error}`);
        assert.equal(marked.host, 'serbest.test', 'sansürlenen alan bildirilmedi');
        assert.ok(censor.isBlocked('https://serbest.test/'), 'sekmeyi sansürlemek listeye almadı');
        const markedRow = tabs.snapshot().tabs.find((tab) => tab.id === free.id);
        assert.equal(markedRow.url, '', 'elle sansürlenen sekmenin adresi sızdı');
        assert.equal(tabs.viewOf(free.id), null, 'elle sansürlenen sekmenin görünümü kaldı');

        const released = tabs.uncensorTab(free.id);
        assert.equal(released.ok, true, `sansür kaldırılamadı: ${released.error}`);
        assert.equal(censor.isBlocked('https://serbest.test/'), false, 'kaldırma kuralı düşürmedi');
        assert.ok(tabs.viewOf(free.id), 'sansürü kalkan sekmenin görünümü gelmedi');
        assert.ok(tabs.snapshot().tabs.find((tab) => tab.id === free.id).url.includes('serbest.test'), 'kalkan sekmenin adresi hâlâ gizli');

        const blank = tabs.createTab('about:blank', { activate: true });
        assert.ok(tabs.censorTab(blank.id).error, 'boş sekme sansürlendi');
        assert.equal(tabs.uncensorTab(blank.id).already, true, 'sansürsüz sekme kaldırılmış gibi göründü');
      } finally {
        tabs.disposeAll();
        tabs.closedStack.length = 0;
        store.update((data) => { data.censor = before; });
      }
    });

    /* Günlük süre limiti: dolana dek sayar, dolunca sekmeyi kapatır, gün değişince sayacı
       devralır ve limit sıfırlanınca site yine serbest kalır. */
    await check('censor: the daily time budget locks a site out and a new day frees it', () => {
      const before = JSON.parse(JSON.stringify(store.get().censor ?? {}));
      try {
        tabs.disposeAll();
        freshCensor();
        const host = 'sure.test';
        assert.equal(censor.budgetFor(host), 0, 'olmayan limit var sayıldı');
        assert.equal(censor.remainingSeconds(host), -1, 'limitsiz site kalan süre saydı');
        assert.equal(censor.setBudget(host, 10).minutes, 10, 'limit kurulamadı');
        assert.equal(censor.remainingSeconds(host), 600, 'limit dakikası yanlış');
        assert.equal(censor.setBudget(host, 999).minutes, 0, 'seçim dışı limit kabul edildi');
        censor.setBudget(host, 10);
        censor.addUsage(host, 540);
        assert.equal(censor.overBudget(host), false, 'limit erken doldu');
        censor.addUsage(host, 60);
        assert.equal(censor.overBudget(host), true, 'limit dolmadı');
        assert.equal(censor.remainingSeconds(host), 0, 'dolan limit kalan süre gösterdi');
        assert.equal(censor.budgets()[0].seconds, 600, 'kullanım bütçe satırına yazılmadı');

        /* Limit dolan site: kural listede olmasa bile sekme 'time' gerekçesiyle kapanır. */
        const locked = tabs.createTab(`https://${host}/izle`, { activate: true });
        assert.equal(locked.censored, true, 'süresi dolan site açıldı');
        assert.equal(locked.by, 'time', 'sansür gerekçesi süre değil');
        const card = tabs.uncensorTab(locked.id);
        assert.ok(card.error, 'süresi dolan sekme kaldırımla açıldı');
        assert.equal(tabs.snapshot().tabs.find((tab) => tab.id === locked.id).censored, true, 'kaldırma sekmi açtı');
        assert.equal(censor.list().total, 0, 'süre sansürü listeye satır ekledi');

        /* Gün değişimi sayacı devralır; limit sıfırlamak siteyi serbest bırakır. */
        store.update((data) => { data.censor.usage = { day: '2020-01-01', seconds: {} }; });
        assert.equal(censor.usedSeconds(host), 0, 'eski günün sayacı hâlâ bağlıyor');
        assert.equal(censor.overBudget(host), false, 'yeni günde limit dolu');
        censor.setBudget(host, 0);
        assert.equal(censor.budgetFor(host), 0, 'limit kaldırılamadı');
        assert.equal(censor.budgets().length, 0, 'sıfırlanan satır bütçelerde kaldı');
      } finally {
        tabs.disposeAll();
        store.update((data) => { data.censor = before; });
      }
    });

    /* PIN kapısı: kısıtlama getirmek her zaman serbest, kaldırmak kanıt ister; yanlış PIN satırı
       düşürmez, doğru PIN kilitli çözünce bir daha sormaz, PIN değiştirmek eskisini ister. */
    await check('censor: the PIN gate blocks removals only and never deletes the list on a wrong guess', () => {
      const before = JSON.parse(JSON.stringify(store.get().censor ?? {}));
      try {
        freshCensor();
        assert.equal(censor.hasPin(), false, 'PIN’siz kurulum kilitli başladı');
        assert.ok(censor.setPin('12').error, 'çok kısa PIN kabul edildi');
        assert.ok(censor.setPin('123456789').error, 'çok uzun PIN kabul edildi');
        assert.equal(censor.setPin('4321').ok, true, 'PIN kurulamadı');
        assert.equal(censor.hasPin(), true, 'PIN kuruldu ama görünmüyor');
        assert.equal(censor.isLocked(), false, 'kuran kişi kilitli kaldı');
        censor.lock();
        assert.equal(censor.isLocked(), true, 'kilitlenmedi');

        const rule = censor.add('kilitli.test');
        assert.equal(rule.ok, true, 'kilitliyken sansür eklenemedi');
        const id = rule.item.id;
        const naked = censor.remove(id);
        assert.equal(naked.error, lang.t('censor.pinNeeded'), 'PIN’siz kaldırma geçti');
        assert.equal(censor.list().total, 1, 'reddedilen kaldırma satırı düşürdü');
        const wrong = censor.remove(id, { pin: '9999' });
        assert.equal(wrong.error, lang.t('censor.pinWrong'), 'hatalı PIN kabul edildi');
        assert.equal(censor.list().total, 1, 'hatalı PIN satırı düşürdü');
        assert.ok(censor.clear({ pin: '0000' }).error, 'hatalı PIN ile liste temizlendi');
        assert.ok(censor.setEnabled(false, { pin: '0000' }).error, 'hatalı PIN ile anahtar kapatıldı');
        assert.equal(store.get().censor.enabled, true, 'anahtar zorla kapandı');
        /* Limit koymak serbest, var olan limiti kaldırmak kapıdan geçer: önce sınır konur. */
        assert.equal(censor.setBudget('kilitli.test', 15).minutes, 15, 'kilitliyken limit kurulamadı');
        assert.ok(censor.setBudget('kilitli.test', 0, { pin: '0000' }).error, 'hatalı PIN ile limit silindi');
        assert.equal(censor.budgets()[0].minutes, 15, 'hatalı PIN günlük sınırı düşürdü');

        assert.equal(censor.unlock('4321').ok, true, 'doğru PIN kilidi çözmedi');
        assert.equal(censor.isLocked(), false, 'çözülen kilit hâlâ kapalı');
        assert.equal(censor.remove(id).ok, true, 'çözülmüş kilitte kaldırma engellendi');
        assert.equal(censor.list().total, 0, 'kural listeden düşmedi');

        assert.ok(censor.setPin('8765').error, 'PIN değişimi eskisini sormadı');
        assert.equal(censor.setPin('8765', { old: '4321' }).ok, true, 'PIN değiştirilemedi');
        assert.equal(censor.unlock('4321').ok, false, 'eski PIN hâlâ işe yarıyor');
        censor.unlock('8765');
        assert.equal(censor.clearPin('8765').ok, true, 'PIN kaldırılamadı');
        assert.equal(censor.hasPin(), false, 'PIN kalkmadı');
        /* Kaldırınca liste korumasız döner. */
        censor.lock();
        assert.equal(censor.isLocked(), false, 'PIN’siz liste kilitli sayılıyor');
      } finally {
        store.update((data) => { data.censor = before; });
        censor.lock();
      }
    });

    /* Gizli sekme: sayfa gerçekten yüklense bile geçmişe yazmaz, kapanan sekme yığına girmez ve
       oturum kaydına düşmez. Yerel sayfa bu süreçte açılır ki sınama boşta kalmasın. */
    await check('private tabs leave no history row, no closed-stack entry and no session record', async () => {
      const server = http.createServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><meta charset="utf-8"><title>Novus Yerel</title><p>merhaba</p>');
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const origin = `http://127.0.0.1:${server.address().port}`;
      const before = JSON.parse(JSON.stringify(store.get().censor ?? {}));
      const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      try {
        tabs.disposeAll();
        tabs.closedStack.length = 0;
        freshCensor();
        history.clear();
        const rowOf = (id) => tabs.snapshot().tabs.find((tab) => tab.id === id) ?? {};
        /* Önce normal sekme: geçmiş yazımının gerçekten çalıştığını kanıtlamadan gizliliği
           sınamak boş bir iddia olur. */
        const openUrl = `${origin}/acik`;
        const normal = tabs.createTab(openUrl, { activate: true });
        assert.ok(normal?.id, 'normal sekme açılamadı');
        let recorded = false;
        for (let i = 0; i < 60 && !recorded; i += 1) {
          recorded = history.list().items.some((row) => row.url === openUrl);
          if (!recorded) await settle(100);
        }
        assert.equal(recorded, true, 'normal sekme geçmişe yazmadı; sınama geçersiz');

        const privUrl = `${origin}/gizli`;
        const priv = tabs.createTab(privUrl, { private: true, activate: true });
        assert.ok(priv?.id, 'gizli sekme açılamadı');
        assert.equal(rowOf(priv.id).private, true, 'gizlilik işareti şeride ulaşmadı');
        let loaded = false;
        for (let i = 0; i < 60 && !loaded; i += 1) {
          const row = rowOf(priv.id);
          loaded = row.url === privUrl && row.loading === false;
          if (!loaded) await settle(100);
        }
        assert.equal(loaded, true, 'gizli sekme sayfayı bitirmedi');
        await settle(500);
        assert.equal(history.list().items.some((row) => row.url === privUrl), false, 'gizli sekme geçmişe yazdı');

        const session = tabs.sessionSnapshot().tabs;
        assert.ok(session.some((row) => row.url === openUrl), 'normal sekme oturumda yok');
        assert.equal(session.some((row) => row.url === privUrl), false, 'gizli sekme oturuma yazıldı');

        tabs.close(priv.id);
        assert.equal(tabs.closedStack.some((row) => row.url === privUrl), false, 'gizli sekme yığına girdi');
        const back = tabs.reopenClosed();
        assert.equal(back?.url === privUrl, false, 'Ctrl+Shift+T gizli sekmeyi geri getirdi');
        assert.equal(tabs.snapshot().tabs.some((tab) => tab.url === privUrl), false, 'geri açılan sekme gizli sayfayı taşıyor');
        /* Normal sekme kapatılınca yığına girer; gizli sekmenin farkı ancak yan yana görünür. */
        tabs.close(normal.id);
        assert.ok(tabs.closedStack.some((row) => row.url === openUrl), 'normal sekme yığında değil');
        const revived = tabs.reopenClosed();
        assert.equal(revived?.url, openUrl, 'normal sekme yığından geri açılmadı');
      } finally {
        tabs.disposeAll();
        tabs.closedStack.length = 0;
        history.clear();
        store.update((data) => { data.censor = before; });
        server.close();
      }
    });

    /* Notlar: adrese iliştirme, alan üzerinden rozet, tek kutudan arama, düzenleme, silme ve
       satır/metin sınırları. */
    await check('notes: attach by host, search, edit, remove and respect the caps', () => {
      const beforeNotes = JSON.parse(JSON.stringify(store.get().notes ?? []));
      const beforeCensor = JSON.parse(JSON.stringify(store.get().censor ?? {}));
      try {
        notes.clear();
        freshCensor();
        assert.equal(notes.add({ text: '   ' }).error, lang.t('note.errEmpty'), 'boş not kaydedildi');
        const first = notes.add({ text: 'yarıda kaldı', url: 'https://not.test/okuma', title: 'Okuma' });
        assert.equal(first.ok, true, 'not eklenemedi');
        assert.equal(first.item.host, 'not.test', 'alan çıkarımı nota yazılmadı');
        assert.equal(first.item.kind, 'tab', 'not türü sekme değil');
        assert.equal(notes.hasFor('https://not.test/baska-sayfa'), true, 'rozet alan üzerinden eşleşmedi');
        assert.equal(notes.hasFor('https://notlar.test/'), false, 'olmayan alan rozet verdi');
        assert.equal(notes.hasFor('about:blank'), false, 'boş adres rozet verdi');
        notes.add({ text: 'ikinci', url: 'https://alt.not.test/x', kind: 'link' });
        notes.add({ text: 'bağlantısız' });
        assert.equal(notes.list().total, 3, 'not sayısı yanlış');
        assert.equal(notes.list().items[0].text, 'bağlantısız', 'en yeni üstte değil');
        assert.equal(notes.list('okuma').items.length, 1, 'başlıktan aranmadı');
        assert.equal(notes.list('NOT.TEST').items.length, 2, 'adresten aranmadı');
        assert.equal(notes.list('yokyoq').items.length, 0, 'eşleşmeyen sorgu satır verdi');
        assert.equal(notes.list('', 'not.test').items.length, 2, 'alan süzgeci çalışmadı');
        assert.equal(notes.list('', 'alt.not.test').items.length, 1, 'alan süzgeci daralmadı');
        const edit = notes.update(first.item.id, 'düzenlendi');
        assert.equal(edit.ok, true, 'not düzenlenemedi');
        assert.equal(notes.list('düzenlendi').items.length, 1, 'düzenlenen bulunamadı');
        assert.ok(notes.update('yok-ki', 'x').error, 'olmayan not düzenlendi');
        assert.ok(notes.update(first.item.id, ' ').error, 'boş düzenleme geçti');
        assert.equal(notes.remove(first.item.id).ok, true, 'not silinemedi');
        assert.equal(notes.list().total, 2, 'silme sayıya işlenmedi');
        assert.equal(notes.remove(first.item.id).ok, false, 'olmayan not silinmiş gibi döndü');

        store.update((data) => {
          data.notes = Array.from({ length: notes.MAX_NOTES }, (_, i) => ({
            id: `n-dolu-${i}`, text: `satır ${i}`, url: '', host: '', title: '', kind: 'tab', at: Date.now(),
          }));
        });
        const over = notes.add({ text: 'taşan' });
        assert.equal(over.items.length, notes.MAX_NOTES, 'not sınırı aşıldı');
        assert.equal(over.items[0].text, 'taşan', 'yeni not başa gelmedi');
        assert.equal(notes.add({ text: 'x'.repeat(notes.MAX_TEXT + 50) }).item.text.length, notes.MAX_TEXT, 'uzun metin kırpılmadı');
        assert.deepEqual(notes.clear(), { ok: true, items: [], total: 0 }, 'temizlemenin biçimi yanlış');
      } finally {
        store.update((data) => { data.notes = beforeNotes; data.censor = beforeCensor; });
      }
    });

    /* Paket: üç bölüm tek JSON'a yazılır, silinip geri alınır, ikinci aktarım çoğaltmaz ve
       bozuk dosyalar reddedilir. PIN asla dosyaya girmez. */
    await check('datapack: workspaces, censor rules and notes round trip through one JSON file', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novus-pack-'));
      const file = path.join(dir, 'paket.json');
      const before = {
        censor: JSON.parse(JSON.stringify(store.get().censor ?? {})),
        notes: JSON.parse(JSON.stringify(store.get().notes ?? [])),
        workspaces: JSON.parse(JSON.stringify(store.get().workspaces ?? [])),
      };
      try {
        store.update((data) => {
          data.censor = {
            enabled: true,
            rules: [{ id: 'cn-1', host: 'paket.test', at: Date.now() }],
            budgets: { 'paket.test': 15 },
            usage: { day: censor.today(), seconds: {} },
            pinHash: 'sakla', pinSalt: 'sakla-tuz',
          };
          data.workspaces = [{ id: 'ws-1', name: 'Deneme', tabs: [{ url: 'https://paket.test/a', title: 'A', pinned: true }], at: Date.now() }];
          data.notes = [{ id: 'n-1', text: 'not bir', url: 'https://paket.test/a', host: 'paket.test', title: 'A', kind: 'tab', at: Date.now() }];
        });
        const out = datapack.exportPack(file);
        assert.equal(out.ok, true, `paket yazılamadı: ${out.error}`);
        assert.deepEqual(out.counts, { workspaces: 1, rules: 1, notes: 1 }, 'dışa aktarım sayıları yanlış');
        assert.ok(fs.existsSync(file) && out.bytes > 20, 'dosya diske yazılmadı');
        const raw = fs.readFileSync(file, 'utf8');
        const doc = JSON.parse(raw);
        assert.equal(doc.format, datapack.FORMAT, 'biçim etiketi yok');
        assert.ok(doc.exportedAt > 0, 'aktarım zamanı yok');
        assert.equal(/pinHash|pinSalt|sakla/.test(raw), false, 'paket PIN taşıyor');
        assert.ok(datapack.validate(doc).ok, 'kendi paketi doğrulanmadı');

        freshCensor();
        store.update((data) => { data.notes = []; data.workspaces = []; });
        const inRes = datapack.importPack(file);
        assert.equal(inRes.ok, true, `paket alınamadı: ${inRes.error}`);
        assert.equal(inRes.counts.workspaces, 1, 'çalışma alanı geri gelmedi');
        assert.equal(censor.list().total, 1, 'sansür kuralı geri gelmedi');
        assert.equal(censor.budgets()[0].minutes, 15, 'sınır limiti geri gelmedi');
        assert.equal(notes.list().total, 1, 'not geri gelmedi');
        assert.equal(store.get().workspaces[0].tabs[0].pinned, true, 'çalışma alanı çivisi kayboldu');
        assert.equal(store.get().censor.pinHash, '', 'içe aktarım PIN getirdi');

        const dup = datapack.importPack(file);
        assert.equal(dup.counts.rules, 0, 'aynı kural iki kez eklendi');
        assert.equal(dup.counts.notes, 0, 'aynı not iki kez eklendi');
        assert.equal(censor.list().total, 1, 'ikinci aktarım listeyi şişirdi');
        assert.equal(notes.list().total, 1, 'ikinci aktarım notları şişirdi');

        fs.writeFileSync(file, 'bu json degil', 'utf8');
        assert.ok(datapack.importPack(file).error, 'bozuk JSON kabul edildi');
        fs.writeFileSync(file, JSON.stringify({ format: 'baska-bir-sey', data: {} }), 'utf8');
        assert.ok(datapack.importPack(file).error, 'yanlış biçim kabul edildi');
        fs.writeFileSync(file, JSON.stringify({ format: datapack.FORMAT, data: { notes: 'metin' } }), 'utf8');
        assert.ok(datapack.importPack(file).error, 'liste olmayan bölüm kabul edildi');
        assert.ok(datapack.importPack(path.join(dir, 'yok.json')).error, 'olmayan dosya okundu');
        assert.ok(datapack.exportPack('goreli-yol.json').error, 'göreli yola yazıldı');
      } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* nothing landed */ }
        store.update((data) => {
          data.censor = before.censor;
          data.notes = before.notes;
          data.workspaces = before.workspaces;
        });
      }
    });

    /* 1.4.0 sansür arayüzü: kurala takılan sekmenin şerit satırı, adres satırı ve sayfa alanı
       adresi hiç göstermez — yerinde "bu sekme sansürlenmiştir" uyarısı durur. Kartın kaldırma
       düğmesi sekmeyi ana sürece geri verir; adres ancak o anda ekrana döner. */
    await check('browser: a censored tab shows the warning instead of its link and the card releases it', async () => {
      const dict = require(`../shared/locales/${lang.currentLang()}.json`);
      const before = JSON.parse(JSON.stringify(store.get().censor ?? {}));
      tabs.disposeAll();
      tabs.closedStack.length = 0;
      freshCensor();
      try {
        assert.equal(censor.add('perde.test').ok, true, 'sansür kuralı kurulamadı');
        const hidden = tabs.createTab('https://perde.test/gizli-sayfa', { activate: true });
        assert.ok(hidden?.id, 'sansürlü sekme açılamadı');
        assert.equal(hidden.censored, true, 'listelenmiş adres sekmeyi sansürlemedi');
        const seen = await probe(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const wait = async (fn, ms = 9000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await sleep(90); }
            return false;
          };
          const go = async (hash, view) => {
            location.hash = hash;
            return wait(() => {
              const views = document.querySelectorAll('[data-view]');
              return views.length === 1 && views[0].getAttribute('data-view') === view;
            }, 8000);
          };
          const row = () => {
            const els = [...document.querySelectorAll('[data-view="browser"] [data-tab-layout] [data-tab-id="' + ${hidden.id} + '"]')];
            return els.length ? els[els.length - 1] : null;
          };
          if (!await go('#/browser', 'browser')) return { ok: false, reason: 'tarayıcı sayfası açılmadı' };
          if (!await wait(() => Boolean(row()))) return { ok: false, reason: 'sekme satırı şeritte yok' };
          const chip = row().querySelector('[data-tab-censored-mark="1"]');
          const stripText = String(row().innerText ?? '');
          const barText = String(document.querySelector('[data-censor-bar]')?.innerText ?? '');
          const urlEl = document.querySelector('[data-tab-url]');
          const urlValue = String(urlEl?.value ?? 'yok');
          const urlFlag = urlEl?.getAttribute('data-url-censored') ?? '';
          if (!await wait(() => Boolean(document.querySelector('[data-censor-card]')))) return { ok: false, reason: 'uyarı kartı çizilmedi' };
          const card = document.querySelector('[data-censor-card]');
          const cardText = String(card.innerText ?? '');
          const cardBy = card.getAttribute('data-censor-by') ?? '';
          const release = Boolean(card.querySelector('[data-censor-release]'));
          card.querySelector('[data-censor-release]')?.click();
          const gone = await wait(() => !document.querySelector('[data-censor-card]'), 6000);
          await sleep(500);
          return {
            ok: true,
            chip: Boolean(chip),
            chipText: String(chip?.innerText ?? '').trim(),
            stripText,
            barText,
            urlValue,
            urlFlag,
            cardText,
            cardBy,
            release,
            gone,
            rowAttr: row()?.getAttribute('data-tab-censored') ?? '',
            chipAfter: Boolean(row()?.querySelector('[data-tab-censored-mark="1"]')),
            urlAfter: String(document.querySelector('[data-tab-url]')?.value ?? ''),
          };
        })()`);
        assert.ok(seen?.ok, `sansür arayüzü doğrulanamadı: ${JSON.stringify(seen)}`);
        assert.equal(seen.chip, true, 'şerit satırında sansür işareti yok');
        assert.ok(!seen.chipText || seen.chipText === dict['tab.censored'] || seen.chipText === dict['tab.censoredTime'], `şerit işareti başka metin taşıyor: ${seen.chipText}`);
        const notice = dict['tab.censoredTitle'];
        assert.ok(seen.stripText.includes(notice) || seen.chipText.length > 0, 'şerit uyarıyı değil bağlantıyı gösteriyor');
        /* Gizlilik iddiasının kalbi: adres hiçbir yüzeye çıkmaz. */
        for (const [label, text] of [['şerit satırı', seen.stripText], ['adres satırı', seen.urlValue], ['üst çubuk rozeti', seen.barText], ['uyarı kartı', seen.cardText]]) {
          assert.ok(!text.includes('perde.test'), `${label} adresi sızdırdı: ${text}`);
          assert.ok(!text.includes('gizli-sayfa'), `${label} sayfa yolunu sızdırdı: ${text}`);
        }
        assert.equal(seen.urlValue, '', 'adres satırı sansürlü sekmede dolu');
        assert.equal(seen.urlFlag, '1', 'adres satırı sansür işareti taşımıyor');
        assert.ok(seen.cardText.includes(notice) || seen.cardText.includes(dict['censor.cardTitle']), 'kart uyarı başlığını çizmedi');
        assert.equal(seen.cardBy, 'rule', 'kart kural gerekçesini taşımıyor');
        assert.equal(seen.release, true, 'kartta sansürü kaldır düğmesi yok');
        assert.equal(seen.gone, true, 'kart kaldırıldıktan sonra ekranda kaldı');
        assert.equal(seen.rowAttr, '', 'serbest kalan sekme şeritte hâlâ sansürlü görünüyor');
        assert.equal(seen.chipAfter, false, 'şerit işareti kalkmadı');
        assert.ok(seen.urlAfter.includes('perde.test'), 'kaldırılan sekmenin adresi satıra gelmedi');
        assert.equal(censor.list().total, 0, 'kart sekmeyi listeden düşürmedi');
        assert.ok(tabs.viewOf(hidden.id), 'serbest kalan sekmenin görünümü kurulmadı');
        assert.equal(tabs.snapshot().tabs.find((tab) => tab.id === hidden.id)?.url, 'https://perde.test/gizli-sayfa', 'sekme adresi geri gelmedi');
      } finally {
        tabs.disposeAll();
        tabs.closedStack.length = 0;
        store.update((data) => { data.censor = before; });
        await probe(`(async () => {
          location.hash = '#/hub';
          await new Promise((r) => setTimeout(r, 300));
          return true;
        })()`);
      }
    });

    /* 1.4.0 sekme menüsü: canlı bir sekme "Bu sekmeyi sansürle" ile listeye girer, menü
       sonraki açılışta "Sansürü kaldır" satırını taşır; sansürlü sekmede not ve gizli kopya
       satırları yoktur çünkü adres artık arayüzde değildir. */
    await check('browser: the tab menu censors a live tab and offers the way back', async () => {
      const before = JSON.parse(JSON.stringify(store.get().censor ?? {}));
      tabs.disposeAll();
      tabs.closedStack.length = 0;
      freshCensor();
      try {
        const live = tabs.createTab('https://serbest.test/acik-sayfa', { activate: true });
        assert.ok(live?.id, 'sekme açılamadı');
        const driven = await probe(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const wait = async (fn, ms = 9000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await sleep(90); }
            return false;
          };
          const go = async (hash, view) => {
            location.hash = hash;
            return wait(() => {
              const views = document.querySelectorAll('[data-view]');
              return views.length === 1 && views[0].getAttribute('data-view') === view;
            }, 8000);
          };
          const row = () => {
            const els = [...document.querySelectorAll('[data-view="browser"] [data-tab-layout] [data-tab-id="' + ${live.id} + '"]')];
            return els.length ? els[els.length - 1] : null;
          };
          const menuActions = async () => {
            if (!row()) return null;
            row().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 260, clientY: 96 }));
            if (!await wait(() => Boolean(document.querySelector('[data-tab-menu]')), 4000)) return null;
            const actions = [...document.querySelectorAll('[data-tab-menu] [data-menu-action]')].map((el) => el.getAttribute('data-menu-action'));
            return actions;
          };
          if (!await go('#/browser', 'browser')) return { ok: false, reason: 'tarayıcı sayfası açılmadı' };
          if (!await wait(() => Boolean(row()))) return { ok: false, reason: 'sekme satırı şeritte yok' };
          const first = await menuActions();
          if (!first) return { ok: false, reason: 'sekme menüsü açılmadı' };
          const censorBtn = document.querySelector('[data-tab-menu] [data-menu-action="censor"]');
          if (!censorBtn) return { ok: false, reason: 'menüde sansürle satırı yok', first };
          censorBtn.click();
          if (!await wait(() => row()?.getAttribute('data-tab-censored') === '1')) return { ok: false, reason: 'menü sekmeyi sansürlemedi', first };
          await sleep(350);
          const stripText = String(row()?.innerText ?? '');
          const cardText = String(document.querySelector('[data-censor-card]')?.innerText ?? '');
          const second = await menuActions();
          const releaseBtn = document.querySelector('[data-tab-menu] [data-menu-action="uncensor"]');
          if (!releaseBtn) return { ok: false, reason: 'menüde sansürü kaldır satırı yok', first, second };
          releaseBtn.click();
          const freed = await wait(() => (row()?.getAttribute('data-tab-censored') ?? '') !== '1', 6000);
          await sleep(350);
          return { ok: true, first, second, stripText, cardText, freed, cardGone: !document.querySelector('[data-censor-card]') };
        })()`);
        assert.ok(driven?.ok, `sekme menüsü sansür akışı doğrulanamadı: ${JSON.stringify(driven)}`);
        assert.ok(driven.first.includes('censor'), `menüde sansürle satırı yok: ${JSON.stringify(driven.first)}`);
        assert.ok(driven.first.includes('note') && driven.first.includes('private'), `menü not/gizli satırlarını kaybetti: ${JSON.stringify(driven.first)}`);
        assert.ok(!driven.second.includes('censor') && !driven.second.includes('note') && !driven.second.includes('private'), `sansürlü sekme menüsü yanlış satırları taşıyor: ${JSON.stringify(driven.second)}`);
        assert.ok(driven.second.includes('uncensor'), `sansürlü sekme menüsünde kaldırma satırı yok: ${JSON.stringify(driven.second)}`);
        assert.ok(!driven.stripText.includes('serbest.test'), `şerit sansürlü adresi gösterdi: ${driven.stripText}`);
        assert.ok(!driven.cardText.includes('serbest.test'), `kart sansürlü adresi gösterdi: ${driven.cardText}`);
        assert.equal(driven.freed, true, 'menü sekmeyi sansürden çıkarmadı');
        assert.equal(driven.cardGone, true, 'kart kaldırma sonrası ekranda kaldı');
        assert.equal(censor.list().total, 0, 'menü kaldırması listeyi temizlemedi');
        assert.ok(tabs.viewOf(live.id), 'serbest kalan sekmenin görünümü yok');
      } finally {
        tabs.disposeAll();
        tabs.closedStack.length = 0;
        store.update((data) => { data.censor = before; });
        await probe(`(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          location.hash = '#/hub';
          await new Promise((r) => setTimeout(r, 300));
          return true;
        })()`);
      }
    });

    /* 1.4.0 gizli sekme ve notlar: düğme geçmişe yazmayan sekme açar, not paneli etkin adrese
       satır iliştirir ve şerit rozeti bunu gösterir; arama, düzenleme ve silme aynı panelde kalır. */
    await check('browser: the private button opens an untracked tab and the notes panel writes to the strip', async () => {
      const before = { notes: JSON.parse(JSON.stringify(store.get().notes ?? [])), censor: JSON.parse(JSON.stringify(store.get().censor ?? {})) };
      tabs.disposeAll();
      tabs.closedStack.length = 0;
      freshCensor();
      notes.clear();
      try {
        const page = tabs.createTab('https://notlar.test/bulusma', { activate: true });
        assert.ok(page?.id, 'not sekmesi açılamadı');
        const flow = await probe(`(async () => {
          const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
          const wait = async (fn, ms = 9000) => {
            const end = Date.now() + ms;
            while (Date.now() < end) { if (await fn()) return true; await sleep(90); }
            return false;
          };
          const go = async (hash, view) => {
            location.hash = hash;
            return wait(() => {
              const views = document.querySelectorAll('[data-view]');
              return views.length === 1 && views[0].getAttribute('data-view') === view;
            }, 8000);
          };
          const row = (id) => {
            const els = [...document.querySelectorAll('[data-view="browser"] [data-tab-layout] [data-tab-id="' + id + '"]')];
            return els.length ? els[els.length - 1] : null;
          };
          const setValue = (el, value) => {
            Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, String(value));
            el.dispatchEvent(new Event('input', { bubbles: true }));
          };
          if (!await go('#/browser', 'browser')) return { ok: false, reason: 'tarayıcı sayfası açılmadı' };
          if (!await wait(() => Boolean(row(${page.id})))) return { ok: false, reason: 'sekme satırı şeritte yok' };
          document.querySelector('[data-notes-toggle]')?.click();
          if (!await wait(() => Boolean(document.querySelector('[data-notes-panel]')))) return { ok: false, reason: 'not paneli açılmadı' };
          const markBefore = row(${page.id})?.getAttribute('data-tab-note') ?? '';
          setValue(document.querySelector('[data-note-input]'), 'buluşma noktası: alt giriş');
          await wait(() => !document.querySelector('[data-note-save]')?.disabled, 3000);
          document.querySelector('[data-note-save]')?.click();
          if (!await wait(() => Boolean(document.querySelector('[data-note-row]')))) return { ok: false, reason: 'not satırı çizilmedi' };
          await sleep(500);
          const noted = row(${page.id})?.getAttribute('data-tab-note') ?? '';
          const noteMark = Boolean(row(${page.id})?.querySelector('[data-tab-note-mark="1"]'));
          const countText = String(document.querySelector('[data-notes-count]')?.innerText ?? '');
          const targetText = String(document.querySelector('[data-note-target]')?.innerText ?? '');
          document.querySelector('[data-note-edit]')?.click();
          await sleep(250);
          const editValue = String(document.querySelector('[data-note-input]')?.value ?? '');
          const cancelShown = Boolean(document.querySelector('[data-note-cancel]'));
          document.querySelector('[data-note-cancel]')?.click();
          await sleep(200);
          setValue(document.querySelector('[data-notes-search]'), 'eslenmeyen-yazi');
          const filtered = await wait(() => Boolean(document.querySelector('[data-notes-empty]')), 4000);
          setValue(document.querySelector('[data-notes-search]'), 'buluşma');
          const back = await wait(() => Boolean(document.querySelector('[data-note-row]')), 4000);
          document.querySelector('[data-note-remove]')?.click();
          const emptied = await wait(() => !document.querySelector('[data-note-row]'), 4000);
          await sleep(400);
          const noteAfter = row(${page.id})?.getAttribute('data-tab-note') ?? '';
          const privBefore = document.querySelectorAll('[data-tab-private="1"]').length;
          document.querySelector('[data-private-toggle]')?.click();
          const privRow = await wait(() => document.querySelectorAll('[data-tab-private="1"]').length > privBefore, 6000);
          await sleep(300);
          const privChip = Boolean(document.querySelector('[data-tab-private-mark="1"]'));
          const panelCount = document.querySelectorAll('[data-notes-panel]').length;
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          const closed = await wait(() => !document.querySelector('[data-notes-panel]'), 4000);
          return { ok: true, markBefore, noted, noteMark, countText, targetText, editValue, cancelShown, filtered, back, emptied, noteAfter, privRow, privChip, panelCount, closed };
        })()`);
        assert.ok(flow?.ok, `gizli sekme ve not paneli doğrulanamadı: ${JSON.stringify(flow)}`);
        assert.equal(flow.markBefore, '', 'sekme baştan notlu görünüyor');
        assert.equal(flow.noted, '1', 'not şerit rozetine ulaşmadı');
        assert.equal(flow.noteMark, true, 'şeritte not işareti çizilmedi');
        assert.ok(flow.countText.includes('1'), `not sayacı satırı görmedi: ${flow.countText}`);
        assert.ok(flow.targetText.length > 0, 'panel yazılacağı adresi söylemiyor');
        assert.equal(flow.cancelShown, true, 'düzenleme satırında vazgeç düğmesi yok');
        assert.ok(flow.editValue.includes('buluşma'), `düzenleme metni girdiye gelmedi: ${flow.editValue}`);
        assert.equal(flow.filtered, true, 'eşleşmeyen sorgu boş durumu çizmedi');
        assert.equal(flow.back, true, 'süzgeç kalkınca satır geri gelmedi');
        assert.equal(flow.emptied, true, 'silme satırı kaldırmadı');
        assert.equal(flow.noteAfter, '', 'son not sonrası rozet kalkmadı');
        assert.equal(flow.privRow, true, 'gizli sekme düğmesi şeride sekme eklemedi');
        assert.equal(flow.privChip, true, 'gizli sekme işareti çizilmedi');
        assert.equal(flow.panelCount, 1, 'not paneli iki kez çizildi');
        assert.equal(flow.closed, true, 'Escape not panelini kapatmadı');
        assert.equal(notes.list().total, 0, 'paneldeki silme main kaydını düşürmedi');
        assert.ok(tabs.snapshot().tabs.some((tab) => tab.private), 'gizli sekme ana süreçte işaretlenmedi');
        assert.equal(history.list().items.some((row) => row.url === 'about:blank'), false, 'gizli sekme geçmişe yazdı');
      } finally {
        tabs.disposeAll();
        tabs.closedStack.length = 0;
        store.update((data) => {
          data.notes = before.notes;
          data.censor = before.censor;
        });
        await probe(`(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
          location.hash = '#/hub';
          await new Promise((r) => setTimeout(r, 300));
          return true;
        })()`);
      }
    });
  }

  /* A single uncaught exception unmounts React and leaves a blank window, which no
     element-by-element probe would notice. */
  await check('no uncaught renderer errors', () => {
    assert.deepEqual(rendererErrors, []);
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`=== ${results.length - failed.length}/${results.length} passed ===\n`);
  return { passed: results.length - failed.length, failed };
}

module.exports = { runSelfTest };
