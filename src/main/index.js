'use strict';

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, desktopCapturer, screen } = require('electron');

const APP_NAME = 'Novus';

/* Order matters: app.name decides %APPDATA%\<name>, and ./store resolves the
   data file the moment it is required. Set the identity first. */
app.setName(APP_NAME);
app.setAppUserModelId('com.novus.control');

const store = require('./store');
const { registerIpc, TRAY_LAUNCH_ARG } = require('./ipc');
const { TabManager, savedWindowBounds } = require('./tabs');
const fsGeo = require('./window-fullscreen');
const { detectBrowsers } = require('./browsers');
const { runSelfTest } = require('./selftest');
const { registerNovusScheme, handleNovusScheme, rendererBuilt, missingBuildHtml, NOVUS_URL } = require('./protocol');
const profiles = require('./profiles');
const tray = require('./tray');
const lang = require('./lang');
const adblock = require('./adblock');
const audio = require('./audio');
const downloads = require('./downloads');
const update = require('./update');

const SELFTEST = process.argv.includes('--selftest');
// --scheduled-clean: headless run launched by Windows Task Scheduler (src/main/schedule.js).
const SCHEDULED_CLEAN = process.argv.includes('--scheduled-clean');
// --shot <file>: render the UI, capture it as PNG and exit. Used for visual checks/CI.
const SHOT_ARG = process.argv.find((arg) => arg.startsWith('--shot='));
const SHOT_FILE = SHOT_ARG ? SHOT_ARG.slice('--shot='.length) : null;
const PAGE_ARG = process.argv.find((arg) => arg.startsWith('--page='));
const SHOT_PAGE = PAGE_ARG ? PAGE_ARG.slice('--page='.length).replace(/[^a-z]/gi, '') : '';
// --server=http://localhost:5199 to develop against the Vite dev server (HMR).
const SERVER_ARG = process.argv.find((arg) => arg.startsWith('--server='));
const DEV_SERVER = SERVER_ARG ? SERVER_ARG.slice('--server='.length).replace(/\/$/, '') : null;
// --ui=palette: open the command palette before the shot is taken.
const UI_ARG = process.argv.find((arg) => arg.startsWith('--ui='));
const SHOT_UI = UI_ARG ? UI_ARG.slice('--ui='.length) : '';
// --set=key=value: override a setting in memory only, so a screenshot can show a
// variant (tab layout, theme) without touching the user's saved preferences.
const SET_ARGS = process.argv.filter((arg) => arg.startsWith('--set='));
/*
 * `rd.autostart` (1.1.0): Windows hands back the argument our own login item set, so this is the one
 * place that knows whether the user double-clicked the icon or the sign-in folder did. A login boot
 * stays in the notification area; a manual boot always shows the window.
 */
const LAUNCHED_AT_LOGIN = process.argv.includes(TRAY_LAUNCH_ARG);

/** Cards that sit low on a long page and only need to be scrolled into frame (0.7.0+). */
const CARD_SHOTS = {
  health: '[data-health-card]',
  backup: '[data-backup-card]',
  games: '[data-games-card]',
  netdiag: '[data-net-card]',
  tray: '[data-tray-card]',
  weekly: '[data-weekly-card]',
  update: '[data-update-card]',
  lang: '[data-lang-card]',
  // 1.0.0: the saved-strip card in Ayarlar and the update card with a parked installer.
  session: '[data-session-card]',
  updatequeued: '[data-update-card]',
  /* 1.1.0: the three new Ayarlar sections. Each one sits far down a long page, so a shot that never
     scrolled is a picture of the theme card — `revealCard` polls for the selector and is the only
     thing that proves the card was actually on screen when the frame was grabbed. */
  design: '[data-design-card]',
  adblock: '[data-adblock-card]',
  audio: '[data-audio-card]',
  // 1.1.0 (madde 7): the Onar page is long, and the report panel lands under the whole catalogue.
  repair: '[data-repair-card]',
  // 1.1.0 (madde 8): the security block sits under every repair row — unscrolled it is off screen.
  security: '[data-security-card]',
  /* 1.4.0: the censorship card is the last Ayarlar section before the language card, so the
     frame has to be scrolled to it or the picture is the theme card again. */
  censorcard: '[data-censor-card]',
  /* 1.4.5: the +18 notice line sits under the engine card on the search page; without a scroll
     the frame would only show the query box. */
  adult: '[data-adult-notice]',
};

/** Placeholder installer written only for the `updatequeued` shot; deleted when the run ends. */
let shotPendingFile = null;

if (SELFTEST) {
  // Keep test writes away from the user's real saved links.
  const profile = path.join(os.tmpdir(), 'novus-selftest');
  /* The run cannot hand back a clean profile: Electron re-creates its cache folders while
     the app is tearing down, so the previous run's reports, backups and import snapshots are
     still there. Checks that read leftovers behave differently from checks that write them,
     so start from an empty profile instead of a reused one. */
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* held by another run */ }
  app.setPath('userData', profile);
}

// Must run before the app is ready, otherwise the scheme is not privileged.
registerNovusScheme();

let win = null;
let tabs = null;
/* Fullscreen state mirror: which value was last handed to the renderer, so a resize storm cannot
   push the same state over and over (src/renderer/lib/fullscreen.js listens on the channel). */
let fsSent = null;

