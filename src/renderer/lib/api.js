/**
 * Renderer-side handle on the preload bridge.
 *
 * The bridge is `window.novus` (src/preload). If it is ever missing — a stale
 * build, or the renderer opened in a plain browser — the stub keeps the UI
 * mounted so the developer sees a banner instead of a white screen.
 */

const STUB_MESSAGE = 'novus bridge missing';

const asyncStub = () => Promise.reject(new Error(STUB_MESSAGE));

function buildStub() {
  const namespace = (methods) => Object.fromEntries(methods.map((name) => [name, asyncStub]));
  return {
    stubbed: true,
    data: { get: () => Promise.resolve({ links: [], engines: [], settings: {} }) },
    settings: namespace(['set']),
    browsers: namespace(['list', 'rescan']),
    links: namespace(['add', 'update', 'remove', 'favorite', 'reorder', 'open', 'openIn', 'groups']),
    search: namespace(['run', 'preview']),
    engines: namespace(['reset', 'upsert', 'remove']),
    tabs: Object.assign(namespace(['create', 'activate', 'duplicate', 'reorder', 'close', 'navigate', 'back', 'forward', 'reload', 'stop', 'zoom', 'setBounds', 'detach', 'reattach', 'list', 'clearSession', 'sendToBrowser', 'detachToWindow', 'reattachToMain', 'toggleDetach']), {
      onChanged: () => () => {},
      onError: () => () => {},
    }),
    boost: namespace(['junk', 'startup', 'stats', 'readout']),
    startup: namespace(['list', 'toggle']),
    procs: namespace(['list', 'priority', 'kill', 'setToggle']),
    apps: namespace(['scan', 'open', 'games']),
    disk: namespace(['drives', 'scan', 'pick', 'health']),
    gpu: namespace(['detect', 'online']),
    profiles: namespace(['list', 'save', 'remove', 'apply', 'status', 'detect']),
    net: namespace(['ping', 'trace']),
    backup: namespace(['export', 'import']),
    report: namespace(['export', 'auto']),
    tray: namespace(['status', 'hide']),
    win: Object.assign(namespace(['setFullscreen', 'isFullscreen']), { onFullscreen: () => () => {} }),
    schedule: namespace(['status', 'install', 'remove', 'runNow']),
    cleaner: Object.assign(namespace(['clean', 'elevate', 'history']), { onProgress: () => () => {} }),
    stream: namespace(['status', 'rescan', 'launch', 'focus', 'restart', 'checkUpdate', 'reveal', 'openChannel']),
    /* App updates (0.9.0). Without a bridge the card shows its "source not set" state rather
       than throwing, so a rejected `check` is enough and no progress listener exists.
       `pending` / `cancelQueue` / `quitAndInstall` are the 1.0.0 install-on-quit flow. */
    update: Object.assign(namespace(['status', 'check', 'download', 'stop', 'install', 'pending', 'cancelQueue', 'quitAndInstall', 'reveal']), { onProgress: () => () => {} }),
    sys: namespace(['openExternal', 'openUrl', 'revealPath', 'setAutostart', 'autostart', 'pickFile', 'pickFolder', 'info']),
    onMenu: () => () => {},
  };
}

export const api = window.novus ?? window.pc ?? buildStub();
export const bridgeMissing = Boolean(api?.stubbed);
