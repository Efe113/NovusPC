'use strict';

/** Sandboxed bridge: the renderer only ever sees these named methods. */

const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

const bridge = {
  data: {
    get: () => ipcRenderer.invoke('data:get'),
  },

  settings: {
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
  },

  browsers: {
    list: () => ipcRenderer.invoke('browsers:list'),
    rescan: () => ipcRenderer.invoke('browsers:rescan'),
  },

  links: {
    add: (payload) => ipcRenderer.invoke('links:add', payload),
    update: (id, patch) => ipcRenderer.invoke('links:update', { id, patch }),
    remove: (id) => ipcRenderer.invoke('links:remove', { id }),
    favorite: (id) => ipcRenderer.invoke('links:favorite', { id }),
    reorder: (ids) => ipcRenderer.invoke('links:reorder', { ids }),
    open: (payload) => ipcRenderer.invoke('links:open', payload),
    openIn: (id, browserId) => ipcRenderer.invoke('links:openIn', { id, browserId }),
    groups: () => ipcRenderer.invoke('links:groups'),
  },

  search: {
    run: (payload) => ipcRenderer.invoke('search:run', payload),
    preview: (query, engineIds, options) => ipcRenderer.invoke('search:preview', { query, engineIds, ...(options ?? {}) }),
  },

  engines: {
    reset: () => ipcRenderer.invoke('engines:reset'),
    upsert: (engine) => ipcRenderer.invoke('engines:upsert', engine),
    remove: (id) => ipcRenderer.invoke('engines:remove', { id }),
    /* +18 kapısı (1.4.5): açmak `confirm: true` ister, gizlemek her zaman serbesttir. */
    setAdult: (on, confirm) => ipcRenderer.invoke('engines:adult', { on, confirm }),
  },

  tabs: {
    /* 1.1.0: `options` ({ title, activate }) reaches the tab manager now, so a tab opened for a
       specific address really opens that address — and can be opened in the background. */
    create: (url, options) => ipcRenderer.invoke('tabs:create', { url, options }),
    activate: (id) => ipcRenderer.invoke('tabs:activate', { id }),
    duplicate: (id) => ipcRenderer.invoke('tabs:duplicate', { id }),
    reorder: (ids) => ipcRenderer.invoke('tabs:reorder', { ids }),
    close: (id) => ipcRenderer.invoke('tabs:close', { id }),
    /* 1.2.0: sabit sekme (şeridin solunda, kazayla kapanmaz) ve sekme başına sessize alma. */
    setPinned: (id, pinned) => ipcRenderer.invoke('tabs:setPinned', { id, pinned }),
    setMuted: (id, muted) => ipcRenderer.invoke('tabs:setMuted', { id, muted }),
    /* 1.3.0: boşta kalan ya da elle seçilen arka plan sekmesini uyutur. */
    sleepTab: (id) => ipcRenderer.invoke('tabs:sleep', { id }),
    navigate: (url, id) => ipcRenderer.invoke('tabs:navigate', { url, id }),
    back: () => ipcRenderer.invoke('tabs:back'),
    forward: () => ipcRenderer.invoke('tabs:forward'),
    reload: () => ipcRenderer.invoke('tabs:reload'),
    stop: () => ipcRenderer.invoke('tabs:stop'),
    zoom: (direction) => ipcRenderer.invoke('tabs:zoom', { direction }),
    setBounds: (bounds) => ipcRenderer.invoke('tabs:bounds', bounds),
    detach: () => ipcRenderer.invoke('tabs:detach'),
    reattach: () => ipcRenderer.invoke('tabs:reattach'),
    list: () => ipcRenderer.invoke('tabs:list'),
    /* 1.0.0: kaydedilmiş sekme oturumunu sil (Ayarlar → Sekme oturumu). */
    clearSession: () => ipcRenderer.invoke('tabs:clearSession'),
    sendToBrowser: (id, browserId) => ipcRenderer.invoke('tabs:sendToBrowser', { id, browserId }),
    /* 0.8.0 tab tearing: `point` is where the drop happened, so the new window opens on
       that monitor instead of always on the primary one. */
    detachToWindow: (id, point) => ipcRenderer.invoke('tabs:detachToWindow', { id, point }),
    reattachToMain: (id) => ipcRenderer.invoke('tabs:reattachToMain', { id }),
    /* 0.9.0: the keyboard-only tear-off path (Ctrl+Shift+D). */
    toggleDetach: () => ipcRenderer.invoke('tabs:toggleDetach'),
    /* 1.2.0: Ctrl+F bul çubuğu. `find` taze oturum için `options.fresh`, adım için `forward` alır;
       eşleşme sayısı `onFound` olayından gelir. */
    find: (id, text, options) => ipcRenderer.invoke('tabs:find', { id, text, options }),
    stopFind: (action) => ipcRenderer.invoke('tabs:stopFind', { action }),
    /* 1.3.0: Ctrl+Shift+T son kapanan sekmeyi geri açar. */
    reopenClosed: () => ipcRenderer.invoke('tabs:reopenClosed'),
    /* 1.4.0: sekmeyi sansürle / sansürünü kaldır. Adres arayüzde olmadığı için yalnızca id gider. */
    censorTab: (id) => ipcRenderer.invoke('tabs:censor', { id }),
    uncensorTab: (id, pin) => ipcRenderer.invoke('tabs:uncensor', { id, pin }),
    /* 1.4.0: gizli sekme — geçmişe, kapanan sekme yığına ve oturuma yazmaz. */
    createPrivate: (url) => ipcRenderer.invoke('tabs:create', { url, options: { private: true, activate: true } }),
    onFound: on('tabs:found'),
    onChanged: on('tabs:changed'),
    onError: on('tabs:error'),
    /* 1.4.0: süre limiti ya da kural bir sekmeyi kapattığında gelir (bildirim satırı için). */
    onCensored: on('tabs:censored'),
  },

  /** Göz atma geçmişi (1.3.0): kayıtları süzerek listele, tek satırı kaldır, hepsini sil. */
  history: {
    list: (query) => ipcRenderer.invoke('history:list', { query }),
    remove: (id) => ipcRenderer.invoke('history:remove', { id }),
    clear: () => ipcRenderer.invoke('history:clear'),
  },

  /** Çalışma alanları (1.3.0): adlandırılmış sekme kümelerini listele, kaydet, uygula, sil. */
  workspaces: {
    list: () => ipcRenderer.invoke('workspaces:list'),
    save: (name) => ipcRenderer.invoke('workspaces:save', { name }),
    apply: (id, mode) => ipcRenderer.invoke('workspaces:apply', { id, mode }),
    remove: (id) => ipcRenderer.invoke('workspaces:remove', { id }),
  },

  /**
   * Sansür sistemi (1.4.0): liste, günlük süre limiti ve PIN kapısı. Kısıtlama eklemek serbest,
   * kaldırmak `pin` ister (PIN kurulmuşsa).
   */
  censor: {
    status: () => ipcRenderer.invoke('censor:status'),
    add: (url) => ipcRenderer.invoke('censor:add', { url }),
    remove: (id, pin) => ipcRenderer.invoke('censor:remove', { id, pin }),
    clear: (pin) => ipcRenderer.invoke('censor:clear', { pin, confirm: true }),
    setEnabled: (value, pin) => ipcRenderer.invoke('censor:setEnabled', { value, pin }),
    setPin: (pin, old) => ipcRenderer.invoke('censor:setPin', { pin, old }),
    clearPin: (pin) => ipcRenderer.invoke('censor:clearPin', { pin }),
    unlock: (pin) => ipcRenderer.invoke('censor:unlock', { pin }),
    lock: () => ipcRenderer.invoke('censor:lock'),
    setBudget: (host, minutes, pin) => ipcRenderer.invoke('censor:setBudget', { host, minutes, pin }),
  },

  /** Notlar (1.4.0): sekmeye ya da bağlantıya iliştirilen kısa metinler. */
  notes: {
    list: (query, host) => ipcRenderer.invoke('notes:list', { query, host }),
    add: (payload) => ipcRenderer.invoke('notes:add', payload),
    update: (id, text) => ipcRenderer.invoke('notes:update', { id, text }),
    remove: (id) => ipcRenderer.invoke('notes:remove', { id }),
    clear: () => ipcRenderer.invoke('notes:clear'),
  },

  /** Tarayıcı paketi (1.4.0): çalışma alanları + sansür listesi + notlar tek JSON dosyası. */
  pack: {
    export: (file) => ipcRenderer.invoke('pack:export', { file }),
    import: (file) => ipcRenderer.invoke('pack:import', { file }),
  },

  boost: {
    junk: () => ipcRenderer.invoke('boost:junk'),
    startup: () => ipcRenderer.invoke('boost:startup'),
    stats: () => ipcRenderer.invoke('boost:stats'),
    readout: () => ipcRenderer.invoke('boost:readout'),
    /* 1.1.0 (item 7): salt bilgi panelinin tek çağrısı. */
    panel: () => ipcRenderer.invoke('boost:panel'),
  },

  /** Onar sayfası (1.1.0): katalog, tek onarım, güvenli toplu çalıştırma ve sonuç günlüğü. */
  repair: {
    list: () => ipcRenderer.invoke('repair:list'),
    stats: () => ipcRenderer.invoke('repair:stats'),
    run: (id, options = {}) => ipcRenderer.invoke('repair:run', { id, ...options }),
    runSafe: (confirm) => ipcRenderer.invoke('repair:runSafe', { confirm }),
    history: () => ipcRenderer.invoke('repair:history'),
    clearHistory: () => ipcRenderer.invoke('repair:clearHistory'),
  },

  /**
   * Güvenlik taraması (1.1.0): katman listesi, tarama, günlük ve kişiye ait imza listeleri.
   * Yalnızca katman id'leri gönderilir; bulunan dosya yolları geriye sadece gösterim için gelir.
   */
  security: {
    layers: () => ipcRenderer.invoke('security:layers'),
    status: () => ipcRenderer.invoke('security:status'),
    scan: (options = {}) => ipcRenderer.invoke('security:scan', options),
    history: () => ipcRenderer.invoke('security:history'),
    clearHistory: () => ipcRenderer.invoke('security:clearHistory'),
    ignore: (signature) => ipcRenderer.invoke('security:ignore', { signature }),
    unignore: (signature) => ipcRenderer.invoke('security:unignore', { signature }),
    clearIgnored: () => ipcRenderer.invoke('security:clearIgnored'),
    importHashes: (text) => ipcRenderer.invoke('security:importHashes', { text }),
    clearHashes: () => ipcRenderer.invoke('security:clearHashes'),
    onProgress: on('security:progress'),
  },

  /** Defender hızlı tarama (1.3.0): güvenlik kartındaki düğme; sonuç tarama geçmişine düşer. */
  defender: {
    quickScan: (confirm) => ipcRenderer.invoke('defender:quickScan', { confirm }),
  },

  /** Başlangıç yöneticisi: listele, devre dışı bırak / geri aç (yedekli). */
  startup: {
    list: () => ipcRenderer.invoke('startup:list'),
    toggle: (id, enabled) => ipcRenderer.invoke('startup:toggle', { id, enabled }),
  },

  /** Süreç yöneticisi + oyun hızlandırma anahtarları. */
  procs: {
    list: () => ipcRenderer.invoke('procs:list'),
    priority: (pid, level) => ipcRenderer.invoke('procs:priority', { pid, level }),
    kill: (pid, confirm) => ipcRenderer.invoke('procs:kill', { pid, confirm }),
    setToggle: (key, value, confirm) => ipcRenderer.invoke('procs:setToggle', { key, value, confirm }),
  },

  /** Uygulama ve oyun başlatıcı (Başlat menüsü + Steam). */
  apps: {
    scan: (force = false) => ipcRenderer.invoke('apps:scan', { force: Boolean(force) }),
    open: (id) => ipcRenderer.invoke('apps:open', { id }),
    games: () => ipcRenderer.invoke('apps:games'),
  },

  /** Kurulu uygulamalar (1.3.0): kayıt defteri Uninstall listesi ve onaylı kaldırma. */
  installed: {
    list: (force = false) => ipcRenderer.invoke('installed:list', { force: Boolean(force) }),
    uninstall: (id, confirm) => ipcRenderer.invoke('installed:uninstall', { id, confirm }),
  },

  /** Açık bağlantı noktaları (1.3.0): dinlenen ve kurulu TCP/UDP uçları. Süreç kapatma `procs.kill` ile. */
  ports: {
    list: () => ipcRenderer.invoke('ports:list'),
  },

  /** Disk alanı haritası (0.6.0) — 1.1.0'da yeniden tasarlandı: akışlı tarama, on yeni analiz,
   *  anlık görüntü farkı ve dışa aktarma. Yalnızca adlandırılmış çağrılar; yol yazma yok. */
  disk: {
    drives: () => ipcRenderer.invoke('disk:drives'),
    scan: (path, options = {}) => ipcRenderer.invoke('disk:scan', { path, ...options }),
    pick: () => ipcRenderer.invoke('disk:pick'),
    health: () => ipcRenderer.invoke('disk:health'),
    types: (options = {}) => ipcRenderer.invoke('disk:types', options),
    largest: (options = {}) => ipcRenderer.invoke('disk:largest', options),
    duplicates: (options = {}) => ipcRenderer.invoke('disk:duplicates', options),
    empty: (options = {}) => ipcRenderer.invoke('disk:empty', options),
    recent: (options = {}) => ipcRenderer.invoke('disk:recent', options),
    hogs: (options = {}) => ipcRenderer.invoke('disk:hogs', options),
    users: (options = {}) => ipcRenderer.invoke('disk:users', options),
    snapshots: () => ipcRenderer.invoke('disk:snapshots'),
    diff: (scan) => ipcRenderer.invoke('disk:diff', { scan }),
    clearSnapshots: () => ipcRenderer.invoke('disk:clearSnapshots'),
    export: (scan, format) => ipcRenderer.invoke('disk:export', { scan, format }),
    onProgress: on('disk:progress'),
  },

  /** Grafik sürücüsü algılama (0.6.0) + çevrimiçi denetim (0.7.0). */
  gpu: {
    detect: () => ipcRenderer.invoke('gpu:detect'),
    online: (card) => ipcRenderer.invoke('gpu:online', { gpu: card }),
  },

  /** Oyun profilleri (0.6.0): kural kaydet, listele, şimdi uygula; 0.7.0 otomatik algılama. */
  profiles: {
    list: () => ipcRenderer.invoke('profiles:list'),
    save: (profile) => ipcRenderer.invoke('profiles:save', { profile }),
    remove: (id) => ipcRenderer.invoke('profiles:remove', { id }),
    apply: (id, confirm) => ipcRenderer.invoke('profiles:apply', { id, confirm }),
    status: () => ipcRenderer.invoke('profiles:status'),
    detect: () => ipcRenderer.invoke('profiles:detect'),
  },

  /** Ağ teşhisi + donanım sağlığı (0.7.0). */
  net: {
    ping: (host, count) => ipcRenderer.invoke('net:ping', { host, count }),
    trace: (host, maxHops) => ipcRenderer.invoke('net:trace', { host, maxHops }),
  },

  /** Yedek taşıma ve sistem raporu (0.7.0). */
  backup: {
    export: (file) => ipcRenderer.invoke('backup:export', { file }),
    import: (file) => ipcRenderer.invoke('backup:import', { file }),
    /* 1.1.0 `rd.backupDiff`: iki yedeği veya yedek ↔ canlı profil farkını okur. */
    diff: (payload = {}) => ipcRenderer.invoke('backup:diff', payload),
  },

  /** Tasarım Stüdyosu profilleri (1.2.0): hazır profiller ve JSON profile dışa/içe aktarma. */
  design: {
    presets: () => ipcRenderer.invoke('design:presets'),
    export: (file) => ipcRenderer.invoke('design:export', { file }),
    import: (file) => ipcRenderer.invoke('design:import', { file }),
  },

  report: {
    export: (file) => ipcRenderer.invoke('report:export', { file }),
    /* Silent weekly-style export into userData/reports (0.8.0). */
    auto: () => ipcRenderer.invoke('report:auto'),
  },

  /* Yerleşik reklam engelleyici (1.1.0): sayaç, anahtar, elle kural ve liste içe aktarma. */
  adblock: {
    status: () => ipcRenderer.invoke('adblock:status'),
    top: () => ipcRenderer.invoke('adblock:top'),
    setEnabled: (on) => ipcRenderer.invoke('adblock:setEnabled', { on }),
    reset: () => ipcRenderer.invoke('adblock:reset'),
    addRule: (rule) => ipcRenderer.invoke('adblock:addRule', { rule }),
    removeRule: (rule) => ipcRenderer.invoke('adblock:removeRule', { rule }),
    importList: (file) => ipcRenderer.invoke('adblock:importList', { file }),
    removeList: (file) => ipcRenderer.invoke('adblock:removeList', { file }),
    refreshLists: () => ipcRenderer.invoke('adblock:refreshLists'),
    test: (url, pageUrl) => ipcRenderer.invoke('adblock:test', { url, pageUrl }),
    /* Reklam engelleyici 2.0 (1.2.0): site başına izin listesi; tarayıcı araç çubuğu kullanır. */
    allowHost: (host) => ipcRenderer.invoke('adblock:allowHost', { host }),
    unallowHost: (host) => ipcRenderer.invoke('adblock:unallowHost', { host }),
  },

  /* Yerleşik ses yükseltici (1.1.0): genel anahtar, genel seviye ve sekme başına seviye. */
  audio: {
    status: () => ipcRenderer.invoke('audio:status'),
    setEnabled: (on) => ipcRenderer.invoke('audio:setEnabled', { on }),
    setMaster: (value) => ipcRenderer.invoke('audio:setMaster', { value }),
    setTab: (id, value) => ipcRenderer.invoke('audio:setTab', { id, value }),
    resetTab: (id) => ipcRenderer.invoke('audio:resetTab', { id }),
    resetAll: () => ipcRenderer.invoke('audio:resetAll'),
    forgetHost: (host) => ipcRenderer.invoke('audio:forgetHost', { host }),
    read: (id) => ipcRenderer.invoke('audio:read', { id }),
    recheck: () => ipcRenderer.invoke('audio:recheck'),
  },

  /* İndirme yöneticisi (1.2.0): liste, duraklat/sürdür/iptal, aç/göster ve geçmişi temizle.
     İlerleme `downloads:changed`, bitiş `downloads:done` kanalından gelir. */
  downloads: {
    list: () => ipcRenderer.invoke('downloads:list'),
    pause: (id) => ipcRenderer.invoke('downloads:pause', { id }),
    resume: (id) => ipcRenderer.invoke('downloads:resume', { id }),
    cancel: (id) => ipcRenderer.invoke('downloads:cancel', { id }),
    remove: (id) => ipcRenderer.invoke('downloads:remove', { id }),
    clear: () => ipcRenderer.invoke('downloads:clear'),
    open: (id) => ipcRenderer.invoke('downloads:open', { id }),
    reveal: (id) => ipcRenderer.invoke('downloads:reveal', { id }),
    onChanged: on('downloads:changed'),
    onDone: on('downloads:done'),
  },

  /** Sistem tepsisi (0.8.0): tepside bekleme ayarı ve pencereyi tepsiye küçültme. */
  tray: {
    status: () => ipcRenderer.invoke('tray:status'),
    hide: () => ipcRenderer.invoke('tray:hide'),
  },

  /** Pencere durumu: tarayıcı tam ekranı (0.7.0). 1.1.0: `fullscreenBox` is the rectangle an
      exit returns to, so the UI can state it instead of guessing. */
  win: {
    setFullscreen: (on) => ipcRenderer.invoke('window:fullscreen', { on }),
    isFullscreen: () => ipcRenderer.invoke('window:isFullscreen'),
    fullscreenBox: () => ipcRenderer.invoke('window:fullscreenBox'),
    onFullscreen: on('novus:fullscreen'),
  },

  /** Zamanlanmış temizlik (0.6.0): haftalık görev + anında çalıştırma. */
  schedule: {
    status: () => ipcRenderer.invoke('schedule:status'),
    install: (payload) => ipcRenderer.invoke('schedule:install', payload),
    remove: () => ipcRenderer.invoke('schedule:remove'),
    runNow: (confirm) => ipcRenderer.invoke('schedule:runNow', { confirm }),
  },

  /** Junk cleaner: ids in, a confirmed delete request out. Never paths. */
  cleaner: {
    clean: (payload) => ipcRenderer.invoke('cleaner:clean', payload),
    elevate: (payload) => ipcRenderer.invoke('cleaner:elevate', payload),
    history: () => ipcRenderer.invoke('cleaner:history'),
    onProgress: on('cleaner:progress'),
  },

  /** Novus Stream companion: detect → version → launch. */
  stream: {
    status: () => ipcRenderer.invoke('stream:status'),
    rescan: () => ipcRenderer.invoke('stream:rescan'),
    checkUpdate: () => ipcRenderer.invoke('stream:checkUpdate'),
    launch: (args) => ipcRenderer.invoke('stream:launch', args),
    focus: () => ipcRenderer.invoke('stream:focus'),
    restart: () => ipcRenderer.invoke('stream:restart'),
    reveal: () => ipcRenderer.invoke('stream:reveal'),
    openChannel: (channel, version) => ipcRenderer.invoke('stream:openChannel', { channel, version }),
  },

  /** Uygulama güncellemesi (0.9.0): denetle → indir → onaylayarak kur. */
  update: {
    status: () => ipcRenderer.invoke('update:status'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    stop: () => ipcRenderer.invoke('update:stop'),
    /* `when`: 'now' | 'quit' (1.0.0). Boş bırakılırsa ana süreç kurulumun nerede yapılabileceğini
       bilir: paketlenmiş sürümde paket çalışırken üstüne yazamaz, bu yüzden kapanışa alınır. */
    install: (confirm, when) => ipcRenderer.invoke('update:install', { confirm, when }),
    pending: () => ipcRenderer.invoke('update:pending'),
    cancelQueue: () => ipcRenderer.invoke('update:cancelQueue'),
    /* Kuyruğa al ve hemen kapan — kurulum kapanışta kendiliğinden başlar. */
    quitAndInstall: (confirm) => ipcRenderer.invoke('update:quitAndInstall', { confirm }),
    reveal: () => ipcRenderer.invoke('update:reveal'),
    onProgress: on('update:progress'),
  },

  sys: {
    openExternal: (url) => ipcRenderer.invoke('sys:openExternal', { url }),
    openUrl: (url, options = {}) => ipcRenderer.invoke('sys:openUrl', { url, ...options }),
    revealPath: (target) => ipcRenderer.invoke('sys:revealPath', { path: target }),
    setAutostart: (enabled) => ipcRenderer.invoke('sys:setAutostart', { enabled }),
    autostart: () => ipcRenderer.invoke('sys:autostart'),
    pickFile: () => ipcRenderer.invoke('sys:pickFile'),
    pickFolder: () => ipcRenderer.invoke('sys:pickFolder'),
    info: () => ipcRenderer.invoke('sys:info'),
  },

  onMenu: on('menu:invoke'),
};

contextBridge.exposeInMainWorld('novus', bridge);