/**
 * Push the fullscreen state to the shell and keep the geometry memory in step (1.1.0).
 *
 * State flows back to the shell, which hides the sidebar/topbar and re-measures the tab host; the
 * native view follows the same rectangle. `fsGeo.note` is called first, because the memory has to
 * see the transition on the very event that carries it — it holds the normal rectangle so leaving
 * fullscreen gives the window its old size and position back instead of leaving it stretched over
 * the display.
 *
 * Note: this Electron build flips `isFullScreen()` and the window geometry but never emits
 * 'enter-fullscreen'/'leave-fullscreen', so the state is read from the window itself. `resize` is
 * the reliable signal — it also covers a native Esc exit and the F11 menu accelerator, where no
 * fullscreen event arrives at all.
 */
function pushFullscreen(force = false) {
  if (!win || win.isDestroyed()) return { on: false, applied: false };
  const geo = fsGeo.note(win, { force });
  const on = win.isFullScreen();
  if (on !== fsSent || force) {
    fsSent = on;
    win.webContents.send('novus:fullscreen', { on });
  }
  return geo;
}

/**
 * The one fullscreen request path: the toolbar button (over IPC), the F11 menu accelerator and the
 * tray all come through here, so the rectangle to return to is always taken before the window is
 * flattened onto the display.
 */
function setWindowFullScreen(on = true) {
  if (!win || win.isDestroyed()) return { error: 'pencere yok', on: false };
  const res = fsGeo.setFullScreen(win, Boolean(on));
  if (res.error) return res;
  pushFullscreen(true);
  return { on: Boolean(win.isFullScreen()), applied: Boolean(res.applied), remembered: res.remembered };
}

/* Uncaught renderer exceptions. A React error boundary-less crash unmounts the whole
   tree, which leaves the UI blank while every DOM probe still "works" — so the self
   test asserts on this list instead of trusting that elements are found. */
const rendererErrors = [];

// A second launch should focus the existing window instead of forking a new store.
// The scheduled cleanup run is the exception: it must be able to start headless while
// the app is already open.
if (!SCHEDULED_CLEAN && !app.requestSingleInstanceLock()) {
  app.quit();
} else if (!SCHEDULED_CLEAN) {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      // 0.8.0: the window may be parked in the tray, where `focus()` alone is not enough.
      win.show();
      win.focus();
    }
  });
}

function appIcon() {
  for (const candidate of [
    path.join(__dirname, '..', '..', 'build', 'icon.png'),
    path.join(__dirname, '..', '..', 'assets', 'novus-logo.png'),
  ]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Native application menu. Labels come from the interface dictionary (0.9.0), and the whole
 * menu is rebuilt when `settings.lang` changes — Electron has no live-binding for template
 * labels, so a re-read is the only way to switch them without a reload.
 */
function buildMenu() {
  const send = (channel, args = {}) => win?.webContents.send('menu:invoke', { channel, args });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: APP_NAME,
      submenu: [
        { label: lang.t('menu.newTab'), accelerator: 'CmdOrCtrl+T', click: () => send('menu:newTab') },
        { label: lang.t('menu.closeTab'), accelerator: 'CmdOrCtrl+W', click: () => send('menu:closeTab') },
        /* 1.3.0: göz atma geçmişi ve kapanan sekmeyi geri açma. */
        { label: lang.t('menu.reopenTab'), accelerator: 'CmdOrCtrl+Shift+T', click: () => send('menu:reopenTab') },
        { label: lang.t('menu.history'), accelerator: 'CmdOrCtrl+H', click: () => send('menu:history') },
        /* 1.4.0: gizli sekme ve açık sekmeyi sansürle. Her ikisi de gömülü sayfada odaktayken
           kabuk tarafından da yakalanır; menü hızlandırıcısı dışarıdan gelen yol. */
        { label: lang.t('menu.privateTab'), accelerator: 'CmdOrCtrl+Shift+P', click: () => send('menu:newPrivateTab') },
        { label: lang.t('menu.censorTab'), accelerator: 'CmdOrCtrl+Shift+X', click: () => send('menu:censorTab') },
        { label: lang.t('menu.reloadTab'), accelerator: 'F5', click: () => send('menu:reload') },
        { type: 'separator' },
        { label: lang.t('menu.palette'), accelerator: 'CmdOrCtrl+K', click: () => send('menu:palette') },
        // 0.9.0: the tear-off keyboard path, for people who cannot drag a tab out.
        // `CmdOrCtrl+Shift+D` is also handled in AppShell, so it keeps working while an
        // embedded tab has the focus and the native accelerator would not reach us.
        { label: lang.t('menu.detachTab'), accelerator: 'CmdOrCtrl+Shift+D', click: () => send('menu:toggleDetach') },
        /* 1.3.0: F1 kısayol penceresi; gömülü sekme odaktayken de menü hızlandırıcısı yakalar. */
        { label: lang.t('menu.shortcuts'), accelerator: 'F1', click: () => send('menu:shortcuts') },
        { type: 'separator' },
        { role: 'reload', label: lang.t('menu.reloadUi') },
        { role: 'toggleDevTools', label: lang.t('menu.devTools') },
        { type: 'separator' },
        { role: 'quit', label: lang.t('menu.quit') },
      ],
    },
    { role: 'editMenu', label: lang.t('menu.edit') },
    {
      label: lang.t('menu.view'),
      role: 'viewMenu',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        // Browser fullscreen is app-driven (the shell hides itself and moves the tab
        // view up); the native toggle stays available too, and both stay in sync
        // through the 'enter-fullscreen'/'leave-fullscreen' events below.
        { label: lang.t('menu.fullscreen'), accelerator: 'F11', click: () => setWindowFullScreen(!win?.isFullScreen()) },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
      ],
    },
  ]));
}

/**
 * Routes the harness is allowed to open. The list is deliberately explicit — a typo in `--page=` must
 * not navigate somewhere random — but it is also the reason a new page can be photographed as the Hub:
 * an id missing here silently falls back to `#/hub`. `paintedPage()` below is what turns that silence
 * into a failed run.
 */
