'use strict';

/**
 * Single JSON document persisted under %APPDATA%/Novus. Writes are atomic
 * (tmp file + rename) so a crash mid-save can never leave a truncated file.
 */

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');
const { ALL_ENGINES, reconcileEngines } = require('./engines');
const design = require('./design');

const FILE_NAME = 'novus-data.json';
/* The product used to be PCperform. Saved links must survive the rename, so the
   first launch under the new name imports the old document instead of seeding. */
const LEGACY = { dir: 'PCperform', file: 'pcperform-data.json' };

function starterLinks() {
  const now = Date.now();
  return [
    { title: 'YouTube', url: 'https://www.youtube.com', group: 'Medya', favorite: true },
    { title: 'GitHub', url: 'https://github.com', group: 'Kod', favorite: true },
    { title: 'Stack Overflow', url: 'https://stackoverflow.com', group: 'Kod', favorite: false },
    { title: 'Wikipedia', url: 'https://tr.wikipedia.org', group: 'Bilgi', favorite: false },
    { title: 'Discord', url: 'https://discord.com/app', group: 'İletişim', favorite: true },
  ].map((link, index) => ({
    id: `seed-${index + 1}`,
    browserId: null,
    mode: 'normal',
    tags: [],
    order: index,
    openCount: 0,
    createdAt: now,
    lastOpenedAt: 0,
    ...link,
  }));
}

