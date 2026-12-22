'use strict';

/**
 * System tray (0.8.0). Closing the window parks Novus in the notification area instead
 * of killing the embedded tabs, and the tray menu carries the three actions that would
 * otherwise need a window first: performance boost, a new tab, a system report.
 *
 * Two design rules make this testable from `--selftest`:
 *   · the menu comes from a plain template function, so a test can read every entry and
 *     invoke its click handler without a visible tray existing, and
 *   · the close-to-tray decision is a pure predicate (`shouldHideOnClose`), so the
 *     "quit silently destroys everything" escape hatch is asserted, not assumed.
 */

const fs = require('node:fs');
const path = require('node:path');
const { Tray, Menu, nativeImage, Notification, shell, app } = require('electron');
const store = require('./store');
const report = require('./report');
const lang = require('./lang');

/* Once per session, then at most every 7 days: the park hint must inform, not nag. */
const HINT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

let tray = null;
let deps = { getWindow: () => null, getTabs: () => null };
let quitting = false;
let hintedThisSession = false;

function isQuitting() {
  return quitting;
}

/** Any real exit path (menu, tray, `before-quit`) has to disarm close-to-tray first. */
function markQuitting() {
  quitting = true;
}

/**
 * Pure: the window may only be hidden when the user asked for it, a tray is actually
 * there to catch the app, and this is not an intentional quit.
 */
function shouldHideOnClose({ quitting: leaving = false, trayReady = false, setting = false } = {}) {
  return Boolean(setting) && Boolean(trayReady) && !leaving;
}

function closeToTrayEnabled() {
  return store.get().settings.closeToTray !== false;
}

function trayReady() {
  return Boolean(tray) && !tray.isDestroyed();
}

/** The 16px tray glyph; falls back to the logo and finally to an empty image. */
function trayIcon() {
  for (const candidate of [
    path.join(__dirname, '..', '..', 'build', 'icon-16.png'),
    path.join(__dirname, '..', '..', 'build', 'icon-32.png'),
    path.join(__dirname, '..', '..', 'build', 'icon.png'),
    path.join(__dirname, '..', '..', 'assets', 'novus-logo.png'),
  ]) {
    if (!fs.existsSync(candidate)) continue;
    const image = nativeImage.createFromPath(candidate);
    if (image.isEmpty()) continue;
    return image.resize({ width: 16, height: 16 });
  }
  return nativeImage.createEmpty();
}

/**
 * @param {object} handlers click handlers + the current `keepEnabled` checkbox state
 * @returns {object[]} Menu template rows (ids are stable so tests can look them up)
 *
 * Labels come from the interface dictionary (0.9.0), so the tray speaks the same language
 * as the window; `applyMenu` is re-run whenever `settings.lang` changes.
 */
function menuTemplate(handlers = {}) {
  return [
    { id: 'open', label: lang.t('tray.open'), click: () => handlers.onOpen?.() },
    { type: 'separator' },
    { id: 'boost', label: lang.t('tray.boost'), click: () => handlers.onBoost?.() },
    { id: 'tab', label: lang.t('tray.newTab'), click: () => handlers.onNewTab?.() },
    { id: 'report', label: lang.t('tray.report'), click: () => handlers.onReport?.() },
    { type: 'separator' },
    {
      id: 'keep',
      label: lang.t('tray.keep'),
      type: 'checkbox',
      checked: Boolean(handlers.keepEnabled),
      click: () => handlers.onToggleKeep?.(),
    },
    { id: 'quit', label: lang.t('tray.quit'), click: () => handlers.onQuit?.() },
  ];
}

function buildMenu(handlers) {
  // `id` is test bookkeeping, `click` has to survive onto the real MenuItem.
  return Menu.buildFromTemplate(menuTemplate(handlers).map(({ id, click, ...row }) => ({
    ...row,
    click: () => { try { click?.(); } catch { /* a tray action must never crash main */ } },
  })));
}

function notify(title, body, onClick) {
  try {
    const note = new Notification({ title, body, silent: false });
    if (onClick) note.on('click', onClick);
    note.show();
    return true;
  } catch {
    return false;
  }
}

function showWindow(win) {
  if (!win || win.isDestroyed()) return false;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return true;
}

/** Tell the shell to move; the same `menu:invoke` channel the native menu already uses. */
function sendToShell(win, channel, args = {}) {
  if (!win || win.isDestroyed()) return;
  win.webContents.send('menu:invoke', { channel, args });
}

/**
 * Silent report into `userData/reports` (no dialog), announced with a notification that
 * opens the folder when clicked. Shared by the tray shortcut and the weekly job.
 */
