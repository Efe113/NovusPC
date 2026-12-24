'use strict';

/**
 * Embedded browsing via WebContentsView (BrowserView is deprecated/removed).
 *
 * The tab strip and address bar live in the app renderer; each page is a separate
 * WebContentsView positioned inside the rectangle the renderer reports. Only the
 * active view stays attached to the window, which avoids any z-order ambiguity and
 * keeps inactive pages loaded (but detached) so switching back is instant.
 *
 * 0.8.0 adds tab tearing-off: the *same* view is re-parented into a plain BrowserWindow,
 * so the page keeps its state, history and scroll position instead of reloading. The
 * detached window carries its own keyboard shortcuts and right-click menu, and closing it
 * closes the tab — pulling it back re-attaches the view to the Novus window.
 *
 * 1.0.0 adds the tab session: the strip (addresses, titles, order, which one was active) and
 * the window rectangle are written back to the store on every change and reopened at boot.
 * Restored tabs keep their address in the strip but only load the page when they are looked at,
 * so reopening a session of eight tabs costs one request instead of eight.
 *
 * 1.2.0 adds pinned tabs (kept at the left of the strip and protected from closing) and a per-tab
 * mute switch that reaches the view directly. The pin survives the session; mute is a moment's
 * decision and starts unmuted on the next boot.
 *
 * 1.3.0 adds two browser memories: every main-frame navigation is written to the browsing history
 * (src/main/history.js) so the panel and Ctrl+H can search it, and the last closed tabs are kept
 * on a bounded in-memory stack so Ctrl+Shift+T can bring one back. Sleeping tabs build on the same
 * lazy view: an idle background tab drops its WebContentsView after `settings.sleepAfter` minutes
 * (pinned, audible, downloading, searching and active tabs are exempt) and a fresh view reloads its
 * address when the tab is next activated. A torn-off window is never put to sleep. Named workspaces
 * (src/main/workspaces.js) are applied here too: `applyWorkspace` rebuilds the strip from a saved
 * set (replace or append) through the same deferred-load path as the session restore.
 *
 * 1.4.0 adds the censorship gate (src/main/censor.js) and private tabs. An address that is on the
 * censor list — or whose daily time budget has run out — never gets a view: the tab keeps its place
 * in the strip, but the snapshot hides its address and title, so the strip, the address bar and the
 * page area all show the "this tab is censored" notice instead of page pixels. Private tabs are the
 * same tabs with their memory switched off: no history rows, no Ctrl+Shift+T stack entry, no session
 * write. Notes (src/main/notes.js) ride along as a strip mark only; the text lives in the store.
 */

const { WebContentsView, BrowserWindow, Menu, screen } = require('electron');
const lang = require('./lang');
const store = require('./store');
const adblock = require('./adblock');
const audio = require('./audio');
const history = require('./history');
const censor = require('./censor');
const notes = require('./notes');
const downloads = require('./downloads');

const TAB_LIMIT = 12;
/** Closed tabs remembered for Ctrl+Shift+T; the oldest entry falls off first. */
const CLOSED_LIMIT = 25;
/** Idle minutes a background tab may keep its process; 0 is off. The only accepted values (1.3.0). */
const SLEEP_CHOICES = [0, 15, 30, 60];
/** How often the sleeping sweep runs; the setting is read on every tick, so changes apply at once. */
const SLEEP_TICK_MS = 60 * 1000;
/** Sansür süresinin sayım aralığı (1.4.0): görünür sekmenin adresine dakikada birkaç kez eklenir. */
const USAGE_TICK_MS = censor.USAGE_TICK_MS;
/** Addresses that may come back on their own; anything else is dropped at restore time. */
const RESTORABLE = /^(https?:\/\/|about:blank$)/i;

/* `--selftest` and `--shot=` must not flash extra windows on the user's screen; the
   tear-off still happens, it just stays hidden so only the strip badge is photographed. */
function isQuiet() {
  return process.argv.includes('--selftest') || process.argv.some((arg) => arg.startsWith('--shot='));
}

/**
 * Canonical form of the address a tab is asked to open (1.1.0).
 *
 * Both the address bar and the "open embedded" paths hand over whatever the user typed, and
 * `loadURL` refuses a scheme-less host — which is how a tab could end up created with an address it
 * never displayed. So a bare host gets its scheme here, an absolute URL is left exactly as written,
 * and the blank page keeps its own spelling. A phrase (spaces) stays as it came: it is not an
 * address, and the caller decides what to do with it.
 * @param {string} input
 * @returns {string}
 */
function resolveAddress(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return 'about:blank';
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;
  if (!/\s/.test(raw)) return `https://${raw}`;
  return raw;
}

class TabManager {
  constructor(getWindow, emit) {
    this.getWindow = getWindow;
    this.emit = emit;
    this.tabs = new Map();
    this.order = [];
    this.activeId = null;
    this.bounds = { x: 0, y: 0, width: 0, height: 0 };
    this.seq = 0;
    this.attached = null;
    /** tabId → BrowserWindow for every torn-off tab (0.8.0). */
    this.detached = new Map();
    /** Most recently torn-off tab, so Ctrl+Shift+D can undo itself (0.9.0). */
    this.lastDetached = null;
    /** Set by the boot code (src/main/index.js) so torn-off windows get the Novus icon. */
    this.windowIcon = undefined;
    /** Quit path: a destroyed tear-off window must not start closing tabs any more. */
    this.disposed = false;
    /** True while the saved strip is being rebuilt: suppresses the deferred loads. */
    this.restoring = false;
    this.sessionTimer = null;
    /** One debounced strip broadcast for the per-tab blocked counter (1.2.0). */
    this.blockedTimer = null;
    /** Ctrl+Shift+T yığını (1.3.0): kapanan sekmelerin adresi ve başlığı, en yeni sonda. */
    this.closedStack = [];
    /** Uyuyan sekme denetimi (1.3.0): dakikada bir boşta kalan arka plan sekmelerine bakar. */
    this.sleepTimer = setInterval(() => this.sweepSleep(), SLEEP_TICK_MS);
    this.sleepTimer.unref?.();
    /* Günlük süre limiti (1.4.0): yalnızca ekranda duran ve penceresi odaklı sekme süre biriktirir;
       arka plandaki sekme kullanıcıya bakmadığı için sayaca girmez. */
    this.usageTimer = setInterval(() => this.accrueUsage(), USAGE_TICK_MS);
    this.usageTimer.unref?.();
    /* Reklam engelleyici (1.2.0): engellenen her istek, onu isteyen sekmenin sayacına yazılır.
       Kanca burada bir kez kurulur; adblock sekme diye bir şey bilmez, yalnızca webContents id'sini
       geri çağırır. */
    adblock.setTabCounter((webContentsId) => {
      const id = this.tabIdOf(webContentsId);
      if (id != null) this.#countBlocked(id);
      return id;
    });
  }