function defaults() {
  return {
    version: 1,
    settings: {
      theme: 'dark',
      openMode: 'normal',
      defaultBrowserOverride: null,
      clickOpensEmbedded: false,
      searchPreset: 'fast',
      tabHome: 'https://www.google.com',
      staggerMs: 120,
      lastQuery: '',
      // Palette ids, most recent first (max 8). Written by the command palette.
      recentCommands: [],
      // Omni box history, most recent first (max 6). Feeds the suggestion panel.
      recentQueries: [],
      // How the embedded tab strip is drawn: pills | chrome | compact | vertical | switcher.
      tabLayout: 'pills',
      // Shell preferences so a small screen can still show the pages.
      sidebarCollapsed: false,
      hubView: 'grid',
      // App launcher favourites (src/main/apps.js ids), most recently starred first.
      launchFavorites: [],
      // Close button parks the window in the notification area (src/main/tray.js, 0.8.0).
      closeToTray: true,
      /* Roadmap `rd.autostart`: when Novus is started by Windows at sign-in it should not steal
         the desktop. Paired with the `--minimized` login argument in src/main/ipc.js + index.js. */
      launchInTray: false,
      // The scheduled weekly run also exports a Markdown system report (src/main/schedule.js).
      weeklyReport: true,
      // 1.2.0: the same weekly run records how full the fixed drives are (src/main/schedule.js).
      diskSnapshot: true,
      // Interface language (src/shared/locales, 0.9.0). `langAsked` gates the first-run question.
      lang: 'tr',
      langAsked: false,
      /* Where to look for a new release (src/main/update.js). Only the repository is pre-filled:
         it is the product's own public feed, and the card never asks for it. `updateUrl` and
         `updateDir` stay empty on purpose — both outrank the repo in pickSource(), so a leftover
         value there would hide the real feed. Nothing checks on its own; a request happens only
         when the user presses "Yenilikleri denetle". */
      updateUrl: '',
      updateRepo: 'Efe113/NovusPC',
      updateDir: '',
      updateChannel: 'stable',
      // Re-armed on every install attempt; the installer is never run without an explicit tick.
      updateArmed: false,
      // 1.0.0: open tabs + window geometry survive a restart (src/main/tabs.js).
      restoreSession: true,
      /* 1.3.0: boşta kalan arka plan sekmeleri bu kadar dakika sonra uyutulur (src/main/tabs.js).
         0 kapalı; seçilebilir değerler 0 / 15 / 30 / 60. */
      sleepAfter: 30,
      /* +18 motor kapısı (src/main/adult.js, 1.4.5→1.5.0). Varsayılan kapalı: 54 yetişkin motor depoda
         durur ama hiçbir sınırdan geçmez. Yalnızca yaş bilgisi onaylanırsa açılır, tek tıkla kapanır. */
      adultEngines: false,
      /* 1.1.0: Design Studio overrides (src/main/design.js). Empty means "every token at its
         shipped default" — the token table is the single source of truth for what a default is. */
      design: {},
      /* Disk haritası görünümü (madde 10). Six switches, all remembered, none of them change what is
         measured — only how the same scan is drawn and how long a pass may take. */
      diskMapMode: 'treemap',
      diskColorBy: 'index',
      diskSortBy: 'size',
      diskMinPercent: 0,
      diskShowFiles: true,
      diskBudgetMs: 9000,
    },
    /* +18 satırları da yerleşik kataloğun parçasıdır; kapalıyken yalnızca buradaki `adult` bayrağı
       onları gizler. Liste tek kaynaklı kalsın diye tümü tohumlanır, süzme `src/main/adult.js` işidir. */
    engines: ALL_ENGINES.map((engine) => ({ ...engine })),
    links: starterLinks(),
    /* Yerleşik reklam engelleyici (src/main/adblock.js, 1.1.0). `enabled` is the master switch and
       `total` the lifetime counter; the per-session tally stays in memory so a blocked pixel never
       costs a disk write. `custom` holds single rules the user typed, `lists` imported files and
       `allowlist` the sites exempted one by one from the strip (1.2.0). */
    adBlock: { enabled: true, total: 0, since: 0, custom: [], lists: [], allowlist: [] },
    /* Yerleşik ses yükseltici (src/main/audio.js, 1.1.0). The switch and the general level are the whole
       preference; `remember` is the per-host level, which is the part that still means something after a
       restart — a tab id does not. The live level of an open tab is never written here. */
    audio: { enabled: true, master: 100, remember: {}, at: 0 },
    // Onar sayfası (src/main/repair.js, 1.1.0): her onarımın sonucu, en yeni üstte, en fazla 40.
    repairLog: [],
    // Güvenlik taraması (src/main/security.js, 1.1.0): katmanlı tarama raporları.
    securityLog: [],
    /* Yerleşik güvenlik taraması (src/main/security.js, 1.1.0). İmza seti uygulamayla gelir, buradaki
       iki liste kişinin kendi eklediğidir: `hashes` yapıştırılan sha256 satırları, `ignored` ise
       "bunu bir daha gösterme" bulunmuş imza kimlikleri. */
    securityRules: { hashes: [], ignored: [] },
    // Last handful of junk-clean runs (src/main/cleaner.js), newest first.
    cleanLog: [],
    // Deep-search archive (src/main/ipc.js search:run), newest first, max 30.
    searchLog: [],
    // Game profiles + their activation log (src/main/profiles.js, 0.6.0).
    profiles: [],
    profileLog: [],
    // Scheduled cleanup runs (src/main/schedule.js, 0.6.0), newest first, max 10.
    scheduleLog: [],
    // Last "Novus is still in the tray" balloon (src/main/tray.js), so it cannot nag.
    trayHintAt: 0,
    /* Open tabs and the window rectangle, written by src/main/tabs.js on every strip change and
       read back at boot. Kept out of `settings` because it is machine state, not a preference:
       a backup must not reopen another person's tabs. */
    session: { tabs: [], active: 0, window: null, at: 0 },
    /* Installer the user asked Novus to run *after* it closes (src/main/update.js, 1.0.0).
       Empty `file` means nothing is queued. */
    pendingInstall: { file: '', version: '', at: 0 },
    /* İndirme geçmişi (src/main/downloads.js, 1.2.0): biten indirmeler, en yeni üstte, en fazla 40.
       Süren bir indirme buraya yazılmaz; yalnızca kapanmış satırlar kalıcıdır. */
    downloads: [],
    /* Göz atma geçmişi (src/main/history.js, 1.3.0): gömülü sekmelerde gezilen sayfalar, en yeni
       üstte, en fazla 500. */
    history: [],
    /* Çalışma alanları (src/main/workspaces.js, 1.3.0): adlandırılmış sekme kümeleri. */
    workspaces: [],
    /* Sansür sistemi (src/main/censor.js, 1.4.0). `rules` sansürlenen alanlar, `budgets` alan
       başına günlük dakika limiti, `usage` bugün biriken saniyeler, `pinHash`/`pinSalt` listeyi
       elle değiştirmeyi engelleyen kapı. PIN doğrulaması asla düz metin olarak saklanmaz. */
    censor: { enabled: true, rules: [], budgets: {}, usage: { day: '', seconds: {} }, pinHash: '', pinSalt: '' },
    /* Sekme ve bağlantı notları (src/main/notes.js, 1.4.0): en yeni üstte, en fazla 200 satır. */
    notes: [],
  };
}

class Store {
  constructor() {
    this.data = defaults();
    this.loaded = false;
  }

  /** Resolved on use: --selftest replaces the userData dir after this module loads. */
  get file() {
    return path.join(app.getPath('userData'), FILE_NAME);
  }