async function autoReport() {
  const res = await report.autoExport();
  if (res.error) {
    notify(lang.t('tray.reportFailed'), res.error);
    return res;
  }
  notify(lang.t('tray.reportReady'), path.basename(res.file), () => {
    try { shell.showItemInFolder(res.file); } catch { /* ignore */ }
  });
  return res;
}

/**
 * Reads the current settings and re-arms the context menu. Kept separate from
 * `createTray` so Ayarlar can refresh the checkbox without a second tray.
 */
function applyMenu() {
  if (!trayReady()) return;
  const { getWindow, getTabs } = deps;
  tray.setToolTip(lang.t('tray.tooltip'));
  tray.setContextMenu(buildMenu({
    keepEnabled: closeToTrayEnabled(),
    onOpen: () => showWindow(getWindow()),
    onBoost: () => {
      const win = getWindow();
      showWindow(win);
      sendToShell(win, 'menu:navigate', { page: 'boost' });
    },
    onNewTab: () => {
      const win = getWindow();
      showWindow(win);
      const home = store.get().settings.tabHome || 'about:blank';
      const created = getTabs()?.createTab(home);
      if (created?.error) notify(lang.t('tray.tabFailed'), created.error);
      sendToShell(win, 'menu:navigate', { page: 'browser' });
    },
    onReport: () => { autoReport(); },
    onToggleKeep: () => {
      store.setSettings({ closeToTray: !closeToTrayEnabled() });
      applyMenu();
    },
    onQuit: () => {
      markQuitting();
      app.quit();
    },
  }));
}

/**
 * @param {{getWindow: () => import('electron').BrowserWindow, getTabs: () => object}} d
 * @returns {import('electron').Tray|null}
 */
function createTray(d = {}) {
  if (trayReady()) return tray;
  deps = { getWindow: d.getWindow ?? (() => null), getTabs: d.getTabs ?? (() => null) };
  try {
    tray = new Tray(trayIcon());
  } catch {
    tray = null;
    return null;
  }
  applyMenu();
  // Windows: a single click should be enough to bring Novus back.
  tray.on('click', () => showWindow(deps.getWindow()));
  tray.on('double-click', () => showWindow(deps.getWindow()));
  return tray;
}

/** Re-reads the checkbox after the setting changed somewhere else (Ayarlar sayfası). */
function refreshTrayMenu() {
  if (!trayReady()) return false;
  applyMenu();
  return true;
}

function destroyTray() {
  if (!tray) return;
  try {
    tray.destroy();
  } catch { /* already gone */ }
  tray = null;
  deps = { getWindow: () => null, getTabs: () => null };
}

/**
 * Close → tray. `bypass` keeps the screenshot/self-test harness able to close a window
 * for real, which otherwise would leave the process alive with nothing to look at.
 */
function attachCloseToTray(win, { bypass = () => false } = {}) {
  if (!win) return;
  win.on('close', (event) => {
    if (bypass()) return;
    if (!shouldHideOnClose({
      quitting,
      trayReady: trayReady(),
      setting: closeToTrayEnabled(),
    })) {
      markQuitting();
      return;
    }
    event.preventDefault();
    win.hide();
    const last = Number(store.get().trayHintAt ?? 0);
    if (hintedThisSession || (last && Date.now() - last < HINT_COOLDOWN_MS)) return;
    hintedThisSession = true;
    store.update((doc) => { doc.trayHintAt = Date.now(); });
    notify(lang.t('tray.hintTitle'), lang.t('tray.hintBody'), () => showWindow(win));
  });
}

function status() {
  return {
    ready: trayReady(),
    closeToTray: closeToTrayEnabled(),
    reportsDir: report.reportRoot(),
    reportKeep: report.REPORT_KEEP,
    hintCooldownDays: Math.round(HINT_COOLDOWN_MS / 86400000),
  };
}

/** Used by Ayarlar → "Şimdi tepsiye küçült". Refuses without a tray so the window cannot vanish. */
function hideToTray(win) {
  if (!trayReady()) return { error: lang.t('tray.noTray') };
  if (!win || win.isDestroyed()) return { error: lang.t('tray.noWindow') };
  win.hide();
  return { ok: true };
}

module.exports = {
  HINT_COOLDOWN_MS,
  autoReport,
  attachCloseToTray,
  buildMenu,
  closeToTrayEnabled,
  createTray,
  destroyTray,
  hideToTray,
  isQuitting,
  markQuitting,
  menuTemplate,
  notify,
  refreshTrayMenu,
  shouldHideOnClose,
  showWindow,
  status,
  trayIcon,
  trayReady,
};