const SHOT_PAGES = ['hub', 'browser', 'search', 'stream', 'boost', 'repair', 'disk', 'launcher', 'icons', 'settings'];

/** Hash routing: the shot harness picks a page by URL instead of a global fn. */
function startUrl() {
  const base = DEV_SERVER ? `${DEV_SERVER}/` : NOVUS_URL;
  const page = SHOT_PAGES.includes(SHOT_PAGE) ? SHOT_PAGE : '';
  return page ? `${base}#/${page}` : base;
}

async function waitForShell(timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const ready = await win?.webContents
      .executeJavaScript('Boolean(document.querySelector("[data-page]"))', true)
      .catch(() => false);
    if (ready) return true;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return false;
}

/**
 * Pages fill themselves from slow native scans. Wait until the store has a
 * snapshot of every source (html[data-novus-ready]) and no skeleton is left,
 * so a capture never shows half an empty shell.
 */
async function waitForSettle(timeout = 14000) {
  const script = `(async () => {
    const deadline = Date.now() + ${timeout};
    for (;;) {
      const ready = document.documentElement.dataset.novusReady === '1';
      const pending = document.querySelectorAll('.animate-shimmer').length;
      if ((ready && pending === 0) || Date.now() > deadline) return ready && pending === 0;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  })()`;
  return Boolean(await win?.webContents.executeJavaScript(script, true).catch(() => false));
}

/**
 * Two hazards. A window that another app fully covers stops painting (Chromium
 * occlusion tracking), so `capturePage()` hands back a stale frame — that is what
 * the topmost pin is for. But toggling the topmost style reorders the window and
 * leaves a child WebContentsView *behind* the window's own paint, so the browser
 * page (whose pixels are a native view, invisible to `capturePage()`) must be
 * grabbed from the screen with a plain raise instead.
 *
 * Exception: an open popup detaches that view, so nothing native is missing from the
 * window paint anymore and the reliable `capturePage()` path is the better one.
 */
async function grabFrame() {
  /* 1.4.0: the censored page and the notes panel are pure DOM — no native view is attached to a
     censored tab at all — so the reliable capturePage() path is the right one for them too. */
  if (SHOT_PAGE !== 'browser' || SHOT_UI === 'layoutmenu' || SHOT_UI === 'tabmenu' || SHOT_UI === 'downloads'
    || SHOT_UI === 'censor' || SHOT_UI === 'censormenu' || SHOT_UI === 'notes') {
    win.setAlwaysOnTop(true, 'screen-saver');
    win.moveTop();
    win.focus();
    await new Promise((resolve) => setTimeout(resolve, 600));
    try {
      return await win.webContents.capturePage();
    } finally {
      win.setAlwaysOnTop(false);
    }
  }
  // A plain raise is not enough while another app owns the foreground: `moveTop()` only
  // reorders inside the current band, so the crop could catch whatever was on screen
  // instead of Novus. Taking the foreground first makes the raise stick.
  app.focus({ steal: true });
  win.moveTop();
  win.focus();
  await new Promise((resolve) => setTimeout(resolve, 800));
  const display = screen.getPrimaryDisplay();
  const scale = display.scaleFactor || 1;
  const [source] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: display.size });
  if (!source?.thumbnail) return win.webContents.capturePage();
  const box = win.getBounds();
  return source.thumbnail.crop({
    x: Math.round((box.x - display.bounds.x) * scale),
    y: Math.round((box.y - display.bounds.y) * scale),
    width: Math.round(box.width * scale),
    height: Math.round(box.height * scale),
  });
}

/**
 * Bring a card that sits low on a long page to the top of the scroll container. Those pages
 * keep growing while the native scans land, and a late re-render can hand the container a
 * fresh scrollTop, so the element is waited for and the scroll is applied twice — once to let
 * the late content settle, once right before the capture.
 */