  legacyFile() {
    return path.join(app.getPath('appData'), LEGACY.dir, LEGACY.file);
  }

  /** @returns {string|null} the legacy document that was imported, if any. */
  importLegacy() {
    try {
      const source = this.legacyFile();
      if (!fs.existsSync(source)) return null;
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.copyFileSync(source, this.file);
      // Leave the original in place: reverting to the old build must still work.
      return source;
    } catch {
      return null;
    }
  }

  load() {
    if (this.loaded) return this.data;
    // The self test runs in a temp profile and must never read the user's links.
    if (!fs.existsSync(this.file) && !process.argv.includes('--selftest')) this.importLegacy();
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      const base = defaults();
      this.data = {
        ...base,
        ...parsed,
        settings: {
          ...base.settings,
          ...(parsed.settings ?? {}),
          /* The design studio holds dozens of independent tokens, and a profile saved before some of
             them existed must not lose the rest of its look (1.1.0). Merged key by key here so the
             renderer only ever sees a complete `design` object, then put through the validator: a
             hand-edited file or an imported backup can never smuggle text into a style property. */
          design: design.sanitize({ ...base.settings.design, ...(parsed.settings?.design ?? {}) }),
        },
        // Engines are reconciled by id so new built-in engines appear after updates.
        // Tek söz `reconcileEngines` içinde: +18 bayrağı kaydedilmiş dosyadan değil katalogdan gelir.
        engines: reconcileEngines(parsed.engines, base.engines),
        links: Array.isArray(parsed.links) ? parsed.links : base.links,
        /* Both are read field by field after a restore, so a half-written object from an older
           build must not arrive with missing keys. */
        session: { ...base.session, ...(parsed.session ?? {}) },
        adBlock: {
          ...base.adBlock,
          ...(parsed.adBlock ?? {}),
          custom: (parsed.adBlock?.custom ?? []).filter((r) => typeof r === 'string'),
          allowlist: (parsed.adBlock?.allowlist ?? []).filter((r) => typeof r === 'string'),
        },
        /* `audio` is read back through src/main/audio.js, which clamps the percentages and drops any
           remembered host that is not a plain number — so only the shape is guaranteed here. */
        audio: {
          ...base.audio,
          ...(parsed.audio && typeof parsed.audio === 'object' ? parsed.audio : {}),
          remember: parsed.audio?.remember && typeof parsed.audio.remember === 'object' ? parsed.audio.remember : {},
        },
        /* Both lists are strings/objects the scan engine iterates over, so a hand-edited file must not
           be able to feed it anything that is not a row. */
        securityRules: {
          ...base.securityRules,
          ...(parsed.securityRules && typeof parsed.securityRules === 'object' ? parsed.securityRules : {}),
          hashes: (parsed.securityRules?.hashes ?? []).filter((r) => r && typeof r.hash === 'string'),
          ignored: (parsed.securityRules?.ignored ?? []).filter((r) => typeof r === 'string'),
        },
        pendingInstall: { ...base.pendingInstall, ...(parsed.pendingInstall ?? {}) },
        /* Download rows are read back by id and path only; a hand-edited file must not be able to
           feed the panel a row without either. */
        downloads: (Array.isArray(parsed.downloads) ? parsed.downloads : [])
          .filter((row) => row && typeof row.id === 'string' && typeof row.savePath === 'string')
          .slice(0, 40),
        /* Snapshot rows are written by src/main/disk.js and read back name by name; keep only what
           has the shape a diff needs so an edited file cannot feed the page garbage. */
        diskSnapshots: (Array.isArray(parsed.diskSnapshots) ? parsed.diskSnapshots : [])
          .filter((row) => row && typeof row.root === 'string')
          .slice(0, 8),
        /* Göz atma geçmişi (src/main/history.js, 1.3.0): url ve zaman olmadan satır işe yaramaz,
           bu yüzden ikisi de aranır. */
        history: (Array.isArray(parsed.history) ? parsed.history : [])
          .filter((row) => row && typeof row.url === 'string' && Number.isFinite(row.at))
          .map((row) => ({
            id: typeof row.id === 'string' && row.id ? row.id : `h-${row.at}`,
            url: row.url,
            title: typeof row.title === 'string' ? row.title : '',
            at: row.at,
          }))
          .slice(0, 500),
        /* Çalışma alanları (src/main/workspaces.js, 1.3.0): yalnızca açılabilir adresler ve
           adı olan kümeler kalır. */
        workspaces: (Array.isArray(parsed.workspaces) ? parsed.workspaces : [])
          .filter((row) => row && typeof row.id === 'string' && typeof row.name === 'string' && Array.isArray(row.tabs))
          .map((row) => ({
            id: row.id,
            name: row.name.slice(0, 80),
            tabs: row.tabs
              .map((tab) => ({ url: String(tab?.url ?? ''), title: String(tab?.title ?? ''), pinned: Boolean(tab?.pinned) }))
              .filter((tab) => /^https?:\/\//i.test(tab.url) || tab.url === 'about:blank')
              .slice(0, 12),
            at: Number(row.at) || 0,
          }))
          .slice(0, 20),
        /* Sansür listesi (src/main/censor.js, 1.4.0): alanı olmayan satır hiçbir şeyi engellemez,
           limit ve sayaç ise sayı olmadan okunamaz. PIN alanları düz metne dönüştürülür; yanlış
           elle düzenlenmiş bir belge kapıyı kapatmak yerine açmasın. */
        censor: {
          ...base.censor,
          ...(parsed.censor && typeof parsed.censor === 'object' ? parsed.censor : {}),
          rules: (Array.isArray(parsed.censor?.rules) ? parsed.censor.rules : [])
            .map((row) => ({ id: String(row?.id ?? ''), host: String(row?.host ?? '').toLocaleLowerCase(), at: Number(row?.at) || 0 }))
            .filter((row) => row.host)
            .slice(0, 200),
          budgets: Object.fromEntries(
            Object.entries(parsed.censor?.budgets && typeof parsed.censor.budgets === 'object' ? parsed.censor.budgets : {})
              .map(([host, minutes]) => [String(host).toLocaleLowerCase(), Number(minutes)])
              .filter(([host, minutes]) => host && Number.isFinite(minutes) && minutes > 0),
          ),
          usage: {
            day: String(parsed.censor?.usage?.day ?? ''),
            seconds: Object.fromEntries(
              Object.entries(parsed.censor?.usage?.seconds && typeof parsed.censor.usage.seconds === 'object' ? parsed.censor.usage.seconds : {})
                .map(([host, seconds]) => [String(host).toLocaleLowerCase(), Math.max(0, Number(seconds) || 0)]),
            ),
          },
          pinHash: String(parsed.censor?.pinHash ?? ''),
          pinSalt: String(parsed.censor?.pinSalt ?? ''),
        },
        /* Notlar (src/main/notes.js, 1.4.0): boş metin satırı işe yaramaz, bu yüzden aranır. */
        notes: (Array.isArray(parsed.notes) ? parsed.notes : [])
          .filter((row) => row && typeof row.text === 'string' && row.text.trim())
          .map((row) => ({
            id: typeof row.id === 'string' && row.id ? row.id : `n-${row.at ?? 0}`,
            text: row.text.slice(0, 2000),
            url: String(row.url ?? '').slice(0, 500),
            host: String(row.host ?? '').toLocaleLowerCase().slice(0, 253),
            title: String(row.title ?? '').slice(0, 300),
            kind: row.kind === 'link' ? 'link' : 'tab',
            at: Number(row.at) || 0,
          }))
          .slice(0, 200),
      };
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Keep a copy of the unreadable file instead of silently destroying it.
        try {
          fs.copyFileSync(this.file, `${this.file}.corrupt-${Date.now()}`);
        } catch { /* ignore */ }
      }
      this.data = defaults();
      this.save();
    }
    this.loaded = true;
    return this.data;
  }

  save() {
    const tmp = `${this.file}.tmp`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  get() {
    return this.load();
  }

  /**
   * @param {(data: object) => void|object} mutator return value is ignored; mutate in place
   * @returns {object} the persisted snapshot
   */
  update(mutator) {
    const data = this.load();
    mutator(data);
    this.save();
    return data;
  }

  setSettings(patch) {
    return this.update((data) => {
      let next = patch;
      /* The studio sends one token at a time, so the stored set is merged first and the whole
         result validated — a bad value is dropped, the rest of the look survives (1.1.0). */
      if (next && typeof next === 'object' && next.design) {
        next = { ...next, design: design.sanitize({ ...data.settings.design, ...next.design }) };
      }
      Object.assign(data.settings, next);
    }).settings;
  }

  /**
   * The shipped settings of a first launch. Read-only: a test that compares the live profile
   * against `get()` proves nothing about what a new machine would actually start with.
   * @returns {object}
   */
  defaultSettings() {
    return defaults().settings;
  }

  nextId(prefix = 'id') {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }
}

module.exports = new Store();
