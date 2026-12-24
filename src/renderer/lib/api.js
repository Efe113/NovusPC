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
    engines: namespace(['reset', 'upsert', 'remove', 'setAdult']),
    tabs: Object.assign(namespace(['create', 'activate', 'duplicate', 'reorder', 'close', 'setPinned', 'setMuted', 'sleepTab', 'navigate', 'back', 'forward', 'reload', 'stop', 'zoom', 'setBounds', 'detach', 'reattach', 'list', 'clearSession', 'sendToBrowser', 'detachToWindow', 'reattachToMain', 'toggleDetach', 'find', 'stopFind', 'reopenClosed', 'censorTab', 'uncensorTab', 'createPrivate']), {
      onChanged: () => () => {},
      onError: () => () => {},
      onFound: () => () => {},
      /* Sansür olayı (1.4.0): köprü yoksa yalnızca dinleyicinin kendisi yok sayılır. */
      onCensored: () => () => {},
    }),
    /* Göz atma geçmişi (1.3.0). Köprü yoksa `list` reddedilir ve panel boş kalır. */
    history: namespace(['list', 'remove', 'clear']),
    /* Çalışma alanları (1.3.0). Köprü yoksa `list` reddedilir ve panel boş kalır. */
    workspaces: namespace(['list', 'save', 'apply', 'remove']),
    /* Sansür sistemi (1.4.0). Köprü yoksa kart `status` reddedilince kendi boş biçimini çizer. */
    censor: namespace(['status', 'add', 'remove', 'clear', 'setEnabled', 'setPin', 'clearPin', 'unlock', 'lock', 'setBudget']),
    /* Notlar (1.4.0). */
    notes: namespace(['list', 'add', 'update', 'remove', 'clear']),
    /* Tarayıcı paketi (1.4.0): dışa/içe aktarma. */
    pack: namespace(['export', 'import']),
    boost: namespace(['junk', 'startup', 'stats', 'readout', 'panel']),
    /* Onar sayfası (1.1.0). A rejected `list` is enough for the stub: the page falls back to the
       catalogue shape it renders empty, so a missing bridge never takes the shell down. */
    repair: namespace(['list', 'stats', 'run', 'runSafe', 'history', 'clearHistory']),
    /* Güvenlik taraması (1.1.0). Köprü yoksa kart `status` reddedilince kendi boş biçimini kullanır;
       tek gereken şey tarama düğmesinin hata mesajıyla durmasıdır. */
    security: Object.assign(namespace(['layers', 'status', 'scan', 'history', 'clearHistory', 'ignore', 'unignore', 'clearIgnored', 'importHashes', 'clearHashes']), { onProgress: () => () => {} }),
    /* Defender hızlı tarama (1.3.0). Köprü yoksa `quickScan` reddedilir ve düğme hata toast'ı gösterir. */
    defender: namespace(['quickScan']),
    startup: namespace(['list', 'toggle']),
    procs: namespace(['list', 'priority', 'kill', 'setToggle']),
    apps: namespace(['scan', 'open', 'games']),
    /* Kurulu uygulamalar (1.3.0). Köprü yoksa `list` reddedilir ve kart boş kalır. */
    installed: namespace(['list', 'uninstall']),
    /* Bağlantı noktaları (1.3.0). Köprü yoksa `list` reddedilir ve kart boş kalır. */
    ports: namespace(['list']),
    /* Disk haritası (1.1.0). Without a bridge the page keeps the drive list from the data snapshot and
       every analysis card shows its own "run it again" error, so nothing needs to succeed. */
    disk: Object.assign(namespace(['drives', 'scan', 'pick', 'health', 'types', 'largest', 'duplicates', 'empty', 'recent', 'hogs', 'users', 'snapshots', 'diff', 'clearSnapshots', 'export']), { onProgress: () => () => {} }),
    gpu: namespace(['detect', 'online']),
    profiles: namespace(['list', 'save', 'remove', 'apply', 'status', 'detect']),
    net: namespace(['ping', 'trace']),
    backup: namespace(['export', 'import', 'diff']),
    /* Tasarım Stüdyosu profilleri (1.2.0). Köprü yoksa `presets` reddedilir ve profil satırı çizilmez. */
    design: namespace(['presets', 'export', 'import']),
    report: namespace(['export', 'auto']),
    /* Reklam engelleyici (1.1.0). A rejected `status` is enough here: the card falls back to the
       counters that already came with the data snapshot, so it still paints without a bridge. */
    adblock: namespace(['status', 'top', 'setEnabled', 'reset', 'addRule', 'removeRule', 'importList', 'removeList', 'refreshLists', 'test', 'allowHost', 'unallowHost']),
    /* Ses yükseltici (1.1.0). `status` is enough to fail for the stub: both surfaces fall back to the
       levels that came with the data snapshot, so the toolbar and the card still paint without a bridge. */
    audio: namespace(['status', 'setEnabled', 'setMaster', 'setTab', 'resetTab', 'resetAll', 'forgetHost', 'read', 'recheck']),
    /* İndirme yöneticisi (1.2.0). Köprü yoksa `list` reddedilir ve panel boş kalır; iki olay
       dinleyicisi de sessiz bir temizleme işlevi döndürür. */
    downloads: Object.assign(namespace(['list', 'pause', 'resume', 'cancel', 'remove', 'clear', 'open', 'reveal']), {
      onChanged: () => () => {},
      onDone: () => () => {},
    }),
    tray: namespace(['status', 'hide']),
    win: Object.assign(namespace(['setFullscreen', 'isFullscreen', 'fullscreenBox']), { onFullscreen: () => () => {} }),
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
