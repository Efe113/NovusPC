'use strict';

/** All renderer ↔ main traffic. Handlers stay thin; logic lives in the modules. */

const { ipcMain, app, shell, dialog } = require('electron');
const os = require('node:os');
const store = require('./store');
const links = require('./links');
const opener = require('./opener');
const boost = require('./boost');
const cleaner = require('./cleaner');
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
const { detectBrowsers } = require('./browsers');
const { DEFAULT_ENGINES, CATEGORIES, buildUrl, buildSearchSteps, validateEngine } = require('./engines');
const stream = require('./novus-stream');

/** Set by `registerIpc`: `--selftest` / `--shot=` must never raise the first-run dialog. */
let harnessMode = false;
/** `--ui=langgate` asks for that dialog back, so the shot can show it on an already-answered box. */
let langGateMode = false;

function snapshot() {
  const data = store.get();
  return {
    settings: data.settings,
    links: data.links,
    engines: data.engines,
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
  };
}

function registerIpc({ getTabs, getWindow, refreshAppMenu, harness, langGate } = {}) {
  harnessMode = Boolean(harness);
  langGateMode = Boolean(langGate);
  // ---------------------------------------------------------------- data
  ipcMain.handle('data:get', () => snapshot());
  ipcMain.handle('settings:set', (_event, patch) => {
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
      const plan = buildSearchSteps({ query, engines: data.engines, engineIds, freshness, deep });
      if (!plan.steps.length) return { ok: false, error: 'Seçili arama motoru yok' };
      for (const step of plan.steps) {
        const created = tabs.createTab(step.url, { activate: true });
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
    const plan = buildSearchSteps({ query, engines: data.engines, engineIds, freshness, deep });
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

  ipcMain.handle('engines:reset', () =>
    store.update((data) => {
      data.engines = DEFAULT_ENGINES.map((engine) => ({ ...engine }));
    }).engines);

  ipcMain.handle('engines:upsert', (_event, engine) => {
    // Partial updates (e.g. { id, enabled }) are merged with the stored engine inside
    // validateEngine; a create without a template fails there with a readable error.
    if (!engine?.id) return { error: 'id zorunlu' };
    const data = store.get();
    const check = validateEngine(engine, data.engines, { create: engine.create === true });
    if (check.error) return check;
    const saved = check.engine;
    const updated = store.update((doc) => {
      const index = doc.engines.findIndex((e) => e.id === saved.id);
      if (index === -1) doc.engines.push(saved);
      else doc.engines[index] = { ...doc.engines[index], ...saved };
    });
    return { engines: updated.engines, engine: updated.engines.find((e) => e.id === saved.id) };
  });

  ipcMain.handle('engines:remove', (_event, { id }) => ({
    engines: store.update((data) => {
      data.engines = data.engines.filter((e) => e.id !== id);
    }).engines,
  }));

  // ----------------------------------------------------------------- tabs
  ipcMain.handle('tabs:create', (_event, { url }) => getTabs()?.createTab(url ?? 'about:blank') ?? null);
  ipcMain.handle('tabs:activate', (_event, { id }) => getTabs()?.activate(id));
  ipcMain.handle('tabs:reorder', (_event, { ids }) => getTabs()?.reorder(ids));
  ipcMain.handle('tabs:close', (_event, { id }) => getTabs()?.close(id));
  ipcMain.handle('tabs:navigate', (_event, { id, url }) => getTabs()?.navigate(opener.normalizeUrl(url) || url, id));
  ipcMain.handle('tabs:back', () => getTabs()?.back());
  ipcMain.handle('tabs:forward', () => getTabs()?.forward());
  ipcMain.handle('tabs:reload', () => getTabs()?.reload());
  ipcMain.handle('tabs:stop', () => getTabs()?.stop());
  ipcMain.handle('tabs:zoom', (_event, { direction }) => getTabs()?.zoom(direction));
  ipcMain.handle('tabs:bounds', (_event, bounds) => getTabs()?.setBounds(bounds));
  ipcMain.handle('tabs:detach', () => getTabs()?.detach());
  ipcMain.handle('tabs:reattach', () => getTabs()?.reattach());
  ipcMain.handle('tabs:list', () => getTabs()?.snapshot() ?? { tabs: [], activeId: null });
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

  // ------------------------------------------------- disk map (0.6.0 / 0.7.0)
  ipcMain.handle('disk:drives', () => disk.listDrives());
  ipcMain.handle('disk:health', () => health.healthScan());
  ipcMain.handle('disk:scan', (_event, payload) => disk.scanFolder({
    path: payload?.path,
    budgetMs: payload?.budgetMs,
    maxEntries: payload?.maxEntries,
  }));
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

  // ------------------------------------------------- window / fullscreen (0.7.0)
  ipcMain.handle('window:fullscreen', (_event, { on } = {}) => {
    const win = typeof getWindow === 'function' ? getWindow() : null;
    if (!win) return { error: 'pencere yok' };
    win.setFullScreen(Boolean(on));
    return { on: win.isFullScreen() };
  });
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
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled), path: process.execPath });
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

module.exports = { registerIpc, snapshot };