  snapshot() {
    return {
      activeId: this.activeId,
      /* Whether a page is currently parented into the window. DOM overlays (popups, the
         fullscreen peek rail) have to detach the view to be visible at all. */
      attached: Boolean(this.attached),
      /* Ctrl+Shift+T yığınında kaç sekme bekliyor (1.3.0). */
      closed: this.closedStack.length,
      tabs: this.order
        .map((id) => this.tabs.get(id))
        .filter(Boolean)
        .map((tab) => {
          const wc = this.#wc(tab);
          /* Sansürlü sekme (1.4.0): adres ve başlık arayüze hiç gitmez; şerit, adres çubuğu ve sayfa
             alanı aynı uyarıyı gösterir. Adres yalnızca main'de kalır, böylece kural kaldırılınca
             sekme kendi sayfasına dönebilir. */
          const hidden = Boolean(tab.censored);
          return {
            id: tab.id,
            title: hidden ? '' : tab.title,
            url: hidden ? '' : tab.url,
            favicon: hidden ? '' : tab.favicon,
            loading: Boolean(wc && wc.isLoading()),
            crashed: tab.crashed,
            detached: this.detached.has(tab.id),
            pinned: Boolean(tab.pinned),
            muted: Boolean(tab.muted),
            /* Uyuyan sekme (1.3.0): görünüm yok, adres ve başlık şeritte kalır. */
            sleeping: Boolean(tab.sleeping),
            /* Sansür (1.4.0): 'rule' liste kuralı, 'time' günlük süre limiti. */
            censored: hidden,
            censoredBy: hidden ? tab.censoredBy || 'rule' : '',
            /* Gizli sekme (1.4.0): geçmişe, kapanan sekme yığına ve oturuma yazılmaz. */
            private: Boolean(tab.private),
            /* Bu adresin alanına iliştirilmiş bir not var mı (1.4.0). */
            note: !hidden && notes.hasFor(tab.url),
            blocked: Number(tab.blocked) || 0,
            canGoBack: Boolean(wc && wc.canGoBack()),
            canGoForward: Boolean(wc && wc.canGoForward()),
          };
        }),
    };
  }

