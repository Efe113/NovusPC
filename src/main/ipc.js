'use strict';

/** All renderer ↔ main traffic. Handlers stay thin; logic lives in the modules. */

const { ipcMain, app, shell, dialog } = require('electron');
const os = require('node:os');
const fs = require('node:fs');
const store = require('./store');
const links = require('./links');
const opener = require('./opener');
const boost = require('./boost');
const cleaner = require('./cleaner');
const startup = require('./startup');
const procs = require('./procs');
const apps = require('./apps');
const installed = require('./installed');
const ports = require('./ports');
const defender = require('./defender');
const disk = require('./disk');
const gpu = require('./gpu');
const profiles = require('./profiles');
const schedule = require('./schedule');
const netdiag = require('./netdiag');
const health = require('./health');
const backup = require('./backup');
const adblock = require('./adblock');
const audio = require('./audio');
const downloads = require('./downloads');
const history = require('./history');
const workspaces = require('./workspaces');
const censor = require('./censor');
const adult = require('./adult');
const notes = require('./notes');
const datapack = require('./datapack');
const repair = require('./repair');
const security = require('./security');
const report = require('./report');
const design = require('./design');
const tray = require('./tray');
const update = require('./update');
const lang = require('./lang');
const fsGeo = require('./window-fullscreen');
const { detectBrowsers } = require('./browsers');
const { ALL_ENGINES, CATEGORIES, buildUrl, buildSearchSteps, validateEngine } = require('./engines');
const stream = require('./novus-stream');

/** Set by `registerIpc`: `--selftest` / `--shot=` must never raise the first-run dialog. */
let harnessMode = false;
/**
 * Marker the Windows login item passes back to us (1.1.0, `rd.autostart`). Its only job is to say
 * "this boot came from the sign-in folder, not from a double-click", which is the difference between
 * showing a window and quietly joining the notification area.
 */
const TRAY_LAUNCH_ARG = '--tray-launch';
/** `--ui=langgate` asks for that dialog back, so the shot can show it on an already-answered box. */
let langGateMode = false;

function snapshot() {
  const data = store.get();
  return {
    settings: data.settings,
    links: data.links,
    /* +18 kapalıyken bu satırlar yığınan hiç yerinde yoktur (src/main/adult.js). Arayüzün
       süzmek zorunda kaldığı bir "gizli" liste değil — gelen liste zaten görünen liste. */
    engines: adult.visible(data.engines, data.settings),
    adult: adult.status(data.settings, data.engines),
    history: data.history ?? [],
    searchLog: data.searchLog ?? [],
    categories: CATEGORIES,
    appVersion: app.getVersion(),
    dataFile: store.file,
    /* The first-run language question must not interrupt the screenshot / self-test harness,
       which is photographed and probed headlessly; the renderer reads this instead of
       re-parsing argv. `systemLocale` is what the question offers as its suggested answer. */
    harness: Boolean(harnessMode),
    langGate: Boolean(langGateMode),
    /* 1.0.0: the Ayarlar card reports what the last run left behind, so a summary is enough —
       the addresses themselves stay in main until the strip is rebuilt. */
    session: {
      tabs: (data.session?.tabs ?? []).length,
      active: Number(data.session?.active) || 0,
      at: Number(data.session?.at) || 0,
      window: data.session?.window ?? null,
    },
    systemLocale: Intl.getCanonicalLocales(app.getLocale?.() ?? 'tr')[0] ?? app.getLocale?.() ?? 'tr',
    langs: lang.LANGS,
    /* Reklam engelleyici (1.1.0): the counter is part of the first paint, so it rides along with the
       snapshot instead of costing the settings card a second round trip. */
    adBlock: adblock.status(),
    /* Ses yükseltici (1.1.0): same reason — the card paints its levels from the first snapshot. */
    audio: audio.status(),
  };
}

/**
 * The Windows login entry, re-armed whenever either half changes (1.1.0, roadmap `rd.autostart`).
 *
 * `openAtLogin` alone would pop a full window onto the desktop the moment the user signs in, which is
 * not what "Novus should be waiting for me" means. `--tray-launch` is the marker the login item hands
 * back to us; `src/main/index.js` shows the window only when it is absent, and parks a quiet one in
 * the notification area when it is. Harness runs never call this — `--selftest` rewrites userData and
 * must not leave a certificate-less, half-configured startup entry behind.
 *
 * @param {boolean} [enabled] omit to re-apply the current switch with the new arguments
 */
function syncLoginItem(enabled) {
  if (harnessMode) return Boolean(app.getLoginItemSettings().openAtLogin);
  const settings = store.get().settings ?? {};
  const on = enabled === undefined ? Boolean(app.getLoginItemSettings().openAtLogin) : Boolean(enabled);
  app.setLoginItemSettings({
    openAtLogin: on,
    path: process.execPath,
    args: settings.launchInTray ? [TRAY_LAUNCH_ARG] : [],
  });
  return on;
}