async function revealCard(selector) {
  const scroll = () => win.webContents.executeJavaScript(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.scrollIntoView({ block: 'start' });
    return true;
  })()`, true).catch(() => false);
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (await scroll()) break;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  await new Promise((resolve) => setTimeout(resolve, 700));
  await scroll();
  await new Promise((resolve) => setTimeout(resolve, 350));
}

/** The route id the shell actually painted (`[data-page]`), or '' while the shell is not up. */
async function paintedPage() {
  const script = `document.querySelector('[data-page]')?.getAttribute('data-page') || ''`;
  return (await win?.webContents.executeJavaScript(script, true).catch(() => '')) || '';
}

async function captureShot() {
  try {
    await waitForShell();
    if (SHOT_PAGE === 'browser') {
      // The tab manager lives in main, so no renderer-side test hook is needed.
      tabs?.createTab('https://example.com', { activate: true });
      await new Promise((resolve) => setTimeout(resolve, 2200));
      if (SHOT_UI === 'detached') {
        // A second tab first, so the shot shows the badge next to a live neighbour instead
        // of an empty strip. The tear-off window stays hidden (see `isQuiet`): the picture
        // documents the strip state and the page area falling back, not a second window.
        tabs?.createTab('https://example.com', { activate: true });
        await new Promise((resolve) => setTimeout(resolve, 1800));
        const id = tabs?.snapshot()?.activeId;
        if (id != null) tabs.detachToWindow(id);
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      /* 1.4.0: üç yeni sekme hâli yan yana şeridi ve sayfa alanını birlikte gösterir. */
      if (SHOT_UI === 'censor') {
        /* Sıralama önemli: perde arkasına itilen sekme etkin kalır, yanında canlı bir komşu durur. */
        tabs?.createTab('https://en.wikipedia.org/wiki/Microsoft_Windows', { activate: false });
        await new Promise((resolve) => setTimeout(resolve, 1600));
      }
      if (SHOT_UI === 'private') {
        tabs?.createTab('https://example.com/gizli', { private: true, activate: true });
        await new Promise((resolve) => setTimeout(resolve, 2200));
      }
    }
    await waitForSettle();
    /* A frame of the wrong page is worse than no frame at all: it lands in `shots/` and reads as
       proof. An id missing from SHOT_PAGES used to fall back to the Hub silently, so the painted route
       is checked here and the run fails loudly (no file written → shots.cjs reports FAILED). */
    if (SHOT_PAGES.includes(SHOT_PAGE)) {
      const painted = await paintedPage();
      if (painted !== SHOT_PAGE) {
        console.log(`[shot] failed: ${SHOT_PAGE} istendi, ${painted || 'kabuk çizilmedi'} çizildi`);
        return;
      }
    }
    if (SHOT_UI === 'palette') {
      // Reuse the real menu accelerator instead of a renderer-side test hook.
      win.webContents.send('menu:invoke', { channel: 'menu:palette' });
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    if (SHOT_UI === 'omni') {
      // Type through the native value setter so React sees the change, which is what
      // opens the suggestion panel — the same path a real keystroke takes.
      await win.webContents.executeJavaScript(`(() => {
        const box = document.querySelector('[data-omni]');
        if (!box) return false;
        box.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(box, 'github');
        box.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (SHOT_UI === 'langgate') {
      // The dialog is raised by the renderer as soon as the snapshot lands; wait for the node
      // rather than a fixed delay so the capture never catches it mid-mount.
      for (let i = 0; i < 20; i += 1) {
        const shown = await win.webContents.executeJavaScript('Boolean(document.querySelector("[data-lang-gate]"))', true).catch(() => false);
        if (shown) break;
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    if (SHOT_UI === 'disk') {
      // Click the first drive and wait for the folder scan to paint its map.
      await win.webContents.executeJavaScript(`(() => {
        const btn = document.querySelector('[data-disk-drive]');
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      for (let i = 0; i < 40; i += 1) {
        const painted = await win.webContents.executeJavaScript('Boolean(document.querySelector("[data-disk-tile], [data-disk-row]"))', true).catch(() => false);
        if (painted) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      await win.webContents.executeJavaScript(`(() => {
        const el = document.querySelector('[data-disk-result]');
        if (el) el.scrollIntoView({ block: 'start' });
        return Boolean(el);
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
    if (SHOT_UI === 'eaters') {
      /* 1.1.0 (madde 10): the eater card measures itself the moment it mounts, so the only thing the
         harness has to do is not cut the run short. The rows land one by one while the walk spends its
         budget; the frame is taken once the card reports it is idle again (or after a hard cap, which
         still paints an honest `partial` row rather than a lie). */
      await new Promise((resolve) => setTimeout(resolve, 1500));
      for (let i = 0; i < 60; i += 1) {
        const idle = await win.webContents.executeJavaScript(`(() => {
          const rows = document.querySelectorAll('[data-disk-eater]');
          const btn = document.querySelector('[data-disk-eaters-run]');
          return rows.length > 3 && btn && !btn.disabled;
        })()`, true).catch(() => false);
        if (idle) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      await revealCard('[data-disk-eaters]');
    }
    if (SHOT_UI === 'gpu' || SHOT_UI === 'profiles' || SHOT_UI === 'engines') {
      // Lower cards on a long page: bring the card to the top of the scroll container.
      const selector = SHOT_UI === 'gpu' ? '[data-gpu-card]' : SHOT_UI === 'profiles' ? '[data-profiles-card]' : '[data-engine-card]';
      await revealCard(selector);
    }
    if (CARD_SHOTS[SHOT_UI]) {
      // 0.7.0 + 0.8.0 cards, same scroll-into-view trick as the 0.6.0 ones.
      await revealCard(CARD_SHOTS[SHOT_UI]);
    }
    if (SHOT_UI === 'netdiag') {
      // One loopback ping so the result table has real rows; nothing leaves the machine.
      await win.webContents.executeJavaScript(`(() => {
        const box = document.querySelector('[data-net-host]');
        if (!box) return false;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(box, '127.0.0.1');
        box.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      await win.webContents.executeJavaScript(`(() => {
        const btn = document.querySelector('[data-net-ping]');
        if (!btn || btn.disabled) return false;
        btn.click();
        return true;
      })()`);
      for (let i = 0; i < 24; i += 1) {
        const done = await win.webContents.executeJavaScript('Boolean(document.querySelector("[data-net-ping-result]"))', true).catch(() => false);
        if (done) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      // The result rows grow the card, so re-centre it after the ping lands.
      await win.webContents.executeJavaScript(`(() => {
        const el = document.querySelector('[data-net-card]');
        if (el) el.scrollIntoView({ block: 'start' });
        return Boolean(el);
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    if (SHOT_UI === 'detect') {
      // Read-only candidate scan; no profile is written and no process is touched.
      await win.webContents.executeJavaScript(`(() => {
        const el = document.querySelector('[data-profiles-card]');
        if (el) el.scrollIntoView({ block: 'start' });
        const btn = document.querySelector('[data-profile-detect]');
        if (!btn || btn.disabled) return false;
        btn.click();
        return true;
      })()`);
      for (let i = 0; i < 16; i += 1) {
        // A machine with no running game answers with the info toast instead of a panel;
        // waiting for the panel alone would burn the whole budget for nothing.
        const settled = await win.webContents.executeJavaScript('Boolean(document.querySelector("[data-detect-panel], [data-sonner-toast]"))', true).catch(() => false);
        if (settled) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    if (SHOT_PAGE === 'browser') {
      // Re-assert the attachment: the shot must show the native view inside the tab
      // host, and a route effect racing with the boot would otherwise hide it.
      tabs?.reattach();
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    if (SHOT_UI === 'layoutmenu') {
      // Open the tab-structure select the way a keyboard user does, so the shot shows
      // whether the popup survives the native WebContentsView right below it. This runs
      // after the re-attach above on purpose: the popup is the last thing to change.
      await win.webContents.executeJavaScript(`(() => {
        const trigger = document.querySelector('[data-select="layout"]');
        if (!trigger) return false;
        trigger.focus();
        trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        return true;
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    if (SHOT_UI === 'downloads') {
      // Open the downloads panel the way a click does; it registers with the overlay counter,
      // so the native page steps aside and the capturePage() path sees the whole frame.
      await win.webContents.executeJavaScript(`(() => {
        const btn = document.querySelector('[data-downloads-toggle]');
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      for (let i = 0; i < 16; i += 1) {
        const open = await win.webContents.executeJavaScript('Boolean(document.querySelector("[data-downloads-panel] [data-download-row]"))', true).catch(() => false);
        if (open) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    if (SHOT_UI === 'shortcuts') {
      // 1.3.0: F1 penceresi gerçek menü kanalıyla açılır (palet çekimiyle aynı yol).
      win.webContents.send('menu:invoke', { channel: 'menu:shortcuts' });
      for (let i = 0; i < 20; i += 1) {
        const shown = await win.webContents.executeJavaScript('Boolean(document.querySelector("[data-shortcuts-dialog]"))', true).catch(() => false);
        if (shown) break;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (SHOT_UI === 'setsearch') {
      // 1.3.0: Ayarlar aramasına yazılır; "adblock" iki dilde de aynı kelime, sayaç 1/14 olur.
      await win.webContents.executeJavaScript(`(() => {
        const box = document.querySelector('[data-settings-search]');
        if (!box) return false;
        box.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(box, 'adblock');
        box.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
    if (SHOT_UI === 'installed' || SHOT_UI === 'ports') {
      /* 1.3.0: kayıt defteri ve soket taramaları kartı geç doldurur; satırlar gelene kadar bekle,
         sonra kartı görünür alana kaydır — geç gelen içerik kaydırmayı sıfırabilir. */
      const rowSel = SHOT_UI === 'installed' ? '[data-installed-row]' : '[data-ports-row]';
      const cardSel = SHOT_UI === 'installed' ? '[data-installed-list]' : '[data-ports-card]';
      for (let i = 0; i < 50; i += 1) {
        const ready = await win.webContents.executeJavaScript(`document.querySelectorAll("${rowSel}").length > 0`, true).catch(() => false);
        if (ready) break;
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      await revealCard(cardSel);
    }
    if (SHOT_UI === 'junkdialog' || SHOT_UI === 'uacdialog') {
      // Open the cleaner's confirmation dialog with the real click path, then tick the
      // "anladım" box so the shot shows the armed state. Nothing is deleted: the run
      // button is never clicked. 'uacdialog' shoots the admin step dialog instead.
      const trigger = SHOT_UI === 'uacdialog' ? '[data-junk-admin]' : '[data-junk-clean]';
      await win.webContents.executeJavaScript(`(() => {
        const btn = document.querySelector('${trigger}');
        if (!btn || btn.disabled) return false;
        btn.scrollIntoView({ block: 'center' });
        btn.click();
        return true;
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 600));
      await win.webContents.executeJavaScript(`(() => {
        const ack = document.querySelector('[data-junk-ack]');
        if (!ack || ack.disabled) return false;
        ack.click();
        return true;
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    if (SHOT_UI === 'repairdialog') {
      /* 1.1.0 (madde 7): the repair approval dialog in its armed state. The high-risk row is opened by
         its own marker rather than a hard-coded id, so the catalogue can grow without touching this
         harness — and the run button is never clicked, so nothing is executed for a screenshot. */
      await revealCard('[data-repair-card]');
      await win.webContents.executeJavaScript(`(() => {
        const btn = document.querySelector('[data-repair-risk="high"] [data-repair-run]');
        if (!btn || btn.disabled) return false;
        btn.scrollIntoView({ block: 'center' });
        btn.click();
        return true;
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 600));
      await win.webContents.executeJavaScript(`(() => {
        const ack = document.querySelector('[data-repair-dialog-ack]');
        if (!ack || ack.disabled) return false;
        ack.click();
        return true;
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    if (SHOT_UI === 'adultgate') {
      /*
        1.4.5: +18 onay perdesi. Düğmeye gerçek yoldan basılır; ne onay kutusu işaretlenir ne de
        "aç" düğmesine dokunulur — bir ekran görüntüsü için kapı açılmaz. Kare tam da göstermek
        istediği şeyi çizer: metin ve henüz basılamaz durumdaki düğme.
      */
      await win.webContents.executeJavaScript(`(() => {
        const btn = document.querySelector('[data-adult-toggle]');
        if (!btn || btn.disabled) return false;
        btn.scrollIntoView({ block: 'center' });
        btn.click();
        return true;
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
    if (SHOT_UI === 'fullscreen' || SHOT_UI === 'fullscreenpeek') {
      // Real click on the toolbar button: the shell must drop the sidebar/topbar and keep
      // the tab strip, with the peek button as the only way back to the sidebar.
      const clicked = await win.webContents.executeJavaScript(`(() => {
        const btn = document.querySelector('[data-tab-fullscreen]');
        if (!btn) return false;
        btn.click();
        return true;
      })()`).catch(() => false);
      let engaged = false;
      for (let i = 0; i < 20; i += 1) {
        engaged = await win.webContents.executeJavaScript('[...document.querySelectorAll("[data-fullscreen]")].some((el) => el.dataset.fullscreen === "1")', true).catch(() => false);
        if (engaged) break;
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      if (!engaged) console.log(`[shot] fullscreen state never reached the shell (clicked=${clicked})`);
      if (SHOT_UI === 'fullscreenpeek') {
        // The peeked rail must be visible, which only happens if the native page is
        // detached for it — so this shot is the regression picture for that bug.
        await win.webContents.executeJavaScript(`(() => {
          const btn = document.querySelector('[data-sidebar-peek]');
          if (!btn) return false;
          btn.click();
          return true;
        })()`).catch(() => false);
        let opened = false;
        for (let i = 0; i < 12 && !opened; i += 1) {
          opened = await win.webContents.executeJavaScript('Boolean(document.querySelector("[data-fullscreen-peek]"))', true).catch(() => false);
          if (!opened) await new Promise((resolve) => setTimeout(resolve, 200));
        }
        if (!opened) console.log('[shot] peek rail never opened');
      }
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
    if (SHOT_UI === 'tabmenu' || SHOT_UI === 'censormenu') {
      // Right-click the active tab through a real contextmenu event so the DOM menu layer
      // (not a native popup) is what the shot captures. Runs after the re-attach on purpose.
      // 1.4.0: `censormenu` is the same gesture on an uncensored tab, so the new row is on screen.
      await win.webContents.executeJavaScript(`(() => {
        const tab = document.querySelector('[data-tab-id]');
        if (!tab) return false;
        const box = tab.getBoundingClientRect();
        tab.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true, cancelable: true,
          clientX: Math.round(box.left + box.width / 2), clientY: Math.round(box.bottom - 4),
          button: 2, buttons: 2,
        }));
        return true;
      })()`);
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    if (SHOT_UI === 'notes') {
      /* 1.4.0: not paneli gerçek düğmeyle açılır; overlay sayacı gömülü sayfayı kenara alır ve
         satırlar bellekte tohumlanan kayıtlardan gelir. */
      await win.webContents.executeJavaScript(`(() => {
        const btn = document.querySelector('[data-notes-toggle]');
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      for (let i = 0; i < 16; i += 1) {
        const open = await win.webContents.executeJavaScript('Boolean(document.querySelector("[data-notes-panel] [data-note-row]"))', true).catch(() => false);
        if (open) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    const image = await grabFrame();
    fs.mkdirSync(path.dirname(path.resolve(SHOT_FILE)), { recursive: true });
    fs.writeFileSync(path.resolve(SHOT_FILE), image.toPNG());
    console.log(`[shot] written ${SHOT_FILE}`);
  } catch (err) {
    console.log(`[shot] failed: ${err.message}`);
  } finally {
    if (shotPendingFile) fs.rmSync(shotPendingFile, { force: true });
  }
}

function createWindow() {
  /* 1.0.0: reopen at the saved rectangle. Both harness modes skip the restore entirely, so a
     `--selftest` / `--shot=` run can never read — or overwrite — the real session. */
  const sessionOn = !SELFTEST && !SHOT_FILE && store.get().settings.restoreSession !== false;
  const box = sessionOn ? savedWindowBounds() : null;
  win = new BrowserWindow({
    width: 1340,
    height: 880,
    minWidth: 1000,
    minHeight: 640,
    ...(box ? { x: box.x, y: box.y, width: box.width, height: box.height } : null),
    show: false,
    title: APP_NAME,
    icon: appIcon(),
    backgroundColor: '#0b0f14',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  // Maximised is a state the rectangle cannot express; restore it while still hidden.
  if (box?.maximized) win.maximize();

  /* Neither harness mode ever raises its window, and Chromium throttles the timers and
     animations of a hidden page — which turns into probes racing framer-motion mounts that
     stall half-way (the strip paints for two layouts, then stops). Full rate makes the
     checks measure the UI instead of the window manager. */
  if (SELFTEST || SHOT_FILE) win.webContents.setBackgroundThrottling(false);

  tabs = new TabManager(() => win, (channel, payload) => {
    if (!win || win.isDestroyed()) return;
    win.webContents.send(channel, payload);
  });
  /* `BrowserWindow` has no `getIcon()` in this Electron build, so the tear-off windows
     are handed the same icon explicitly (src/main/tabs.js). */
  tabs.windowIcon = appIcon();
  /* Rebuild the strip from the last run. No page is fetched here: the tabs hold their address
     until the browser route shows one of them (src/main/tabs.js#makeActive). */
  if (sessionOn) tabs.restoreSession();

  if (!SELFTEST) {
    // Close → tray. `--selftest` may never touch the notification area (and the tray checks
    // in src/main/selftest.js rely on that). Screenshot runs do create the icon, so Ayarlar
    // is photographed in its real "tepsi hazır" state, but they never get the close hook:
    // that would hide the window instead of ending the harness.
    tray.createTray({ getWindow: () => win, getTabs: () => tabs });
    if (!SHOT_FILE) tray.attachCloseToTray(win);
  }

  /*
   * Fullscreen state and geometry (1.1.0) are owned by `pushFullscreen` above; the extra move and
   * maximise hooks here are only there to keep the normal rectangle fresh while the window is free.
   */
  win.on('enter-fullscreen', () => pushFullscreen(true));
  win.on('leave-fullscreen', () => pushFullscreen(true));
  win.on('resize', () => pushFullscreen());
  /* A move while normal is the only chance to catch a dragged window before F11 flattens it. */
  win.on('move', () => fsGeo.remember(win));
  win.on('maximize', () => fsGeo.remember(win));
  win.on('unmaximize', () => fsGeo.remember(win));
  fsGeo.remember(win);

  // Surface renderer errors in the terminal; `console-message` changed signature
  // across Electron versions, so read whichever shape arrives.
  win.webContents.on('console-message', (...args) => {
    const [event, level, message, line, sourceId] = args;
    const details = (level && typeof level === 'object') ? level : { level, message, line, sourceId };
    const text = details.message ?? event?.message ?? '';
    const severity = details.level ?? event?.level ?? 0;
    const noisy = /Autofill|DevTools|Electron Security Warning/i.test(text);
    if (!noisy && (SELFTEST || Number(severity) >= 2 || /error/i.test(String(details.level)))) {
      console.log(`[renderer] ${text}  (${details.sourceId ?? '?'}:${details.line ?? '?'})`);
    }
    if (!noisy && /Uncaught|TypeError|ReferenceError|is not a function|Cannot read propert/i.test(text)) {
      rendererErrors.push(text);
    }
  });

  if (!DEV_SERVER && !rendererBuilt()) {
    win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(missingBuildHtml())}`);
    win.once('ready-to-show', () => win.show());
    return;
  }

  win.loadURL(startUrl());

  win.once('ready-to-show', async () => {
    if (SELFTEST) {
      const mounted = await waitForShell();
      const probe = (code) => win?.webContents.executeJavaScript(code, true).catch(() => false);
      const { failed } = await runSelfTest({ tabs, mounted, probe, rendererErrors, getWindow: () => win });
      app.exit(failed.length ? 1 : 0);
      return;
    }
    /*
     * `rd.autostart`: the window is built with `show: false`, so a sign-in boot that is meant to park
     * in the notification area never paints a frame at all — no flash of desktop takeover. If the tray
     * icon could not be created, parking is off: an app nobody can reach is worse than one that shows
     * itself once.
     */
    const park = LAUNCHED_AT_LOGIN && Boolean(store.get().settings.launchInTray) && tray.trayReady();
    if (park) console.log('[novus] oturum açma ile başladı; sistem tepsisinde bekliyor');
    else win.show();
    if (SHOT_FILE) await captureShot();
    if (SHOT_FILE || SELFTEST) app.exit(0);
  });
  win.on('closed', () => {
    win = null;
    tabs = null;
    tray.destroyTray();
  });

  if (process.argv.includes('--dev')) win.webContents.openDevTools({ mode: 'detach' });
}

app.whenReady().then(async () => {
  if (SCHEDULED_CLEAN && !SELFTEST) {
    // Headless weekly job: no window, no protocol handler — run and leave.
    const schedule = require('./schedule');
    schedule.runScheduled({ source: 'scheduled' })
      .then((result) => {
        /* 1.2.0: a security-finding notification needs a beat to reach the shell before exit. */
        const hold = result?.scan?.alerted ? 2000 : 0;
        if (hold) setTimeout(() => app.exit(result?.ok ? 0 : 1), hold);
        else app.exit(result?.ok ? 0 : 1);
      })
      .catch(() => app.exit(1));
    return;
  }
  handleNovusScheme();
  /* Store first: the menu and the tray are built from the dictionary, and the dictionary is
     chosen by the persisted `settings.lang`. */
  store.load();
  buildMenu();
  // Screenshot-only overrides; deliberately not saved so the user's real
  // preferences stay untouched by a visual check.
  for (const arg of SET_ARGS) {
    const [key, ...value] = arg.slice('--set='.length).split('=');
    if (key && value.length) store.data.settings[key] = value.join('=');
  }
  /*
    1.0.0 shot states. Both features live in machine state rather than in the preferences, so the
    picture seeds that state in memory exactly like `--set=` does for a setting. Nothing is written
    through the store, and `isQuiet()` keeps the strip's own save path shut for the whole run — a
    screenshot can therefore never cost the operator their real tabs or a real queued installer.
  */
  if (SHOT_UI === 'session') {
    store.data.session = {
      tabs: [
        { url: 'https://github.com/', title: 'GitHub' },
        { url: 'https://en.wikipedia.org/wiki/Microsoft_Windows', title: 'Microsoft Windows' },
        { url: 'https://store.steampowered.com/', title: 'Steam' },
      ],
      active: 1,
      window: { x: 220, y: 140, width: 1440, height: 900, maximized: false },
      at: Date.now(),
    };
  }
  if (SHOT_UI === 'updatequeued') {
    const [maj, min, pat] = String(app.getVersion()).split('.').map((part) => Number(part) || 0);
    const dir = path.join(os.tmpdir(), 'novus-shot');
    fs.mkdirSync(dir, { recursive: true });
    /* The card asks the disk whether the parked package is still there, so the picture needs a file
       that really exists. It is a placeholder, thrown away in `captureShot`'s finally. */
    shotPendingFile = path.join(dir, `Novus-Setup-${maj}.${min}.${pat + 1}.exe`);
    fs.writeFileSync(shotPendingFile, Buffer.from('MZ screenshot placeholder'));
    store.data.pendingInstall = { file: shotPendingFile, version: `${maj}.${min}.${pat + 1}`, at: Date.now() };
  }
  if (SHOT_UI === 'downloads') {
    /* 1.2.0: the panel reads the same history rows a real completion writes, seeded here in memory
       only — a shot never touches the operator's downloads folder or data file. */
    const now = Date.now();
    const shotRow = (id, filename, totalBytes, receivedBytes, state, extra = {}) => ({
      id,
      filename,
      url: `https://example.com/${filename}`,
      savePath: path.join(os.homedir(), 'Downloads', filename),
      mime: 'application/octet-stream',
      totalBytes,
      receivedBytes,
      state,
      paused: state === 'paused',
      canResume: state === 'paused',
      startedAt: now - 60000,
      endedAt: 0,
      speed: 0,
      ...extra,
    });
    store.data.downloads = [
      shotRow('dl-shot-progress', 'RTX-4070-surucu.exe', 713031680, 498073600, 'progressing', { startedAt: now - 30000, speed: 12582912 }),
      shotRow('dl-shot-paused', 'sistem-raporu.zip', 92274688, 35651584, 'paused', { startedAt: now - 45000 }),
      shotRow('dl-shot-done', 'novus-notes.pdf', 2411724, 2411724, 'completed', { startedAt: now - 120000, endedAt: now - 20000 }),
    ];
  }
  /*
    1.4.0 shot states: sansür listesi, günlük süre limiti ve notlar makine durumudur — hepsi
    yalnızca bellekte tohumlanır. `isQuiet()` sekme kaydını kapalı tutar, ama asıl söz burada:
    shot koşusu boyunca `store.save` diske hiçbir şey yazmaz, operatörün novus-data.json'ı bir
    ekran görüntüsünden etkilenmez.
  */
  if (SHOT_UI === 'censor' || SHOT_UI === 'censormenu' || SHOT_UI === 'censorcard' || SHOT_UI === 'notes') {
    const now = Date.now();
    const local = new Date();
    const day = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
    const rules = [
      { id: 'cn-shot-reddit', host: 'reddit.com', at: now - 1800e3 },
      { id: 'cn-shot-twitch', host: 'twitch.tv', at: now - 600e3 },
    ];
    /* Yalnızca perde çekimi açılan sekmenin adresini listeler; menü çekimi sansürlenmemiş
       bir sekme gerekir ki "Bu sekmeyi sansürle" satırı görünsün. */
    if (SHOT_UI === 'censor' || SHOT_UI === 'censorcard') rules.unshift({ id: 'cn-shot-example', host: 'example.com', at: now - 3600e3 });
    store.data.censor = {
      enabled: true,
      rules,
      budgets: { 'reddit.com': 15 },
      /* Bir günlük süre birikmiş gibi gösterilir: kart hem limiti hem kullanılan süreyi çizer. */
      usage: { day, seconds: { 'reddit.com': 620 } },
      pinHash: '',
      pinSalt: '',
    };
    store.data.notes = [
      { id: 'n-shot-1', text: 'Toplantı notu: teklif cuma gününe kadar', url: 'https://example.com/is/teklif', host: 'example.com', title: 'Example Domain', kind: 'tab', at: now - 40e3 },
      { id: 'n-shot-2', text: 'Kurulum adımları burada, sürüm 4.2', url: 'https://docs.oku.test/kurulum', host: 'oku.test', title: 'Kurulum rehberi', kind: 'link', at: now - 640e3 },
    ];
  }
  /* Shot modu tek yönlüdür: çekimin hiçbir adımı kalıcı bir tercih istemez. Tohumlar bellekte
     kaldığı için kapıyı burada kapatmak operatörün dosyasını her senaryoda korur. */
  if (SHOT_FILE) store.save = () => {};
  registerIpc({ getTabs: () => tabs, getWindow: () => win, refreshAppMenu: () => buildMenu(), setWindowFullScreen, harness: SELFTEST || Boolean(SHOT_FILE) || SCHEDULED_CLEAN, langGate: SHOT_UI === 'langgate' });

  // Game-profile watcher: idle unless an enabled profile exists (src/main/profiles.js).
  if (!SELFTEST) profiles.startWatcher();
  /* Reklam engelleyici (1.1.0): armed once on the shared session, because every embedded tab is created
     without its own partition — one listener covers the strip, the tear-off window and future tabs.
     The listener only reads compiled tables, so toggling the switch needs no re-registration. */
  adblock.attach();
  /* İndirme yöneticisi (1.2.0): tek will-download kancası bütün gömülü sekmeleri ve koparılan
     pencereleri kapsar; ilerleme aynı emit yolundan arayüze akar. */
  downloads.attach((channel, payload) => {
    if (!win || win.isDestroyed()) return;
    win.webContents.send(channel, payload);
  });
  createWindow();
  // Warm the browser cache so the first click does not wait on the registry.
  detectBrowsers().catch(() => {});

  if (SELFTEST) {
    // Never let a hung test keep the process alive (0.6.0 adds disk/GPU/schedule scans;
    // 1.3.0 adds registry/port scans and eight UI probes, so the cap moved to 10 minutes;
    // 1.5.0's 54 gated rows plus the weekly job's real 44–69 s run pushed the suite past that,
    // so the cap is 15 minutes).
    setTimeout(() => app.exit(2), 900000).unref();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

/* Every real exit path has to disarm close-to-tray first, otherwise the window's own
   'close' handler would hide it instead and the app would never leave. Torn-off windows
   are destroyed here so they cannot keep the process alive either.

   The session is written before `closeDetached()`, because that call sets `disposed` and every
   save path refuses to run afterwards — quitting with an X would otherwise lose the strip.
   `runPending` only spawns a queued installer (src/main/update.js); the body up to the spawn is
   synchronous, so the child is alive by the time the process starts coming apart. */
app.on('before-quit', () => {
  tray.markQuitting();
  /* A slider drag writes on a debounce; quitting inside that window must not lose the level. */
  audio.flush();
  if (win && !win.isDestroyed()) tabs?.saveSessionNow({ ...win.getBounds(), maximized: win.isMaximized() });
  else tabs?.saveSessionNow();
  tabs?.closeDetached();
  update.runPending();
  tray.destroyTray();
});