  /** Canlı webContents ya da null: uyuyan sekmede görünüm yoktur (1.3.0). */
  #wc(tab) {
    const wc = tab?.view?.webContents;
    if (!wc) return null;
    try {
      return wc.isDestroyed() ? null : wc;
    } catch {
      return null;
    }
  }

  #sync() {
    this.#scheduleSession();
    this.emit('tabs:changed', this.snapshot());
  }

  /** The strip id whose view is `webContentsId`, or null for a request from another process (1.2.0). */
  tabIdOf(webContentsId) {
    for (const [id, tab] of this.tabs) {
      const wc = this.#wc(tab);
      if (wc && wc.id === webContentsId) return id;
    }
    return null;
  }

  /* Sekme başına engellenen istek sayacı (1.2.0): her istekte olay yaymak yerine 350 ms'de bir toplu
     yayın yapılır; 200 reklamlık bir sayfa şeridi 200 kez yeniden çizmez. Sayı belge değişince
     sıfırlanır, böylece rozet o an açık sayfayı anlatır. */
  #countBlocked(id) {
    const tab = this.tabs.get(id);
    if (!tab) return;
    tab.blocked = (Number(tab.blocked) || 0) + 1;
    if (this.blockedTimer) return;
    this.blockedTimer = setTimeout(() => {
      this.blockedTimer = null;
      if (this.disposed || !this.tabs.size) return;
      this.#sync();
    }, 350);
    this.blockedTimer.unref?.();
  }

  /* ------------------------------------------------------ tab session (1.0.0) */

  /**
   * What has to come back. Titles are kept so the strip is readable before a restored page has
   * loaded; `detached` is deliberately not restored — a window appearing on its own at boot is
   * a surprise, and the tab itself lands in the strip either way.
   */
  sessionSnapshot() {
    const index = this.order.indexOf(this.activeId);
    return {
      tabs: this.order
        .map((id) => this.tabs.get(id))
        /* Gizli sekme (1.4.0): oturuma yazılmaz, yeniden başlınca geri gelmez. */
        .filter((tab) => tab && !tab.private)
        .slice(0, TAB_LIMIT)
        .map((tab) => ({ url: tab.url || 'about:blank', title: tab.title || '', pinned: Boolean(tab.pinned) })),
      active: Math.max(0, index),
      at: Date.now(),
    };
  }

  /**
   * Strip changes arrive in bursts (title, favicon, url, loading for one navigation), and each
   * one would otherwise rewrite the whole store file — so the write is coalesced.
   */
  #scheduleSession() {
    if (isQuiet() || this.disposed || this.restoring) return;
    if (store.get().settings.restoreSession === false) return;
    if (this.sessionTimer) clearTimeout(this.sessionTimer);
    this.sessionTimer = setTimeout(() => {
      this.sessionTimer = null;
      this.saveSessionNow();
    }, 1200);
    this.sessionTimer.unref?.();
  }

  /** Flush the pending write; `windowBox` records the rectangle to reopen at. */
  saveSessionNow(windowBox = null) {
    if (isQuiet() || this.disposed) return null;
    if (this.sessionTimer) {
      clearTimeout(this.sessionTimer);
      this.sessionTimer = null;
    }
    if (store.get().settings.restoreSession === false) return null;
    const snapshot = this.sessionSnapshot();
    store.update((data) => {
      data.session = { ...snapshot, window: windowBox ?? data.session?.window ?? null };
    });
    return snapshot;
  }

  /** Drop the saved strip (used when the user turns the preference off). */
  clearSession() {
    if (this.sessionTimer) {
      clearTimeout(this.sessionTimer);
      this.sessionTimer = null;
    }
    store.update((data) => { data.session = { tabs: [], active: 0, window: null, at: Date.now() }; });
    return { ok: true };
  }

  /**
   * Reopen the saved strip. Only the tab that was active is loaded during boot; the others keep
   * their address in the strip and fetch the page the first time they are clicked.
   * @returns {{ok: boolean, restored: number, activeId?: number, reason?: string}}
   */
  restoreSession() {
    const saved = (Array.isArray(store.get().session?.tabs) ? store.get().session.tabs : [])
      .map((entry) => ({ url: String(entry?.url ?? '').trim(), title: String(entry?.title ?? '').trim(), pinned: Boolean(entry?.pinned) }))
      .filter((entry) => entry.url && RESTORABLE.test(entry.url))
      .slice(0, TAB_LIMIT);
    if (!saved.length) return { ok: false, reason: 'empty', restored: 0 };
    const active = Math.min(Math.max(0, Number(store.get().session?.active) || 0), saved.length - 1);
    const activeEntry = saved[active];
    /* Sabit sekmeler solda doğar (1.2.0); elle düzenlenmiş bir oturumda da sıra kuralı tutsun. */
    const ordered = [...saved.filter((entry) => entry.pinned), ...saved.filter((entry) => !entry.pinned)];

    const ids = [];
    /* `restoring` stays up through the final activation, so the strip is rebuilt but no page is
       fetched: Novus boots on the hub, and AppShell only calls `reattach()` (which is what lets
       #makeActive load the tab) once the browser route is actually shown. Reopening eight tabs is
       therefore free until the user looks at one of them. */
    this.restoring = true;
    try {
      ordered.forEach((entry) => {
        const res = this.createTab(entry.url, { defer: true, title: entry.title, pinned: entry.pinned });
        if (res?.id != null) ids.push(res.id);
      });
      if (!ids.length) return { ok: false, reason: 'blocked', restored: 0 };
      const activeId = ids[Math.max(0, ordered.indexOf(activeEntry))] ?? ids[0];
      this.activate(activeId);
    } finally {
      this.restoring = false;
    }
    return { ok: true, restored: ids.length, activeId: this.activeId };
  }

  #makeActive(id) {
    const win = this.getWindow();
    const tab = this.tabs.get(id);
    if (!win || !tab) return;
    // A torn-off tab lives in its own window; the main window must not steal the view.
    if (this.detached.has(id)) {
      if (this.attached === id) this.attached = null;
      this.#focusDetached(id);
      return;
    }
    /* Süre limiti (1.4.0): sekmeye dönülken günlük dakika dolduysa kart açılır; `#censorTab` görünümü
       bıraktığı için akış aşağıdaki `!tab.view` koluna düşer ve ekrandaki sayfa kalkar. */
    if (!tab.censored) {
      const reason = this.#censorReason(tab.url);
      if (reason) {
        this.#censorTab(tab, reason);
        this.emit('tabs:censored', { id, by: reason });
      }
    }
    /* Uyuyan sekme (1.3.0): taze görünüm kurulur, adres yeniden yüklenir. */
    if (tab.sleeping) this.#wake(tab);
    if (!tab.view) {
      /* Sansürlü sekmenin (1.4.0) görünümü yoktur: ekrandaki sayfa düşmeli, kart onun yerini almalı. */
      if (tab.censored) this.#unattach(win);
      return;
    }
    if (this.attached && this.attached !== id) {
      const previous = this.tabs.get(this.attached);
      if (previous?.view) {
        try {
          win.contentView.removeChildView(previous.view);
        } catch { /* already detached */ }
      }
    }
    try {
      win.contentView.addChildView(tab.view);
    } catch { /* re-attaching an attached view throws */ }
    tab.view.setBounds(this.bounds);
    if (typeof tab.view.setBorderRadius === 'function') tab.view.setBorderRadius(10);
    this.attached = id;
    /* Boşta uyutma sayacı (1.3.0): sekme her görünür olduğunda sıfırdan başlar. */
    tab.lastActive = Date.now();
    /* A restored tab holds its address until it is actually looked at; the page is fetched the
       first time the tab becomes the visible one. `restoring` holds that back so reopening eight
       tabs starts one request, not eight. */
    if (tab.pendingUrl && !this.restoring) this.#flushPending(tab);
  }

  /** Start the load a restored tab deferred. */
  #flushPending(tab) {
    const pending = tab.pendingUrl;
    tab.pendingUrl = '';
    if (!pending) return;
    const wc = this.#wc(tab);
    if (!wc) return;
    wc.loadURL(pending).catch(() => {});
  }

  /**
   * Create the view and wire every listener a tab needs (1.3.0: also runs when a sleeping tab wakes).
   * `initialUrl` is what the audio controller hears as the host until the first document arrives.
   */
  #buildView(tab, initialUrl) {
    const id = tab.id;
    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: true,
      },
    });
    tab.view = view;
    const wc = view.webContents;
    wc.setAudioMuted(tab.muted);
    /* Reklam engelleyici (1.1.0): the network rules cancel the request, this hides the empty frame the
       ad slot leaves behind. `dom-ready` fires for every new document, so each visited page is dressed
       again and a tab opened before a list was imported still picks the change up on its next load. */
    wc.on('dom-ready', () => {
      adblock.applyCosmetics(wc);
      /* Ses yükseltici (1.1.0): every document gets the gain-node controller, at the level this host was
         last left at. At %100 the script only defines the controller, so an untouched page keeps its own
         audio path entirely. The address is read back from the view, not from `target`, because a redirect
         or a typed-in navigation means the page is no longer the one that was asked for. */
      audio.register(id, wc, wc.getURL());
    });
    /* A blank tab is never navigated, so `dom-ready` will not fire for it before the user types an address.
       Registering here gives every tab a row from the moment it exists — otherwise the toolbar knob would
       be looking at a tab main has never heard of and refuse the very first move. */
    audio.register(id, wc, initialUrl);
    /* Ses durumu (1.3.0): ses çalan arka plan sekmesi otomatik uykuya girmez. */
    wc.on('audio-state-changed', (_event, audible) => {
      tab.audible = Boolean(audible);
    });

    wc.on('page-title-updated', (_e, title) => {
      tab.title = title;
      /* Geçmiş (1.3.0): başlık gezintiden sonra gelir; en yeni eşleşen satırı tamamlar.
         Gizli sekme (1.4.0) geçmişe hiç yazmaz. */
      if (!tab.private) history.retitle(tab.url, title);
      // A torn-off tab shows its own title in its own title bar.
      const child = this.detached.get(tab.id);
      if (child && !child.isDestroyed()) child.setTitle(title || lang.t('tabmenu.title'));
      this.#sync();
    });
    wc.on('page-favicon-updated', (_e, icons) => {
      tab.favicon = icons?.[0] ?? '';
      this.#sync();
    });
    /* Sansür (1.4.0): tıklanan bağlantı listeye düşüyorsa istek hiç yola çıkmaz; sekme aynı anda
       uyarı kartına döner. Böyle bir gezintinin `will-navigate` yerine `did-navigate`te
       yakalanması, sansürlü sayfanın bir karesinin ekrana çıkması demekti. */
    wc.on('will-navigate', (event, target) => {
      const reason = this.#censorReason(target);
      if (!reason) return;
      event.preventDefault();
      tab.url = target;
      if (this.#censorTab(tab, reason)) this.emit('tabs:censored', { id, by: reason });
      this.#sync();
    });
    wc.on('did-navigate', (_e, navUrl) => {
      tab.url = navUrl;
      /* Yeni belge, yeni sayım: engellenen istek rozeti yalnızca o an açık sayfayı anlatır (1.2.0). */
      tab.blocked = 0;
      /* Yönlendirme ile sansürlü adrese düşen sekme (1.4.0): görünüm bu olayın içinde
         kapatılamaz, bir sonraki kareye bırakılır. */
      const reason = this.#censorReason(navUrl);
      if (reason) {
        setImmediate(() => {
          if (this.tabs.get(id) !== tab || tab.censored) return;
          this.#censorTab(tab, reason);
          this.emit('tabs:censored', { id, by: reason });
          this.#sync();
        });
        this.#sync();
        return;
      }
      /* Geçmiş (1.3.0): başlık henüz gelmedi, `page-title-updated` tamamlayacak. */
      if (!tab.private) history.record(navUrl, '');
      this.#sync();
    });
    wc.on('did-navigate-in-page', (_e, navUrl, isMainFrame) => {
      if (isMainFrame) {
        tab.url = navUrl;
        /* Tek sayfa uygulamalarında adres değişimi de bir ziyarettir (1.3.0). */
        if (!tab.private) history.record(navUrl, tab.title);
      }
      this.#sync();
    });
    wc.on('did-start-loading', () => this.#sync());
    wc.on('did-stop-loading', () => this.#sync());
    wc.on('render-process-gone', () => {
      tab.crashed = true;
      this.#sync();
    });
    /* Bul sayfası (1.2.0): `findInPage` sonucu asenkron gelir; eşleşme sayısı ve etkin sıra arayüze
       `tabs:found` olarak akar. Dinleyici webContents'e bağlıdır, sekme kapanınca kendiliğinden gider. */
    wc.on('found-in-page', (_event, result) => {
      this.emit('tabs:found', {
        id,
        requestId: result?.requestId ?? 0,
        activeMatchOrdinal: result?.activeMatchOrdinal ?? 0,
        matches: result?.matches ?? 0,
        finalUpdate: Boolean(result?.finalUpdate),
      });
    });
    // Popups (target=_blank, window.open) become Novus tabs instead of stray windows.
    wc.setWindowOpenHandler(({ url: targetUrl }) => {
      /* Pencereden çıkan sekme (1.4.0): gizliyse yeni sekme de gizli doğar. */
      this.createTab(targetUrl, { activate: true, private: Boolean(tab.private) });
      return { action: 'deny' };
    });
    return view;
  }

  /**
   * Open a tab on *its own* address.
   *
   * 1.1.0 (bug fix): the address is resolved once here and it is the only thing this tab loads on
   * its own account. Nothing that belongs to another tab — the strip's mirrored address bar, the
   * page that happens to be visible — can end up in a freshly assigned tab any more, and
   * `options.activate: false` really opens the tab in the background instead of activating every
   * tab of a bulk open in turn and letting the last write win the race.
   *
   * @param {string} url the address assigned to this tab
   * @param {{title?: string, defer?: boolean, activate?: boolean, pinned?: boolean, muted?: boolean, private?: boolean}} options
   *   1.4.0: `private` writes no history/session/closed-stack entry; a censored address still gets
   *   a strip row, but never a view.
   */
  createTab(url = 'about:blank', options = {}) {
    const win = this.getWindow();
    if (!win) return null;
    if (this.order.length >= TAB_LIMIT) {
      return { error: lang.t('tab.limit', { limit: TAB_LIMIT }) ?? `En fazla ${TAB_LIMIT} sekme açılabilir. Önce bir sekme kapat.` };
    }
    /* One canonical form for the assigned address: trimmed, never empty. Everything below — the
       strip label, the session write, the load — reads `target`, so a tab cannot be created with
       one address and remembered with another. */
    const target = resolveAddress(url);

    const id = (this.seq += 1);
    /* Sansür kapısı (1.4.0): adres listedeyse ya da günün süresi dolduysa sekme görünüm
       almaz — açılışta bir istek bile gitmez. */
    const blocked = target === 'about:blank' ? '' : this.#censorReason(target);
    const tab = {
      id,
      view: null,
      title: options.title || lang.t('tab.new'),
      url: target,
      favicon: '',
      crashed: false,
      pendingUrl: '',
      pinned: Boolean(options.pinned),
      muted: Boolean(options.muted),
      blocked: 0,
      /* Uyuyan sekme (1.3.0): görünüm `#buildView` ile kurulur, `lastActive` boşta kalma sayacıdır. */
      sleeping: false,
      /* Sansürlü sekme (1.4.0): `censoredBy` 'rule' ya da 'time'; adres main'de kalır. */
      censored: Boolean(blocked),
      censoredBy: blocked,
      /* Gizli sekme (1.4.0): geçmiş, kapanan sekme yığını ve oturum yazılmıyor. */
      private: Boolean(options.private),
      audible: false,
      finding: false,
      lastActive: Date.now(),
    };
    this.tabs.set(id, tab);
    this.order.push(id);
    if (tab.pinned) this.#leftPinned();

    if (!blocked) this.#buildView(tab, target);

    const background = options.activate === false;
    if (!background) {
      this.activeId = id;
      this.#makeActive(id);
    }
    /* Assigned *after* the activation above: #makeActive is what consumes `pendingUrl`, so writing
       it first would make the deferral load the page immediately anyway. A background tab is never
       activated, so its address is fetched straight away — it is loaded, just not shown. */
    if (options.defer && target !== 'about:blank') {
      tab.pendingUrl = target;
    } else if (target !== 'about:blank' && tab.view) {
      tab.view.webContents.loadURL(target).catch(() => {});
    }
    this.#sync();
    return { id, url: target, active: !background, censored: Boolean(blocked), by: blocked };
  }

  activate(id) {
    if (!this.tabs.has(id)) return null;
    this.activeId = id;
    this.#makeActive(id);
    this.#sync();
    return this.snapshot();
  }

  /** Open the same address in a fresh tab (context menu "yeni sekmede aç"). */
  duplicate(id = this.activeId) {
    const tab = this.tabs.get(id);
    if (!tab) return { error: lang.t('tab.missing') };
    const url = tab.url && tab.url !== 'about:blank' ? tab.url : 'about:blank';
    return this.createTab(url, { activate: true });
  }

  /** Reorder the strip (drag & drop). Unknown ids are dropped, unlisted tabs keep their relative order at the end. */
  reorder(ids) {
    if (!Array.isArray(ids)) return { error: 'Sıra listesi gerekli' };
    const wanted = [...new Set(ids)].filter((id) => this.tabs.has(id));
    const rest = this.order.filter((id) => !wanted.includes(id));
    this.order = [...wanted, ...rest];
    /* Sabit sekmeler hiçbir sıralamada sol uca geçemez (1.2.0). */
    this.#leftPinned();
    this.#sync();
    return this.snapshot();
  }

  /* --------------------------------------- pinned tabs and per-tab mute (1.2.0) */

  /** Sabit sekmeleri şeridin soluna toplar; iki grubun kendi iç sırası korunur. */
  #leftPinned() {
    const pinned = this.order.filter((id) => this.tabs.get(id)?.pinned);
    if (!pinned.length) return;
    const rest = this.order.filter((id) => !this.tabs.get(id)?.pinned);
    this.order = [...pinned, ...rest];
  }

  /**
   * Pin or unpin a tab. A pinned tab is kept at the left of the strip, and `close` refuses to
   * drop it until it is unpinned — the strip hides its close button and middle click on it is a
   * no-op.
   * @returns {{ok: boolean, error?: string} & ReturnType<TabManager['snapshot']>}
   */
  setPinned(id, pinned) {
    const tab = this.tabs.get(id);
    if (!tab) return { ok: false, error: lang.t('tab.missing') };
    tab.pinned = Boolean(pinned);
    this.#leftPinned();
    this.#sync();
    return { ok: true, ...this.snapshot() };
  }

  /** Mute or unmute one tab at the view level; other tabs keep their own sound. */
  setMuted(id, muted) {
    const tab = this.tabs.get(id);
    if (!tab) return { ok: false, error: lang.t('tab.missing') };
    tab.muted = Boolean(muted);
    try {
      const wc = this.#wc(tab);
      if (wc) wc.setAudioMuted(tab.muted);
    } catch { /* crashed renderer */ }
    this.#sync();
    return { ok: true, ...this.snapshot() };
  }

  /* --------------------------------------------------------- sleeping tabs (1.3.0) */

  /** Taze görünüm kurar ve sekmenin adresini yeniden yükler; `#makeActive` çağırır. */
  #wake(tab) {
    if (!tab?.sleeping) return;
    tab.sleeping = false;
    tab.crashed = false;
    tab.audible = false;
    this.#buildView(tab, tab.url);
    tab.lastActive = Date.now();
    const wc = this.#wc(tab);
    if (wc && /^https?:\/\//i.test(tab.url || '')) {
      wc.loadURL(tab.url).catch(() => {});
    }
  }

  /** Görünümü kapatır; adres, başlık ve simge şeritte kalır. Ses yükseltici kaydı bırakılır. */
  #sleepTab(tab) {
    if (!tab || tab.sleeping) return false;
    const view = tab.view;
    const wc = this.#wc(tab);
    if (wc) {
      try {
        const live = wc.getURL();
        if (live && /^https?:\/\//i.test(live)) tab.url = live;
      } catch { /* navigating away */ }
    }
    tab.sleeping = true;
    tab.audible = false;
    tab.finding = false;
    tab.crashed = false;
    tab.blocked = 0;
    tab.pendingUrl = '';
    tab.view = null;
    audio.forget(tab.id);
    try {
      view?.webContents.close();
    } catch { /* already gone */ }
    return true;
  }

  /**
   * Boşta kalan arka plan sekmelerini uyutur. Etkin sekme, sabit sekmeler, ses çalanlar, indirme
   * yapanlar, bul çubuğu açık olanlar ve ayrı penceredekiler muaf. `sleepAfter` 0 ise hiçbir şey
   * yapılmaz. Zamanlayıcı dakikada bir çağırır; selftest `now` vererek elle tetikler.
   * @returns {{swept: number}}
   */
  sweepSleep(now = Date.now()) {
    if (this.disposed) return { swept: 0 };
    const raw = Number(store.get().settings.sleepAfter);
    const minutes = SLEEP_CHOICES.includes(raw) ? raw : 30;
    if (minutes <= 0) return { swept: 0 };
    const limit = minutes * 60 * 1000;
    let swept = 0;
    for (const id of [...this.order]) {
      const tab = this.tabs.get(id);
      if (!tab || tab.sleeping) continue;
      if (id === this.activeId || this.attached === id) continue;
      if (this.detached.has(id) || tab.pinned || tab.finding || tab.audible) continue;
      const wc = this.#wc(tab);
      if (!wc) continue;
      try {
        if (wc.isCurrentlyAudible()) continue;
      } catch { /* destroyed mid-check */ }
      if (downloads.isTabBusy(wc.id)) continue;
      if (now - (tab.lastActive || 0) < limit) continue;
      if (this.#sleepTab(tab)) swept += 1;
    }
    if (swept > 0) this.#sync();
    return { swept };
  }

  /**
   * Tab menüsünden "Bu sekmeyi uyut" (1.3.0). Etkin sekme ve ayrı penceredeki sekme uyutulmaz.
   * @returns {{ok?: boolean, already?: boolean, error?: string} & ReturnType<TabManager['snapshot']>}
   */
  sleepTab(id = null) {
    const tab = this.tabs.get(id);
    if (!tab) return { error: lang.t('tab.missing'), ...this.snapshot() };
    if (tab.sleeping) return { ok: true, already: true, ...this.snapshot() };
    /* Sansürlü sekmenin (1.4.0) uyutulacak görünümü yok; kart zaten bellek tutmuyor. */
    if (tab.censored) return { error: lang.t('censor.sleepTab'), ...this.snapshot() };
    if (id === this.activeId || this.attached === id) return { error: lang.t('tab.sleepActive'), ...this.snapshot() };
    if (this.detached.has(id)) return { error: lang.t('tab.sleepDetached'), ...this.snapshot() };
    this.#sleepTab(tab);
    this.#sync();
    return { ok: true, ...this.snapshot() };
  }

  /* --------------------------------------------------------- censorship (1.4.0) */

  /** Ekranda duran görünümü pencereden ayırır: sansür kartı sayfa pikseli bırakmamalı. */
  #unattach(win = this.getWindow()) {
    const previous = this.tabs.get(this.attached);
    if (win && !win.isDestroyed() && previous?.view) {
      try {
        win.contentView.removeChildView(previous.view);
      } catch { /* already detached */ }
    }
    this.attached = null;
  }

  /**
   * Adres için sansür gerekçesi: 'rule' listede, 'time' günlük süresi doldu, '' serbest.
   * @returns {'rule'|'time'|''}
   */
  #censorReason(url) {
    const host = censor.hostOf(url);
    if (!host) return '';
    if (censor.match(url)) return 'rule';
    return censor.overBudget(host) ? 'time' : '';
  }

  /**
   * Sekmeyi sansürlü hâle alır: görünüm kapatılır, adres ve başlık main'de kalır, şerit uyarıyı
   * gösterir. Uyutmadan farkı, sekmenin kendiliğinden uyanamaması — `#makeActive` sansürlü sekmede
   * yalnızca kartı çizer.
   * @returns {boolean} gerçekten sansürlendiyse true
   */
  #censorTab(tab, reason = 'rule') {
    if (!tab) return false;
    const view = tab.view;
    const wc = this.#wc(tab);
    if (wc) {
      try {
        const live = wc.getURL();
        if (live && /^https?:\/\//i.test(live)) tab.url = live;
      } catch { /* navigating away */ }
    }
    if (this.attached === tab.id) this.#unattach();
    tab.censored = true;
    tab.censoredBy = reason;
    tab.sleeping = false;
    tab.audible = false;
    tab.finding = false;
    tab.crashed = false;
    tab.blocked = 0;
    tab.pendingUrl = '';
    tab.view = null;
    audio.forget(tab.id);
    try {
      view?.webContents.close();
    } catch { /* already gone */ }
    return true;
  }

  /**
   * Sekme menüsündeki "Bu sekmeyi sansürle" (1.4.0): açık adres listeye eklenir ve sekme anında
   * uyarı kartına döner. Adres henüz yüklenmemişse (about:blank) sansürlenecek bir şey yoktur.
   * @returns {{ok?: boolean, already?: boolean, host?: string, message?: string, error?: string} & ReturnType<TabManager['snapshot']>}
   */
  censorTab(id = this.activeId) {
    const tab = this.tabs.get(id);
    if (!tab) return { error: lang.t('tab.missing'), ...this.snapshot() };
    if (tab.censored) return { ok: true, already: true, ...this.snapshot() };
    const url = tab.url || '';
    const host = censor.hostOf(url);
    if (!host || !/^https?:\/\//i.test(url)) return { error: lang.t('censor.noAddress'), ...this.snapshot() };
    const res = censor.add(url);
    if (res.error && !res.already) return { error: res.error, ...this.snapshot() };
    this.#censorTab(tab, 'rule');
    this.#sync();
    return { ok: true, host, message: res.error ?? '', ...this.snapshot() };
  }

  /**
   * Sekmenin sansürünü kaldırır. Kart, adresi bilmiyor (bilmesi de gerekmiyor), o yüzden kural
   * burada, sekme kimliği üzerinden düşürülür; PIN kuruluyysa `options.pin` ister.
   * @returns {{ok?: boolean, already?: boolean, host?: string, error?: string} & ReturnType<TabManager['snapshot']>}
   */
  uncensorTab(id = this.activeId, options = {}) {
    const tab = this.tabs.get(id);
    if (!tab) return { error: lang.t('tab.missing'), ...this.snapshot() };
    if (!tab.censored) return { ok: true, already: true, ...this.snapshot() };
    /* Süre limitiyle kapanmış sekmede kural yerinde kalır: limiti kişi kaldırmak değil beklemek
       ister. Limit sonraki turda hâlâ dolmuşsa sekme açılmaz. */
    if (tab.censoredBy !== 'time') {
      const gate = censor.removeFor(tab.url, options);
      if (gate.error) return { error: gate.error, ...this.snapshot() };
    }
    /* Kural gitti; süre limiti hâlâ doluysa sekme yine açılmaz. */
    if (censor.overBudget(censor.hostOf(tab.url))) {
      tab.censoredBy = 'time';
      return { error: lang.t('censor.overLimit'), ...this.snapshot() };
    }
    tab.censored = false;
    tab.censoredBy = '';
    tab.crashed = false;
    this.#buildView(tab, tab.url);
    const wc = this.#wc(tab);
    if (wc && /^https?:\/\//i.test(tab.url || '')) wc.loadURL(tab.url).catch(() => {});
    if (this.activeId === id) this.#makeActive(id);
    this.#sync();
    return { ok: true, ...this.snapshot() };
  }

  /**
   * Görünür sekmenin alanına günlük süreyi yazar. Yalnızca pencere odaklıyken sayılır: sekmeyi
   * arka planda açık bırakmak limit yakmaz. Limit dolan sekme aynı turda sansürlenir.
   * @returns {{counted: number, host?: string, seconds?: number}}
   */
  accrueUsage() {
    if (this.disposed) return { counted: 0 };
    const win = this.getWindow();
    if (!win || win.isDestroyed() || !win.isFocused()) return { counted: 0 };
    const tab = this.tabs.get(this.attached ?? this.activeId);
    if (!tab || tab.censored || !this.#wc(tab)) return { counted: 0 };
    const host = censor.hostOf(tab.url);
    if (!host || !censor.budgetFor(host)) return { counted: 0 };
    const res = censor.addUsage(host, Math.round(USAGE_TICK_MS / 1000));
    if (censor.overBudget(host)) {
      this.#censorTab(tab, 'time');
      this.emit('tabs:censored', { id: tab.id, by: 'time' });
      this.#sync();
    }
    return { counted: 1, host, seconds: res.seconds };
  }

  /* --------------------------------------------------- tear-off windows (0.8.0) */

  /** Test/UI accessor: the BrowserWindow a tab was torn off into, if any. */
  detachedWindow(id) {
    return this.detached.get(id) ?? null;
  }

  /** Test/UI accessor: the raw view, so a check can prove which window owns it now. */
  viewOf(id) {
    return this.tabs.get(id)?.view ?? null;
  }

  #fitTo(child, view) {
    if (!child || child.isDestroyed()) return;
    const box = child.getContentBounds();
    try {
      view.setBounds({ x: 0, y: 0, width: Math.max(0, box.width), height: Math.max(0, box.height) });
    } catch { /* view already moved elsewhere */ }
  }

  #focusDetached(id) {
    const child = this.detached.get(id);
    if (!child || child.isDestroyed()) return;
    // `--selftest` / `--shot=` never raises extra windows on the user's screen.
    if (!isQuiet()) child.show();
    child.focus();
  }

  /** Drop the per-detach listeners so a re-detach cannot stack a second set. */
  #teardown(tab) {
    if (typeof tab.teardown === 'function') tab.teardown();
    tab.teardown = null;
  }

  /**
   * Pull a tab into a independent window. The view is re-parented, never reloaded, so the
   * page keeps its state. The window is placed on the display nearest to `point` (the
   * cursor by default), which is what makes dragging a tab to a second monitor work.
   */
  detachToWindow(id = this.activeId, point = null) {
    const tab = this.tabs.get(id);
    if (!tab) return { error: lang.t('detach.notFound') };
    if (this.detached.has(id)) return { error: lang.t('detach.already') };
    const main = this.getWindow();
    if (!main || main.isDestroyed()) return { error: lang.t('detach.noWindow') };
    /* Uyuyan sekme (1.3.0): ayrı pencereye taşınmadan önce taze görünümüyle uyandırılır. */
    if (tab.sleeping) this.#wake(tab);
    /* Sansürlü sekme (1.4.0): taşınacak sayfa yok, uyarı kartı şeride bağlı. */
    if (tab.censored) return { error: lang.t('censor.detached') };

    const anchor = Number.isFinite(point?.x) && Number.isFinite(point?.y) ? point : screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(anchor).workArea;
    const width = Math.max(640, Math.round(area.width * 0.68));
    const height = Math.max(460, Math.round(area.height * 0.74));
    const child = new BrowserWindow({
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y + (area.height - height) / 2),
      width,
      height,
      minWidth: 480,
      minHeight: 360,
      show: false,
      title: tab.title || 'Novus sekmesi',
      icon: this.windowIcon,
      backgroundColor: '#0b0f14',
      autoHideMenuBar: true,
    });

    // Hand the view over: out of the main window, into the new one.
    if (this.attached === id) {
      try {
        main.contentView.removeChildView(tab.view);
      } catch { /* already detached */ }
      this.attached = null;
    }
    this.detached.set(id, child);
    try {
      child.contentView.addChildView(tab.view);
    } catch { /* window already gone */ }
    this.#fitTo(child, tab.view);

    const wc = tab.view.webContents;
    const onResize = () => this.#fitTo(child, tab.view);
    child.on('resize', onResize);
    // The user closed the extra window: that is the tab being closed. `reattachToMain`
    // and `close` delete the map entry first, so their own window teardown lands here as
    // a no-op — otherwise pulling a tab back would immediately close it.
    child.on('closed', () => {
      if (this.detached.get(id) !== child) return;
      this.detached.delete(id);
      this.#teardown(tab);
      /* Pencerenin kapatılması kullanıcının kendi kararı; sabit sekme de bu yolla kapanır. */
      if (!this.disposed && this.tabs.has(id)) this.close(id, { force: true });
    });

    // Shortcuts the page would otherwise lose outside the Novus shell.
    const onInput = (_event, input) => {
      if (input.type !== 'keyDown' || !this.detached.has(id)) return;
      const mod = input.control || input.meta;
      if (mod && input.key.toLowerCase() === 'w') {
        this.close(id);
      } else if (input.key === 'F5') {
        wc.reload();
      } else if (input.alt && input.key === 'ArrowLeft' && wc.canGoBack()) {
        wc.goBack();
      } else if (input.alt && input.key === 'ArrowRight' && wc.canGoForward()) {
        wc.goForward();
      }
    };
    // A native menu, because the renderer's tab strip is not in this window.
    const onMenu = () => {
      Menu.buildFromTemplate([
        { label: lang.t('tabmenu.back'), enabled: wc.canGoBack(), click: () => wc.goBack() },
        { label: lang.t('tabmenu.forward'), enabled: wc.canGoForward(), click: () => wc.goForward() },
        { label: lang.t('tabmenu.reload'), accelerator: 'F5', click: () => wc.reload() },
        { type: 'separator' },
        { label: lang.t('tabmenu.reattach'), click: () => this.reattachToMain(id) },
        { label: lang.t('tabmenu.close'), click: () => this.close(id) },
      ]).popup({ window: child });
    };
    wc.on('before-input-event', onInput);
    wc.on('context-menu', onMenu);
    tab.teardown = () => {
      wc.removeListener('before-input-event', onInput);
      wc.removeListener('context-menu', onMenu);
    };

    // Focus moved away from the torn-off tab: pick a neighbour for the main window.
    if (this.activeId === id) {
      const next = this.order.find((other) => other !== id && !this.detached.has(other));
      this.activeId = next ?? null;
      if (next != null) this.#makeActive(next);
    }
    if (!isQuiet()) child.show();
    this.#sync();
    return { ok: true, windowId: child.id, activeId: this.activeId };
  }

  /** Bring a torn-off tab back into the Novus window and close its extra window. */
  reattachToMain(id = this.activeId) {
    const tab = this.tabs.get(id);
    if (!tab) return { error: lang.t('detach.notFound') };
    const child = this.detached.get(id);
    if (!child) return { error: lang.t('detach.notDetached') };
    try {
      child.contentView.removeChildView(tab.view);
    } catch { /* already gone */ }
    this.detached.delete(id);
    this.#teardown(tab);
    if (!child.isDestroyed()) child.close();
    this.activeId = id;
    this.#makeActive(id);
    this.#sync();
    if (this.lastDetached === id) this.lastDetached = null;
    return { ok: true, ...this.snapshot() };
  }

  /**
   * Ctrl+Shift+D (0.9.0): the keyboard-equivalent path for people who cannot drag a tab
   * out with the mouse. Detaches the active tab, or pulls it back when it is already out.
   *
   * Detaching moves `activeId` to a neighbour, so the shortcut alone would create one extra
   * window per press instead of undoing itself. `lastDetached` is the memory that makes the
   * second press mean "come back".
   */
  toggleDetach(id = this.activeId) {
    if (!this.order.length) return { error: lang.t('detach.none') };
    const target = this.detached.has(id) ? id
      : (this.lastDetached != null && this.detached.has(this.lastDetached) ? this.lastDetached : id);
    if (this.detached.has(target)) {
      const res = this.reattachToMain(target);
      if (res?.error) return res;
      return { ...res, detached: false, reattached: true, id: target };
    }
    const res = this.detachToWindow(target);
    if (res?.error) return res;
    this.lastDetached = target;
    return { ...res, detached: true, reattached: false, id: target };
  }

  /** Quit path: torn-off windows must not keep the process alive. */
  closeDetached() {
    this.disposed = true;
    for (const [id, child] of [...this.detached]) {
      this.detached.delete(id);
      try {
        if (!child.isDestroyed()) child.destroy();
      } catch { /* already gone */ }
    }
  }

  close(id, options = {}) {
    const tab = this.tabs.get(id);
    if (!tab) return this.snapshot();
    /* Sabit sekme kazayla kapanmaz (1.2.0): önce sabitleme kaldırılır. `force` yalnızca
       disposeAll ve koparılmış pencerenin kapatılması gibi açık yollar içindir. */
    if (tab.pinned && !options.force) return this.snapshot();
    // A torn-off tab is closed through its own window (the 'closed' handler is guarded
    // by the map lookup above, so deleting the entry first stops the recursion).
    const child = this.detached.get(id);
    if (child) {
      this.detached.delete(id);
      try {
        if (tab.view) child.contentView.removeChildView(tab.view);
      } catch { /* already gone */ }
      this.#teardown(tab);
      if (!child.isDestroyed()) child.close();
    }
    const win = this.getWindow();
    if (win && this.attached === id) {
      try {
        if (tab.view) win.contentView.removeChildView(tab.view);
      } catch { /* ignore */ }
      this.attached = null;
    }
    // Prefer the tab to the right of the closed one, so Ctrl+W feels predictable.
    const index = this.order.indexOf(id);
    const neighbour = this.order[index + 1] ?? this.order[index - 1] ?? null;
    /* Ctrl+Shift+T (1.3.0): kapanan her gezilebilir sekme yığına düşer; about:blank geri açılmaz.
       Gizli sekme (1.4.0) hiçbir yere not bırakmaz, sansürlü sekme (1.4.0) geri açılsa da yine
       sansürleneceği için yığına yazılmaz. */
    if (!this.disposed && !tab.private && !tab.censored && /^https?:\/\//i.test(tab.url || '')) {
      this.closedStack.push({ url: tab.url, title: tab.title || '' });
      if (this.closedStack.length > CLOSED_LIMIT) this.closedStack.splice(0, this.closedStack.length - CLOSED_LIMIT);
    }
    this.order = this.order.filter((x) => x !== id);
    this.tabs.delete(id);
    audio.forget(id);
    try {
      tab.view?.webContents.close();
    } catch { /* ignore */ }
    tab.view = null;

    if (this.activeId === id) {
      this.activeId = this.order.includes(neighbour) ? neighbour : (this.order[0] ?? null);
      if (this.activeId != null) this.#makeActive(this.activeId);
    }
    this.#sync();
    return this.snapshot();
  }

  /**
   * Ctrl+Shift+T (1.3.0): en son kapanan sekmeyi geri açar. Sekme sınırına takılan satır yığında
   * kalır, böylece kullanıcı bir sekme kapatınca aynı kısayol yeniden dener.
   * @returns {{ok?: boolean, id?: number, url?: string, closed?: number, error?: string, empty?: boolean}}
   */
  reopenClosed() {
    while (this.closedStack.length) {
      const entry = this.closedStack[this.closedStack.length - 1];
      if (!entry || !/^https?:\/\//i.test(entry.url || '')) {
        this.closedStack.pop();
        continue;
      }
      const res = this.createTab(entry.url, { title: entry.title || undefined, activate: true });
      if (res?.error) return { error: res.error };
      this.closedStack.pop();
      return { ok: true, id: res.id, url: entry.url, closed: this.closedStack.length };
    }
    return { error: lang.t('tab.reopenNone'), empty: true, closed: 0 };
  }

  /* ----------------------------------------------------------- workspaces (1.3.0) */

  /**
   * Çalışma alanı uygula. `replace`: açık sekmeler kapatılır (kapananlar Ctrl+Shift+T yığınına düşer,
   * böylece yanlış kümeye geçen kullanıcı sekmelerini tek tek geri alabilir), küme sabitler solda
   * olacak şekilde kurulur ve ilk normal sekme etkinleşir; yalnızca o sekme yüklenir, diğerleri ilk
   * tıklanışta açılır — oturum geri yüklemesiyle aynı yol. `append`: yer varsa küme mevcut şeridin
   * arkasına eklenir, etkin sekme değişmez.
   * @param {Array<{url:string, title?:string, pinned?:boolean}>} entries
   * @param {'replace'|'append'} [mode]
   * @returns {{ok?: boolean, mode?: string, added?: number, closed?: number, skipped?: number, activeId?: number|null, error?: string}}
   */
  applyWorkspace(entries, mode = 'replace') {
    const clean = (Array.isArray(entries) ? entries : [])
      .map((entry) => ({
        url: resolveAddress(entry?.url),
        title: String(entry?.title ?? '').trim(),
        pinned: Boolean(entry?.pinned),
      }))
      .filter((entry) => RESTORABLE.test(entry.url))
      .slice(0, TAB_LIMIT);
    if (!clean.length) return { error: lang.t('ws.errEmpty') };
    const ids = [];
    let skipped = 0;
    if (mode === 'append') {
      const room = Math.max(0, TAB_LIMIT - this.order.length);
      const use = clean.slice(0, room);
      skipped = clean.length - use.length;
      if (!use.length) return { error: lang.t('tab.limit', { limit: TAB_LIMIT }) };
      for (const entry of use) {
        const res = this.createTab(entry.url, { defer: true, title: entry.title || undefined, pinned: entry.pinned, activate: false });
        if (res?.id != null) ids.push(res.id);
        else skipped += 1;
      }
      this.#sync();
      return { ok: ids.length > 0, mode: 'append', added: ids.length, skipped, activeId: this.activeId };
    }
    const ordered = [...clean.filter((entry) => entry.pinned), ...clean.filter((entry) => !entry.pinned)];
    let closed = 0;
    this.restoring = true;
    try {
      for (const id of [...this.order]) {
        const before = this.tabs.size;
        this.close(id, { force: true });
        if (this.tabs.size < before) closed += 1;
      }
      for (const entry of ordered) {
        const res = this.createTab(entry.url, { defer: true, title: entry.title || undefined, pinned: entry.pinned, activate: false });
        if (res?.id != null) ids.push(res.id);
        else skipped += 1;
      }
    } finally {
      this.restoring = false;
    }
    /* Etkinleştirme `restoring` kapandıktan sonra: `#makeActive` bekleyen adresi ancak o zaman yükler. */
    if (ids.length) {
      const firstNormal = ids.find((id) => !this.tabs.get(id)?.pinned);
      this.activate(firstNormal ?? ids[0]);
    }
    this.#sync();
    return { ok: ids.length > 0, mode: 'replace', added: ids.length, closed, skipped, activeId: this.activeId };
  }

  #withActive(fn) {
    const tab = this.tabs.get(this.activeId);
    if (!tab) return null;
    const wc = this.#wc(tab);
    if (!wc) return null;
    fn(tab, wc);
    return tab;
  }

  navigate(url, id = this.activeId) {
    const tab = this.tabs.get(id);
    if (!tab) return { ok: false, error: lang.t('tab.missing') };
    /* Sansür kapısı (1.4.0): adres çubuğundan yazılan adres de aynı kurala takılır. */
    const reason = this.#censorReason(url);
    if (reason) {
      tab.url = url;
      this.#censorTab(tab, reason);
      this.emit('tabs:censored', { id, by: reason });
      this.#sync();
      return { ok: true, censored: true, by: reason };
    }
    /* Sansürlü sekme serbest bir adrese sürülüyse (1.4.0) kart kapanır, sayfa oraya gider: kullanıcı
       listeden çıkarmadan da o sekmeden çıkabilir, liste ise yerinde kalır. */
    if (tab.censored) {
      tab.censored = false;
      tab.censoredBy = '';
      tab.crashed = false;
      this.#buildView(tab, url);
      if (this.activeId === id) this.#makeActive(id);
    }
    tab.crashed = false;
    // An explicit address beats the one the session restore parked.
    tab.pendingUrl = '';
    /* Uyuyan sekmede görünüm yoktur (1.3.0): adres tazelenir, sekme uyandığında yüklenir. */
    if (tab.sleeping) {
      tab.url = url;
      this.#sync();
      return { ok: true };
    }
    const wc = this.#wc(tab);
    if (!wc) return { ok: false, error: lang.t('tab.missing') };
    wc.loadURL(url).catch((err) => {
      this.emit('tabs:error', { id: tab.id, message: err.message });
    });
    return { ok: true };
  }

  back() {
    const tab = this.#withActive((_t, wc) => wc.goBack());
    return Boolean(tab);
  }

  forward() {
    const tab = this.#withActive((_t, wc) => wc.goForward());
    return Boolean(tab);
  }

  reload() {
    const tab = this.#withActive((_t, wc) => wc.reload());
    return Boolean(tab);
  }

  stop() {
    const tab = this.#withActive((_t, wc) => wc.stop());
    return Boolean(tab);
  }

  zoom(direction) {
    const tab = this.#withActive((_t, wc) => {
      const current = wc.getZoomFactor();
      const next = Math.min(3, Math.max(0.5, current + direction * 0.1));
      wc.setZoomFactor(Number(next.toFixed(2)));
    });
    return Boolean(tab);
  }

  /* --------------------------------------------------------- find in page (1.2.0) */

  /**
   * Sayfada metin arar. `options.fresh` yeni bir arama oturumu başlatır; `options.forward: false`
   * geriye doğru adımlar. (Electron'un `findNext` bayrağı "yeni oturum başlat" demektir — adının
   * tersine — bu yüzden köprü `fresh` diye konuşur.) Sonuç `tabs:found` olayıyla geri döner.
   * @returns {{ok: boolean, id?: number, requestId?: number}}
   */
  find(text, options = {}) {
    const id = options.id ?? this.activeId;
    const tab = this.tabs.get(id);
    if (!tab) return { ok: false, requestId: 0, activeMatchOrdinal: 0, matches: 0 };
    const wc = this.#wc(tab);
    if (!wc) return { ok: false, requestId: 0, activeMatchOrdinal: 0, matches: 0 };
    const query = String(text ?? '');
    if (!query) {
      /* Bul çubuğu kapandı: sekme artık uyku muafiyetine ihtiyaç duymaz (1.3.0). */
      tab.finding = false;
      try {
        wc.stopFindInPage('clearSelection');
      } catch { /* crashed renderer */ }
      return { ok: true, id, requestId: 0, activeMatchOrdinal: 0, matches: 0 };
    }
    /* 1.3.0: aranan sekme boşta uyutulmaz. */
    tab.finding = true;
    const requestId = wc.findInPage(query, {
      forward: options.forward !== false,
      findNext: Boolean(options.fresh),
      matchCase: Boolean(options.matchCase),
    });
    return { ok: true, id, requestId };
  }

  /** Vurguyu kaldırır (Escape / sekme değişimi). `action` Electron'un üç değerinden biri. */
  stopFind(action = 'clearSelection') {
    const allowed = action === 'keepSelection' || action === 'activateSelection' ? action : 'clearSelection';
    const tab = this.tabs.get(this.activeId);
    if (!tab) return { ok: false };
    tab.finding = false;
    const wc = this.#wc(tab);
    if (!wc) return { ok: false };
    try {
      wc.stopFindInPage(allowed);
    } catch { /* crashed renderer */ }
    return { ok: true };
  }

  activeUrl() {
    return this.tabs.get(this.activeId)?.url ?? '';
  }

  /** Renderer reports the DIP rectangle that the page area should occupy. */
  setBounds(bounds) {
    const next = {
      x: Math.round(Number(bounds?.x) || 0),
      y: Math.round(Number(bounds?.y) || 0),
      width: Math.max(0, Math.round(Number(bounds?.width) || 0)),
      height: Math.max(0, Math.round(Number(bounds?.height) || 0)),
    };
    this.bounds = next;
    const tab = this.tabs.get(this.attached ?? this.activeId);
    if (tab?.view) tab.view.setBounds(next);
    return next;
  }

  /** Called when the user leaves the Browser page: detach pages, keep them loaded. */
  detach() {
    const win = this.getWindow();
    if (!win || !this.attached) return;
    const tab = this.tabs.get(this.attached);
    if (tab?.view) {
      try {
        win.contentView.removeChildView(tab.view);
      } catch { /* ignore */ }
    }
    this.attached = null;
  }

  reattach() {
    if (this.activeId != null) this.#makeActive(this.activeId);
  }

  disposeAll() {
    for (const id of [...this.order]) this.close(id, { force: true });
  }
}

/**
 * Where the window should reopen (1.0.0). The saved rectangle is dropped when it no longer sits
 * on a screen — a docked laptop or an unplugged monitor must not reopen Novus off-screen, where
 * the only way back is the window menu.
 * @returns {{x:number,y:number,width:number,height:number,maximized:boolean}|null}
 */
function savedWindowBounds() {
  const box = store.get().session?.window;
  if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.y)) return null;
  const width = Math.max(1000, Number(box.width) || 1340);
  const height = Math.max(640, Number(box.height) || 880);
  const onScreen = screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    /* Only a corner has to be reachable; a window dragged mostly off the edge still counts. */
    return box.x + 160 > area.x && box.x < area.x + area.width - 160
      && box.y + 40 > area.y && box.y < area.y + area.height - 40;
  });
  if (!onScreen) return null;
  return { x: Math.round(box.x), y: Math.round(box.y), width, height, maximized: Boolean(box.maximized) };
}

module.exports = { TabManager, TAB_LIMIT, savedWindowBounds, resolveAddress };