function registerIpc({ getTabs, getWindow, refreshAppMenu, setWindowFullScreen, harness, langGate } = {}) {
  harnessMode = Boolean(harness);
  langGateMode = Boolean(langGate);
  // ---------------------------------------------------------------- data
  ipcMain.handle('data:get', () => snapshot());
  ipcMain.handle('settings:set', (_event, patch) => {
    /* +18 kapısı (1.4.5): `settings:set` her alanı olduğu gibi yazar, tek istisnası bu yüzden burada,
       yazımdan önce. Bayrağı buradan geçirmek, onay kutusu olmadan `engines:adult` atlamak demek olurdu;
       düşürülen değer sessizdir çünkü meşru yol `engines:adult` ve o zaten kendi durumunu döndürüyor. */
    if (patch && typeof patch === 'object' && adult.ADULT_SETTING in patch) {
      const { [adult.ADULT_SETTING]: _smuggled, ...rest } = patch;
      patch = rest;
    }
    const next = store.setSettings(patch);
    /* The tray mirrors two of these switches, so it is re-armed on every write rather
       than guessed at per-key — an out-of-date checkbox is worse than a rebuild. */
    if (patch && typeof patch === 'object' && ('closeToTray' in patch)) tray.refreshTrayMenu();
    /* Language (0.9.0): the native menu and the tray are built once from the dictionary and
       have no live binding, so both are rebuilt here. The renderer redraws on its own. */
    if (patch && typeof patch === 'object' && 'lang' in patch) {
      tray.refreshTrayMenu();
      refreshAppMenu?.();
    }
    /* Session (1.0.0): switching the preference off also drops what was saved. Leaving the strip
       behind would mean the next boot still reopens tabs the user just said they do not want. */
    if (patch && typeof patch === 'object' && patch.restoreSession === false) getTabs?.()?.clearSession();
    /* `rd.autostart`: the login argument carries the tray choice, so turning it off has to rewrite
       the entry — otherwise a boot would still come up invisible long after the switch was flipped. */
    if (patch && typeof patch === 'object' && 'launchInTray' in patch && !harnessMode) syncLoginItem();
    return next;
  });

  // ------------------------------------------------------------- browsers
  ipcMain.handle('browsers:list', () => detectBrowsers());
  ipcMain.handle('browsers:rescan', () => detectBrowsers({ force: true }));

  // ---------------------------------------------------------------- links
  ipcMain.handle('links:add', (_event, payload) => links.add(payload));
  ipcMain.handle('links:update', (_event, { id, patch }) => links.update(id, patch));
  ipcMain.handle('links:remove', (_event, { id }) => links.remove(id));
  ipcMain.handle('links:favorite', (_event, { id }) => links.toggleFavorite(id));
  ipcMain.handle('links:reorder', (_event, { ids }) => links.reorder(ids));
  ipcMain.handle('links:groups', () => links.groups());

  /** The core promise of the hub: click a card → it lands in the right browser. */
  ipcMain.handle('links:open', async (_event, payload) => {
    const { id, browserId, target } = payload;
    const link = store.get().links.find((l) => l.id === id);
    if (!link) return { ok: false, error: 'Kayıt bulunamadı' };

    const url = link.url;
    const chosen = browserId || link.browserId || null;
    const mode = payload.mode || link.mode || store.get().settings.openMode;

    if (target === 'embedded') {
      const tabs = getTabs();
      const created = tabs?.createTab(url, { activate: true });
      if (created?.error) return { ok: false, error: created.error };
      links.touch(id, 'embedded');
      return { ok: true, embedded: true };
    }

    const result = await opener.openUrls({ urls: [url], browserId: chosen, mode });
    if (result.ok) links.touch(id, result.browser);
    return result;
  });

  /** Right-click style "bu bağlantıyı şu tarayıcıda aç" without changing the default. */
  ipcMain.handle('links:openIn', (_event, { id, browserId }) =>
    opener.openUrls({ urls: [store.get().links.find((l) => l.id === id)?.url].filter(Boolean), browserId }));

  // --------------------------------------------------------------- search
  ipcMain.handle('search:run', (_event, payload) => {
    const { query, engineIds, browserIds, mode, target, freshness = 'any', deep = false } = payload;
    store.update((data) => {
      data.settings.lastQuery = query;
      // Deep-search archive: the last 30 runs, re-openable from the search lab.
      data.searchLog = [{ at: Date.now(), query, engineIds: engineIds ?? [], freshness, deep: Boolean(deep) }, ...(data.searchLog ?? [])].slice(0, 30);
    });

    if (target === 'embedded') {
      const tabs = getTabs();
      if (!tabs) return { ok: false, error: 'Sekme sistemi hazır değil' };
      const data = store.get();
      const plan = buildSearchSteps({ query, engines: adult.visible(data.engines, data.settings), engineIds, freshness, deep });
      if (!plan.steps.length) return { ok: false, error: 'Seçili arama motoru yok' };
      /* 1.1.0: each step opens on the address built for it, and only the last one takes the
         foreground. Activating every tab in turn used to attach and detach the view once per step,
         which is what made a multi-engine open land on an arbitrary page. */
      for (const [index, step] of plan.steps.entries()) {
        const created = tabs.createTab(step.url, { activate: index === plan.steps.length - 1, title: `${step.name} · ${query}` });
        if (created?.error) return { ok: false, error: created.error };
      }
      const unique = [...new Map(plan.steps.map((step) => [step.id, { id: step.id, name: step.name, color: step.color }])).values()];
      return {
        ok: true,
        embedded: true,
        count: plan.steps.length,
        steps: plan.steps.map((step) => ({ id: step.id, name: step.name, url: step.url, role: step.role, why: step.why })),
        engines: unique,
      };
    }

    return opener.runQuery(query, { engineIds, browserIds, mode, freshness, deep });
  });

  ipcMain.handle('search:preview', (_event, { query, engineIds, freshness = 'any', deep = false }) => {
    const data = store.get();
    const plan = buildSearchSteps({ query, engines: adult.visible(data.engines, data.settings), engineIds, freshness, deep });
    return {
      rows: plan.steps.map((step) => ({
        id: step.id,
        name: step.name,
        color: step.color,
        url: step.url,
        role: step.role,
        why: step.why,
        query: step.query,
      })),
      parsed: plan.parsed,
      freshness: plan.freshness,
      deep: plan.deep,
    };
  });

  /* Varsayılana dönüş +18 satırlarını silmez: onlar da yerleşik katalog. Kapalıysa zaten
     görünmezler; açıkken kullanıcının kendi yaptığı düzenlemeler ilk hâline döner. */
  ipcMain.handle('engines:reset', () => {
    const data = store.update((doc) => {
      doc.engines = ALL_ENGINES.map((engine) => ({ ...engine }));
    });
    return { engines: adult.visible(data.engines, data.settings) };
  });

  ipcMain.handle('engines:upsert', (_event, engine) => {
    // Partial updates (e.g. { id, enabled }) are merged with the stored engine inside
    // validateEngine; a create without a template fails there with a readable error.
    if (!engine?.id) return { error: 'id zorunlu' };
    const data = store.get();
    const blocked = adult.guard(data.engines.find((e) => e.id === engine.id), data.settings);
    if (blocked) return { error: blocked };
    const check = validateEngine(engine, data.engines, { create: engine.create === true });
    if (check.error) return check;
    const saved = check.engine;
    const updated = store.update((doc) => {
      const index = doc.engines.findIndex((e) => e.id === saved.id);
      if (index === -1) doc.engines.push(saved);
      else doc.engines[index] = { ...doc.engines[index], ...saved };
    });
    return {
      engines: adult.visible(updated.engines, updated.settings),
      engine: adult.visible([updated.engines.find((e) => e.id === saved.id)], updated.settings)[0] ?? null,
    };
  });

  ipcMain.handle('engines:remove', (_event, { id }) => {
    const data = store.get();
    const blocked = adult.guard(data.engines.find((e) => e.id === id), data.settings);
    if (blocked) return { error: blocked };
    const updated = store.update((doc) => {
      doc.engines = doc.engines.filter((e) => e.id !== id);
    });
    return { engines: adult.visible(updated.engines, updated.settings) };
  });

  /*
   * +18 kapısı (1.4.5). Tek geçerli yol bu işleyici: `on: true` ancak `confirm: true` ile geçer,
   * `on: false` her zaman serbesttir. Dönen `engines` görünen listenin kendisidir, böylece
   * düğmeye basan arayüz ikinci bir tur beklemeden 19 çipi çizer.
   */
  ipcMain.handle('engines:adult', (_event, payload) => adult.setGate(payload ?? {}));

  // ----------------------------------------------------------------- tabs
  /* 1.1.0 (bug fix): the caller's options are forwarded, so a tab opened with an assigned address
     keeps that address instead of being created with defaults. `title` and `activate` were dropped
     here entirely — a bulk open therefore could not say "this tab is a background one". */
  ipcMain.handle('tabs:create', (_event, payload = {}) => getTabs()?.createTab(payload?.url ?? 'about:blank', payload?.options ?? {}) ?? null);
  ipcMain.handle('tabs:activate', (_event, { id }) => getTabs()?.activate(id));
  ipcMain.handle('tabs:reorder', (_event, { ids }) => getTabs()?.reorder(ids));
  ipcMain.handle('tabs:close', (_event, { id }) => getTabs()?.close(id));
  /* Sabit sekme + sekme başına sessize alma (1.2.0). */
  ipcMain.handle('tabs:setPinned', (_event, { id, pinned }) => getTabs()?.setPinned(id, pinned) ?? { ok: false });
  ipcMain.handle('tabs:setMuted', (_event, { id, muted }) => getTabs()?.setMuted(id, muted) ?? { ok: false });
  /* Uyuyan sekmeler (1.3.0): tab menüsündeki elle uyutma; otomatik uyku tabs.js'teki zamanlayıcıda. */
  ipcMain.handle('tabs:sleep', (_event, { id } = {}) => getTabs()?.sleepTab(id ?? null) ?? { ok: false });
  ipcMain.handle('tabs:navigate', (_event, { id, url }) => getTabs()?.navigate(opener.normalizeUrl(url) || url, id));
  ipcMain.handle('tabs:back', () => getTabs()?.back());
  ipcMain.handle('tabs:forward', () => getTabs()?.forward());
  ipcMain.handle('tabs:reload', () => getTabs()?.reload());
  ipcMain.handle('tabs:stop', () => getTabs()?.stop());
  ipcMain.handle('tabs:zoom', (_event, { direction }) => getTabs()?.zoom(direction));
  /* Bul sayfası (1.2.0): Ctrl+F çubuğu buradan iner; sonuç `tabs:found` olayıyla geri döner. */
  ipcMain.handle('tabs:find', (_event, { id, text, options } = {}) => getTabs()?.find(text, { ...(options ?? {}), id }) ?? { ok: false, requestId: 0, matches: 0, activeMatchOrdinal: 0 });
  ipcMain.handle('tabs:stopFind', (_event, { action } = {}) => getTabs()?.stopFind(action) ?? { ok: false });
  ipcMain.handle('tabs:bounds', (_event, bounds) => getTabs()?.setBounds(bounds));
  ipcMain.handle('tabs:detach', () => getTabs()?.detach());
  ipcMain.handle('tabs:reattach', () => getTabs()?.reattach());
  ipcMain.handle('tabs:list', () => getTabs()?.snapshot() ?? { tabs: [], activeId: null });
  /* Geçmiş (1.3.0): göz atma geçmişi; `query` süzgeci ana süreçte uygulanır. */
  ipcMain.handle('history:list', (_event, { query } = {}) => history.list(query));
  ipcMain.handle('history:remove', (_event, { id } = {}) => history.remove(id));
  ipcMain.handle('history:clear', () => history.clear());
  /* Çalışma alanları (1.3.0): adlandırılmış sekme kümeleri. Kaydet açık şeridi küme olarak saklar;
     uygulama sekme yöneticisine iner (replace şeridi yeniler, append sona ekler). */
  ipcMain.handle('workspaces:list', () => workspaces.list());
  ipcMain.handle('workspaces:save', (_event, { name } = {}) => workspaces.save(name, getTabs()?.sessionSnapshot()?.tabs ?? []));
  ipcMain.handle('workspaces:apply', (_event, { id, mode } = {}) => {
    const ws = workspaces.get(id);
    if (!ws) return { error: lang.t('ws.missing') };
    const tabs = getTabs();
    if (!tabs) return { error: lang.t('ws.notReady') };
    const res = tabs.applyWorkspace(ws.tabs, mode === 'append' ? 'append' : 'replace');
    return res?.error ? res : { ...res, id: ws.id, name: ws.name };
  });
  ipcMain.handle('workspaces:remove', (_event, { id } = {}) => workspaces.remove(id));
  /* Sansür sistemi (1.4.0): liste, günlük süre limiti ve PIN kapısı. Kısıtlama getirmek serbest,
     kısıtlamayı kaldırmak `pin` ister; sekme eylemleri aşağıdaki `tabs:` satırlarında durur. */
  ipcMain.handle('censor:status', () => censor.status());
  ipcMain.handle('censor:add', (_event, { url } = {}) => censor.add(url));
  ipcMain.handle('censor:remove', (_event, { id, pin } = {}) => censor.remove(id, { pin }));
  ipcMain.handle('censor:clear', (_event, { pin, confirm } = {}) => (
    confirm === true ? censor.clear({ pin }) : { error: lang.t('censor.confirmRequired') }
  ));
  ipcMain.handle('censor:setEnabled', (_event, { value, pin } = {}) => censor.setEnabled(value, { pin }));
  ipcMain.handle('censor:setPin', (_event, { pin, old } = {}) => censor.setPin(pin, { old }));
  ipcMain.handle('censor:clearPin', (_event, { pin } = {}) => censor.clearPin(pin));
  ipcMain.handle('censor:unlock', (_event, { pin } = {}) => censor.unlock(pin));
  ipcMain.handle('censor:lock', () => censor.lock());
  ipcMain.handle('censor:setBudget', (_event, { host, minutes, pin } = {}) => censor.setBudget(host, minutes, { pin }));
  /* Notlar (1.4.0): sekmeye ya da bağlantıya iliştirilen kısa metinler, tek kutudan aranır. */
  ipcMain.handle('notes:list', (_event, { query, host } = {}) => notes.list(query, host));
  ipcMain.handle('notes:add', (_event, payload = {}) => notes.add(payload));
  ipcMain.handle('notes:update', (_event, { id, text } = {}) => notes.update(id, text));
  ipcMain.handle('notes:remove', (_event, { id } = {}) => notes.remove(id));
  ipcMain.handle('notes:clear', () => notes.clear());
  /* Ctrl+Shift+T (1.3.0): kapanan sekme yığınından en sonuncusunu geri açar. */
  ipcMain.handle('tabs:reopenClosed', () => getTabs()?.reopenClosed() ?? { error: 'Sekme sistemi hazır değil', closed: 0 });
  /* Sansürlü sekme (1.4.0): adres arayüze hiç gitmediği için eylemler sekme kimliği üzerinden
     yürür; `uncensor` kuralı listeden düşürür ve PIN kuruluyysa onu ister. */
  ipcMain.handle('tabs:censor', (_event, { id } = {}) => getTabs()?.censorTab(id) ?? { error: lang.t('ws.notReady') });
  ipcMain.handle('tabs:uncensor', (_event, { id, pin } = {}) => getTabs()?.uncensorTab(id, { pin }) ?? { error: lang.t('ws.notReady') });
  /* Session (1.0.0): "Kaydı temizle" empties the saved strip without touching what is open now. */
  ipcMain.handle('tabs:clearSession', () => getTabs()?.clearSession() ?? { ok: false });
  ipcMain.handle('tabs:duplicate', (_event, { id } = {}) => getTabs()?.duplicate(id) ?? null);
  /* Tear-off (0.8.0). `point` is the drop position in screen DIPs, which decides the
     monitor the new window lands on — the renderer sends the cursor coordinates. */
  ipcMain.handle('tabs:detachToWindow', (_event, { id, point } = {}) => getTabs()?.detachToWindow(id, point) ?? null);
  ipcMain.handle('tabs:reattachToMain', (_event, { id } = {}) => getTabs()?.reattachToMain(id) ?? null);
  /** Ctrl+Shift+D (0.9.0): detach the active tab, or bring it back if it is already out. */
  ipcMain.handle('tabs:toggleDetach', () => getTabs()?.toggleDetach() ?? { error: 'Sekme sistemi hazır değil' });
  ipcMain.handle('tabs:sendToBrowser', async (_event, { id, browserId }) => {
    const url = getTabs()?.tabs.get(id)?.url ?? getTabs()?.activeUrl();
    if (!url || url === 'about:blank') return { ok: false, error: 'Sekmede adres yok' };
    return opener.openUrls({ urls: [url], browserId });
  });

  // ---------------------------------------------------------------- boost
  ipcMain.handle('boost:junk', () => boost.scanJunk());
  ipcMain.handle('boost:startup', () => startup.list());
  ipcMain.handle('boost:stats', () => boost.systemStats());
  ipcMain.handle('boost:readout', () => boost.boostReadout());
  /* 1.1.0 (item 7): Performans artık salt bilgi paneli — sistem, RAM, CPU, disk, ağ ve GPU tek
     yanıtta geliyor; hiçbir işlem yapmıyor, yalnızca sorgu çalıştırıyor. */
  ipcMain.handle('boost:panel', () => boost.infoPanel());

  // ---------------------------------------------------- startup / procs / apps (0.5.0)
  ipcMain.handle('startup:list', () => startup.list());
  ipcMain.handle('startup:toggle', (_event, { id, enabled }) => startup.setEnabled({ id, enabled }));
  ipcMain.handle('procs:list', () => procs.listProcesses());
  ipcMain.handle('procs:priority', (_event, { pid, level }) => procs.setPriority({ pid, level }));
  ipcMain.handle('procs:kill', (_event, { pid, confirm }) => procs.killProcess({ pid, confirm }));
  ipcMain.handle('procs:setToggle', (_event, { key, value, confirm }) => procs.setGameToggle({ key, value, confirm }));
  ipcMain.handle('apps:scan', (_event, { force } = {}) => apps.scanApps({ force: Boolean(force) }));
  ipcMain.handle('apps:open', (_event, { id }) => apps.openApp({ id }));
  ipcMain.handle('apps:games', () => apps.listGames());
  /* Kurulu uygulamalar (1.3.0): kayıt defteri Uninstall kökleri; kaldırma onay bayrağı ister. */
  ipcMain.handle('installed:list', (_event, { force } = {}) => installed.list({ force: Boolean(force) }));
  ipcMain.handle('installed:uninstall', (_event, { id, confirm } = {}) => installed.uninstall({ id, confirm }));
  /* Bağlantı noktaları (1.3.0): yalnızca okuma; kapatma mevcut `procs:kill` onay kapısından geçer.
     `ownPid` ve `critical` listesi, düğmeyi baştan kilitlemek için yanıta eklenir. */
  ipcMain.handle('ports:list', async () => {
    const res = await ports.listConnections();
    return { ...res, ownPid: process.pid, critical: [...procs.CRITICAL] };
  });

  // ------------------------------------------------- disk map (0.6.0 / 0.7.0)
  ipcMain.handle('disk:drives', () => disk.listDrives());
  ipcMain.handle('disk:health', () => health.healthScan());
  /* 1.1.0 (madde 10): the map streams every finished folder over `disk:progress` while the scan runs, so
     the treemap grows tile by tile instead of freezing and then appearing. The finished scan is also
     recorded as a snapshot, which is what the "what grew here?" card compares against. */
  ipcMain.handle('disk:scan', (event, payload) => disk.scanFolder({
    path: payload?.path,
    budgetMs: payload?.budgetMs,
    maxEntries: payload?.maxEntries,
    onProgress: (step) => {
      if (!event.sender.isDestroyed()) event.sender.send('disk:progress', step);
    },
  }).then((res) => {
    if (!res?.error) disk.recordScan(res);
    return res;
  }));
  /* The ten new analyses. Each one is read-only and each one owns its own time budget. */
  ipcMain.handle('disk:types', (_event, payload) => disk.typeBreakdown(payload ?? {}));
  ipcMain.handle('disk:largest', (_event, payload) => disk.largestFiles(payload ?? {}));
  ipcMain.handle('disk:duplicates', (_event, payload) => disk.findDuplicates(payload ?? {}));
  ipcMain.handle('disk:empty', (_event, payload) => disk.emptyFolders(payload ?? {}));
  ipcMain.handle('disk:recent', (_event, payload) => disk.recentFiles(payload ?? {}));
  ipcMain.handle('disk:hogs', async (_event, payload) => disk.systemHogs({
    budgetMs: payload?.budgetMs,
    driveRoots: (await disk.listDrives()).map((drive) => drive.letter),
  }));
  ipcMain.handle('disk:users', (_event, payload) => disk.userProfiles({ budgetMs: payload?.budgetMs }));
  ipcMain.handle('disk:snapshots', () => disk.snapshots());
  ipcMain.handle('disk:diff', (_event, payload) => disk.diffScan(payload?.scan ?? payload ?? {}));
  ipcMain.handle('disk:clearSnapshots', () => disk.clearSnapshots());
  /* The report the user asks for: build the text, let the person choose where it lands. */
  ipcMain.handle('disk:export', async (_event, payload) => {
    const built = disk.buildExport(payload?.scan ?? {}, payload?.format);
    if (!built?.text) return { error: 'Dışa aktarılacak bir tarama yok.' };
    let target = typeof payload?.file === 'string' && payload.file ? payload.file : '';
    if (!target) {
      const res = await dialog.showSaveDialog({
        title: 'Disk haritasını dışa aktar',
        defaultPath: built.name,
        filters: built.format === 'json' ? [{ name: 'JSON', extensions: ['json'] }] : [{ name: 'CSV', extensions: ['csv'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      target = res.filePath;
    }
    return disk.writeExport(target, payload?.scan ?? {}, payload?.format);
  });
  ipcMain.handle('disk:pick', async () => {
    const res = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return res.canceled ? null : res.filePaths[0];
  });

  // --------------------------------------------- GPU drivers (0.6.0 / 0.7.0)
  ipcMain.handle('gpu:detect', () => gpu.detectGpus());
  ipcMain.handle('gpu:online', (_event, { gpu: card } = {}) => gpu.onlineCheck(card ?? {}));

  // ---------------------------------------------- game profiles (0.6.0)
  ipcMain.handle('profiles:list', () => profiles.listProfiles());
  ipcMain.handle('profiles:save', (_event, { profile } = {}) => profiles.saveProfile(profile));
  ipcMain.handle('profiles:remove', (_event, { id } = {}) => profiles.removeProfile(id));
  ipcMain.handle('profiles:apply', (_event, { id, confirm } = {}) => profiles.applyNow({ id, confirm }));
  ipcMain.handle('profiles:status', () => profiles.activeState());
  ipcMain.handle('profiles:detect', () => profiles.detectRunning());

  // ------------------------------------------ scheduled clean (0.6.0)
  ipcMain.handle('schedule:status', () => schedule.status());
  ipcMain.handle('schedule:install', (_event, payload) => schedule.installTask(payload ?? {}));
  ipcMain.handle('schedule:remove', () => schedule.removeTask());
  ipcMain.handle('schedule:runNow', (_event, { confirm } = {}) => {
    if (confirm !== true) return { error: 'Çalıştırma onayı gerekli.' };
    return schedule.runScheduled({ source: 'manual' });
  });

  // ------------------------------------------------ diagnostics (0.7.0)
  ipcMain.handle('net:ping', (_event, { host, count } = {}) => netdiag.ping({ host, count }));
  ipcMain.handle('net:trace', (_event, { host, maxHops } = {}) => netdiag.trace({ host, maxHops }));

  // --------------------------------------------- backup & report (0.7.0)
  ipcMain.handle('backup:export', async (_event, { file } = {}) => {
    const target = typeof file === 'string' ? file : null;
    if (!target) {
      const res = await dialog.showSaveDialog({
        title: 'Novus yedeğini dışa aktar',
        defaultPath: `novus-yedek-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: 'Novus yedeği', extensions: ['json'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      return backup.exportBackup(res.filePath);
    }
    return backup.exportBackup(target);
  });
  ipcMain.handle('backup:import', async (_event, { file } = {}) => {
    let target = typeof file === 'string' ? file : null;
    if (!target) {
      const res = await dialog.showOpenDialog({
        title: 'Novus yedeğini içe aktar',
        filters: [{ name: 'Novus yedeği', extensions: ['json'] }],
        properties: ['openFile'],
      });
      if (res.canceled) return { canceled: true };
      target = res.filePaths[0];
    }
    return backup.importBackup(target);
  });
  /* Tarayıcı paketi (1.4.0): çalışma alanları + sansür listesi + notlar tek JSON dosyasında.
     Ayar, bağlantı, oturum ve PIN yoktur; dosya arkadaşla paylaşılmak için üretilir.
     `file` verilirse (ekran görüntüsü ve selftest yolu) pencere açılmaz. */
  ipcMain.handle('pack:export', async (_event, { file } = {}) => {
    const target = typeof file === 'string' && file ? file : null;
    if (!target) {
      const res = await dialog.showSaveDialog({
        title: lang.t('pack.exportTitle'),
        defaultPath: datapack.suggestedName(),
        filters: [{ name: lang.t('pack.filter'), extensions: ['json'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      return datapack.exportPack(res.filePath);
    }
    return datapack.exportPack(target);
  });
  ipcMain.handle('pack:import', async (_event, { file } = {}) => {
    let target = typeof file === 'string' && file ? file : null;
    if (!target) {
      const res = await dialog.showOpenDialog({
        title: lang.t('pack.importTitle'),
        filters: [{ name: lang.t('pack.filter'), extensions: ['json'] }],
        properties: ['openFile'],
      });
      if (res.canceled) return { canceled: true };
      target = res.filePaths[0];
    }
    return datapack.importPack(target);
  });
  /* Roadmap `rd.backupDiff` (1.1.0): "what would this file change?" is answered before the
     import dialog, never after. No payload means "pick one backup and compare it against the
     profile that is live right now"; `askBoth` is the second mode, used by the settings card. */
  ipcMain.handle('backup:diff', async (_event, { a = null, b = null, askBoth = false } = {}) => {
    const pick = async (title) => {
      const res = await dialog.showOpenDialog({
        title,
        filters: [{ name: 'Novus yedeği', extensions: ['json'] }],
        properties: ['openFile'],
      });
      return res.canceled ? null : res.filePaths[0];
    };
    let left = typeof a === 'string' ? a : null;
    let right = typeof b === 'string' ? b : null;
    if (!left && !right) {
      if (askBoth) {
        left = await pick('Karşılaştırılacak ilk yedek');
        if (!left) return { canceled: true };
        right = await pick('Karşılaştırılacak ikinci yedek');
        if (!right) return { canceled: true };
      } else {
        right = await pick('Yedeği mevcut profilyle karşılaştır');
        if (!right) return { canceled: true };
      }
    }
    return backup.diff({ a: left, b: right });
  });
  ipcMain.handle('report:export', async (_event, { file } = {}) => {
    let target = typeof file === 'string' ? file : null;
    if (!target) {
      const res = await dialog.showSaveDialog({
        title: 'Sistem raporu',
        defaultPath: report.suggestedFileName(),
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      target = res.filePath;
    }
    return report.writeReport(target);
  });

  /* Tasarım Stüdyosu profilleri (1.2.0): hazır profiller ve JSON profile dışa/içe aktarma.
     `file` verilirse diyalog açılmaz; selftest bu yolu kullanır. İçe aktarma diske yazmaz:
     doğrulanmış tasarım haritasını döndürür, kaydetmeyi kart normal ayar yolundan yapar. */
  ipcMain.handle('design:presets', () => design.presets());
  ipcMain.handle('design:export', async (_event, { file } = {}) => {
    let target = typeof file === 'string' && file ? file : '';
    if (!target) {
      const res = await dialog.showSaveDialog({
        title: 'Tasarım profilini dışa aktar',
        defaultPath: `novus-tasarim-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: 'Novus tasarım profili', extensions: ['json'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      target = res.filePath;
    }
    try {
      const doc = design.exportProfile(store.get().settings.design ?? {});
      const text = `${JSON.stringify(doc, null, 2)}\n`;
      fs.writeFileSync(target, text, 'utf8');
      return { ok: true, file: target, bytes: Buffer.byteLength(text, 'utf8'), count: Object.keys(design.sanitize(doc.design)).length, format: doc.format };
    } catch (err) {
      return { error: String(err?.message ?? err) };
    }
  });
  ipcMain.handle('design:import', async (_event, { file } = {}) => {
    let target = typeof file === 'string' && file ? file : '';
    if (!target) {
      const res = await dialog.showOpenDialog({
        title: 'Tasarım profilini içe aktar',
        filters: [{ name: 'Novus tasarım profili', extensions: ['json'] }],
        properties: ['openFile'],
      });
      if (res.canceled) return { canceled: true };
      target = res.filePaths[0];
    }
    try {
      const parsed = design.importProfile(fs.readFileSync(target, 'utf8'));
      if (!parsed.ok) return { error: parsed.error === 'json' ? 'Dosya geçerli bir JSON değil.' : 'Bu dosya bir Novus tasarım profili değil.' };
      return { ok: true, file: target, design: parsed.design, count: parsed.count, rejected: parsed.rejected };
    } catch (err) {
      return { error: String(err?.message ?? err) };
    }
  });

  /* Reklam engelleyici (1.1.0): filter-list blocking for the embedded tabs. Every edit returns the
     fresh `status()` so the card repaints its counters from the same response. `importList` opens a
     picker when no path is given, because a downloaded EasyList stays wherever the user put it —
     Novus only remembers the path and re-reads it. */
  ipcMain.handle('adblock:status', () => adblock.status());
  ipcMain.handle('adblock:top', () => adblock.top());
  ipcMain.handle('adblock:setEnabled', (_event, { on } = {}) => adblock.setEnabled(on));
  ipcMain.handle('adblock:reset', () => adblock.reset());
  ipcMain.handle('adblock:addRule', (_event, { rule } = {}) => adblock.addRule(rule));
  ipcMain.handle('adblock:removeRule', (_event, { rule } = {}) => adblock.removeRule(rule));
  ipcMain.handle('adblock:removeList', (_event, { file } = {}) => adblock.removeList(file));
  /* Listeleri yenile (1.3.0): yalnızca kullanıcının içe aktardığı dosyalar diskten okunur, indirme yok. */
  ipcMain.handle('adblock:refreshLists', () => adblock.refreshLists());
  /* Reklam engelleyici 2.0 (1.2.0): site başına izin listesi. Tarayıcı araç çubuğundaki kalkan
     etkin sitenin alan adını buraya gönderir; yanıt taze `status()` içerir. */
  ipcMain.handle('adblock:allowHost', (_event, { host } = {}) => adblock.allowHost(host));
  ipcMain.handle('adblock:unallowHost', (_event, { host } = {}) => adblock.unallowHost(host));
  ipcMain.handle('adblock:test', (_event, { url, pageUrl } = {}) => adblock.test(url, pageUrl));
  ipcMain.handle('adblock:importList', async (_event, { file } = {}) => {
    let target = typeof file === 'string' ? file : null;
    if (!target) {
      const res = await dialog.showOpenDialog({
        title: 'Filtre listesi içe aktar',
        filters: [{ name: 'Filtre listesi', extensions: ['txt', 'list'] }, { name: 'Tümü', extensions: ['*'] }],
        properties: ['openFile'],
      });
      if (res.canceled) return { canceled: true };
      target = res.filePaths[0];
    }
    return adblock.importList(target);
  });

  /* Yerleşik ses yükseltici (1.1.0): Web Audio gain above %100 inside the embedded tabs. Each mutation
     answers with the whole `status()`, so the toolbar and the settings card repaint from one response and
     can never disagree about what level a tab is at. */
  ipcMain.handle('audio:status', () => audio.status());
  ipcMain.handle('audio:setEnabled', (_event, { on } = {}) => audio.setEnabled(on));
  ipcMain.handle('audio:setMaster', (_event, { value } = {}) => audio.setMaster(value));
  ipcMain.handle('audio:setTab', (_event, { id, value } = {}) => audio.setTab(id, value));
  ipcMain.handle('audio:resetTab', (_event, { id } = {}) => audio.resetTab(id));
  ipcMain.handle('audio:resetAll', () => audio.resetAll());
  ipcMain.handle('audio:forgetHost', (_event, { host } = {}) => audio.forgetHost(host));
  ipcMain.handle('audio:read', async (_event, { id } = {}) => audio.read(id));
  ipcMain.handle('audio:recheck', () => audio.recheck());

  /* İndirme yöneticisi (1.2.0): will-download kancası src/main/downloads.js içinde kurulur; buradaki
     her komut taze listeyi döndürür, böylece panel tek yanıttan yeniden çizilir. Açma ve klasörde
     gösterme yalnızca kayıtlı id ile çalışır — arayüz ana sürece adres gönderemez. */
  ipcMain.handle('downloads:list', () => downloads.list());
  ipcMain.handle('downloads:pause', (_event, { id } = {}) => downloads.pause(id));
  ipcMain.handle('downloads:resume', (_event, { id } = {}) => downloads.resume(id));
  ipcMain.handle('downloads:cancel', (_event, { id } = {}) => downloads.cancel(id));
  ipcMain.handle('downloads:remove', (_event, { id } = {}) => downloads.remove(id));
  ipcMain.handle('downloads:clear', () => downloads.clear());
  ipcMain.handle('downloads:open', (_event, { id } = {}) => downloads.open(id));
  ipcMain.handle('downloads:reveal', (_event, { id } = {}) => downloads.reveal(id));

  /* Onar sayfası (1.1.0, item 7): katalogdaki her onarım bir id ile çağrılır. Komut yolları
     src/main/repair.js içinde durur; arayüz ne bir çalıştırılabilir ad ne bir klasör gönderebilir.
     `confirm` her, `ack` riskli satırlarda ayrıca şarttır ve kapı motorun kendisindedir. */
  ipcMain.handle('repair:list', () => repair.list());
  ipcMain.handle('repair:stats', () => repair.stats());
  ipcMain.handle('repair:run', (_event, { id, confirm, ack, checkpoint } = {}) => repair.run({ id, confirm, ack, checkpoint }));
  ipcMain.handle('repair:runSafe', (_event, { confirm } = {}) => repair.runSafe({ confirm }));
  ipcMain.handle('repair:history', () => repair.history());
  ipcMain.handle('repair:clearHistory', () => repair.clearHistory());

  /* Güvenlik taraması (1.1.0, item 8): Onar sayfasının altındaki altı katmanlı, salt okunur tarama.
     Katmanlar yalnızca id ile seçilir; dosya yolları ters yöne (ana süreç → arayüz) gider, çünkü
     taranan adlar rastgeledir. İlerleme `security:progress` ile akar. */
  ipcMain.handle('security:layers', () => security.layerList());
  ipcMain.handle('security:status', () => security.status());
  ipcMain.handle('security:scan', (event, payload) => security.scan({
    ...(payload ?? {}),
    onProgress: (step) => {
      if (!event.sender.isDestroyed()) event.sender.send('security:progress', step);
    },
  }));
  ipcMain.handle('security:history', () => security.history());
  ipcMain.handle('security:clearHistory', () => security.clearHistory());
  ipcMain.handle('security:ignore', (_event, { signature } = {}) => security.ignore(signature));
  ipcMain.handle('security:unignore', (_event, { signature } = {}) => security.unignore(signature));
  ipcMain.handle('security:clearIgnored', () => security.clearIgnored());
  ipcMain.handle('security:importHashes', (_event, { text } = {}) => security.importHashes(text));
  ipcMain.handle('security:clearHashes', () => security.clearHashes());
  /* Defender hızlı tarama (1.3.0): güvenlik kartındaki düğme; sonuç `securityLog` kuyruğuna yazılır. */
  ipcMain.handle('defender:quickScan', (_event, { confirm } = {}) => defender.quickScan({ confirm }));

  // ------------------------------------------------- window / fullscreen (0.7.0)
  ipcMain.handle('window:fullscreen', (_event, { on } = {}) => {
    if (typeof setWindowFullScreen === 'function') return setWindowFullScreen(Boolean(on));
    const win = typeof getWindow === 'function' ? getWindow() : null;
    if (!win) return { error: 'pencere yok' };
    win.setFullScreen(Boolean(on));
    return { on: win.isFullScreen() };
  });
  /* 1.1.0: what the window will return to when fullscreen ends, so the UI can say so honestly. */
  ipcMain.handle('window:fullscreenBox', () => fsGeo.state());
  ipcMain.handle('window:isFullscreen', () => {
    const win = typeof getWindow === 'function' ? getWindow() : null;
    return { on: Boolean(win?.isFullScreen()) };
  });

  // ----------------------------------------------- system tray (0.8.0)
  /** Silent export into userData/reports — the same path the weekly job uses. */
  ipcMain.handle('report:auto', () => report.autoExport());
  ipcMain.handle('tray:status', () => tray.status());
  ipcMain.handle('tray:hide', () => tray.hideToTray(typeof getWindow === 'function' ? getWindow() : null));

  // -------------------------------------------------------- junk cleaner
  /**
   * The renderer sends ids only — never paths — and `confirm` has to be explicit;
   * both are re-checked inside cleaner.js. Progress streams back per target.
   */
  ipcMain.handle('cleaner:clean', (event, payload) => cleaner.clean({
    ...(payload ?? {}),
    onProgress: (step) => {
      if (!event.sender.isDestroyed()) event.sender.send('cleaner:progress', step);
    },
  }));
  /**
   * Yönetici adımı (0.4.0): the same id-only contract, but cleaner.js hands the ids to
   * win/clean-elevated.ps1 so one UAC prompt covers every `needsAdmin` target.
   */
  ipcMain.handle('cleaner:elevate', (event, payload) => cleaner.cleanElevated({
    ...(payload ?? {}),
    onProgress: (step) => {
      if (!event.sender.isDestroyed()) event.sender.send('cleaner:progress', step);
    },
  }));
  ipcMain.handle('cleaner:history', () => cleaner.history());

  // ---------------------------------------------------------- Novus Stream
  /** "Is it installed / which version / is it running?" — one call, cached. */
  ipcMain.handle('stream:status', () => stream.detectNovusStream());
  ipcMain.handle('stream:rescan', () => stream.detectNovusStream({ force: true }));
  ipcMain.handle('stream:launch', (_event, args) => stream.launch(args));
  ipcMain.handle('stream:focus', () => stream.focus());
  ipcMain.handle('stream:restart', () => stream.restart());

  /** Refresh the record *with* the published manifest merged in (offline-safe). */
  ipcMain.handle('stream:checkUpdate', async () => {
    const info = await stream.detectNovusStream({ force: true });
    const update = await stream.checkUpdate(info.version);
    return { ...info, update };
  });

  ipcMain.handle('stream:reveal', async () => {
    const info = await stream.detectNovusStream();
    const target = info.exePath || info.installDir;
    if (!target) return { ok: false, error: 'Kurulum klasörü bulunamadı' };
    const isFile = /[.]exe$/i.test(target);
    if (isFile) shell.showItemInFolder(target);
    else await shell.openPath(target);
    return { ok: true, path: target };
  });

  /** Only allow the known product channels, never an arbitrary renderer URL. */
  ipcMain.handle('stream:openChannel', async (_event, { channel, version }) => {
    const url = channel === 'update' ? (version?.downloadUrl ?? stream.CHANNELS.releases) : stream.CHANNELS[channel];
    if (!url || !/^https?:\/\//i.test(url)) return { ok: false, error: 'geçersiz kanal' };
    await shell.openExternal(url);
    return { ok: true, url };
  });

  // ----------------------------------------------------------------- system
  ipcMain.handle('sys:openExternal', (_event, { url }) => {
    // Never hand a file:// or custom-scheme string to the OS shell.
    if (!/^https?:\/\//i.test(String(url ?? ''))) return { ok: false, error: 'yalnızca http(s) adresleri açılabilir' };
    return shell.openExternal(url);
  });
  /** Open a typed address with the chosen browser (not the Windows handler). */
  ipcMain.handle('sys:openUrl', (_event, { url, browserId, mode }) =>
    opener.openUrls({ urls: [url], browserId, mode }));
  ipcMain.handle('sys:revealPath', (_event, { path: target }) => shell.showItemInFolder(target));
  ipcMain.handle('sys:setAutostart', (_event, { enabled }) => {
    syncLoginItem(Boolean(enabled));
    return app.getLoginItemSettings().openAtLogin;
  });
  ipcMain.handle('sys:autostart', () => app.getLoginItemSettings().openAtLogin);
  ipcMain.handle('sys:info', () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    release: os.release(),
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    userData: app.getPath('userData'),
    packaged: app.isPackaged,
  }));

  ipcMain.handle('sys:pickFile', async () => {
    const res = await dialog.showOpenDialog({ properties: ['openFile'] });
    return res.canceled ? null : res.filePaths[0];
  });
  /** Folder picker, used by the update source settings (0.9.0). */
  ipcMain.handle('sys:pickFolder', async () => {
    const res = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return res.canceled ? null : res.filePaths[0];
  });

  /* ------------------------------------------- app updates (0.9.0)
   * The renderer never sends a URL or a path: it can only ask main to check the source that
   * is already saved in settings, and to install whatever that check verified. */
  ipcMain.handle('update:status', () => update.status());
  ipcMain.handle('update:check', () => update.check());
  ipcMain.handle('update:download', (event) => update.download({
    onProgress: (step) => {
      if (!event.sender.isDestroyed()) event.sender.send('update:progress', step);
    },
  }));
  ipcMain.handle('update:stop', () => update.stop());
  /* 1.0.0: `when: 'quit'` parks a verified installer instead of starting it over a running app,
     which is what a packaged install needs — NSIS cannot swap files Novus is executing from. */
  ipcMain.handle('update:install', (_event, { confirm, when } = {}) => {
    const mode = when ?? (app.isPackaged ? 'quit' : 'now');
    return mode === 'quit' ? update.queue({ confirm }) : update.install({ confirm });
  });
  ipcMain.handle('update:pending', () => update.pendingInstall());
  ipcMain.handle('update:cancelQueue', () => update.cancelQueue());
  ipcMain.handle('update:quitAndInstall', async (_event, { confirm } = {}) => {
    const res = update.queue({ confirm });
    if (!res?.ok) return res;
    // Let the renderer paint the confirmation before the window disappears.
    await new Promise((resolve) => setTimeout(resolve, 250));
    app.quit();
    return res;
  });
  ipcMain.handle('update:reveal', () => update.revealFile());
}

module.exports = { registerIpc, snapshot, syncLoginItem, TRAY_LAUNCH_ARG };
