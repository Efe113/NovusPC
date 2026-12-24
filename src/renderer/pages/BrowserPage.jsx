import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useNovus } from '../lib/store';
import { useRoute } from '../lib/router';
import { cn } from '../lib/cn';
import { useT } from '../lib/i18n';
import { useOverlay, useOverlayCount } from '../lib/overlay';
import { useFullscreen } from '../lib/fullscreen';
import { fmtAgo, fmtBytes, localeTag, pct } from '../lib/format';
import { EVENTS, listen, takeHistoryRequest, takeNotesRequest } from '../lib/bus';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Badge } from '../components/ui/badge';
import { Icon, SiteLogo } from '../components/icons';
import { Select } from '../components/ui/select';
import { EmptyState } from '../components/ui/misc';
import { Slider, Tooltip } from '../components/ui/controls';
import { TAB_LAYOUTS, TabDetachZone, TabRail, TabStrip, TabSwitcher, isTabLayout, layoutHint, layoutName } from '../components/browser/TabStrip';

/**
 * Embedded browsing. The page pixels themselves are a native WebContentsView:
 * this component only paints the chrome and keeps reporting the host rectangle,
 * which the main process uses to position and to hide the view on page change.
 *
 * The chrome comes in five structures (Ayarlar → Sekme görünümü); `vertical` and
 * `switcher` change the geometry, so the host rectangle is re-measured on change.
 *
 * 0.7.0 adds browser fullscreen (the shell hides the rail + topbar, the strip stays,
 * a peek button brings the rail back) and a right-click tab menu.
 *
 * 0.8.0 adds tearing a tab out into its own window: drag it onto the drop zone (or use the
 * tab menu), and the same native view is re-parented by the main process — no reload.
 */
export default function BrowserPage() {
  const t = useT();
  const { navigate } = useRoute();
  const { browsers, settings, setSettings } = useNovus();
  const [fullscreen, setFullscreenUi] = useFullscreen();
  const [snapshot, setSnapshot] = useState({ tabs: [], activeId: null });
  const [address, setAddress] = useState('');
  const [sendTo, setSendTo] = useState('default');
  const [menu, setMenu] = useState(null);
  /*
   * Ses yükseltici (1.1.0): the levels live in main, because that is where the tab is. Only the value
   * currently under the finger is kept here, so a drag never waits for a round trip.
   */
  const [boost, setBoost] = useState(null);
  const [draftGain, setDraftGain] = useState(null);
  const boostTimer = useRef(null);
  /* Id of the tab currently being dragged, which is what opens the tear-off drop zone. */
  const [dragTab, setDragTab] = useState(null);
  /*
   * İndirme yöneticisi (1.2.0): the list lives in main and reaches this page through
   * `downloads:changed`; the panel is plain DOM over the native page, so it rides the same overlay
   * counter as the tab menu and the view steps aside for as long as it is open.
   */
  const [downloads, setDownloads] = useState({ items: [], dir: '' });
  const [dlOpen, setDlOpen] = useState(false);
  const dlWrapRef = useRef(null);
  /*
   * Göz atma geçmişi (1.3.0): Ctrl+H ya da araç çubuğundaki saat düğmesi paneli açar. Panel
   * indirmeler gibi DOM üstünde durur ve overlay sayacıyla gömülü sayfayı kenara alır; kayıtlar
   * main'de tutulur, süzgeç `history:list` çağrısında uygulanır.
   */
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState([]);
  const [historyQuery, setHistoryQuery] = useState('');
  const histWrapRef = useRef(null);
  const histInputRef = useRef(null);
  /*
   * Çalışma alanları (1.3.0): adlandırılmış sekme kümeleri. Panel geçmiş gibi DOM üstünde durur ve
   * overlay sayacıyla gömülü sayfayı kenara alır; kayıtlar main'de tutulur, "Kaydet" açık şeridi
   * küme olarak saklar. Aç şeridi kümeyle değiştirir, Ekle sona katar.
   */
  const [wsOpen, setWsOpen] = useState(false);
  const [wsItems, setWsItems] = useState([]);
  const [wsName, setWsName] = useState('');
  const wsWrapRef = useRef(null);
  const wsInputRef = useRef(null);
  /*
   * Notlar (1.4.0): sekmeye ya da bağlantıya iliştirilen kısa metinler. Panel geçmişle aynı kalıbı
   * kullanır; kayıtlar main'de tutulur, süzgeç `notes:list` çağrısında uygulanır. `noteEdit` doluysa
   * yazı alanı mevcut satırı günceller, boşsa etkin adrese yeni not yazar.
   */
  const [notesOpen, setNotesOpen] = useState(false);
  const [noteItems, setNoteItems] = useState([]);
  const [noteQuery, setNoteQuery] = useState('');
  const [noteText, setNoteText] = useState('');
  const [noteEdit, setNoteEdit] = useState(null);
  const notesWrapRef = useRef(null);
  const notesInputRef = useRef(null);
  /*
   * Sansür (1.4.0): kart sekmenin adresini bilmez, bilmesi de gerekmez — main onu göndermez.
   * Listeyi koruyan bir PIN varsa kart kendi içinde sorar; `censorStatus` yalnızca bu kartın
   * ve uyarı satırlarının ihtiyaç duyduğu sayıları taşır.
   */
  const [censorStatus, setCensorStatus] = useState(null);
  const [censorPin, setCensorPin] = useState('');
  /*
   * Reklam engelleyici 2.0 (1.2.0): site başına izin listesi. Araç çubuğundaki kalkan, etkin sekmenin
   * alan adının izinli olup olmadığını gösterir; liste main'de tutulur ve her yanıtın içinde gelir.
   */
  const [adblockInfo, setAdblockInfo] = useState({ enabled: true, allowlist: [] });
  /*
   * Bul sayfası (1.2.0): Ctrl+F çubuğu açar. Çubuk araç çubuğunun altında, gömülü görünümün
   * dikdörtgeninin dışında DOM'da durur; vurgular sayfada görünür kalır, bu yüzden overlay
   * sayacına gerek yoktur. Eşleşme sayısı main'den `tabs:found` ile gelir.
   */
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findResult, setFindResult] = useState({ current: 0, total: 0 });
  const findInputRef = useRef(null);
  const findReqRef = useRef(0);
  const findTabRef = useRef(null);
  const hostRef = useRef(null);
  const lastBounds = useRef('');
  const editingRef = useRef(false);
  /*
   * Is the text in the bar the user's, or a mirror of the tab that happens to be visible?
   * The bar follows the active tab, and that mirror used to be read back as the address of a *new*
   * tab — so pressing "+" reopened the page you were already looking at (or the home page) instead of
   * the address the new tab was assigned. Anything typed lands here until it is submitted.
   */
  const typedRef = useRef(false);
  // While a popup is open the shell hides the native view, so this area is empty:
  // say so, but only after a beat so a quick click never flashes a notice.
  const overlays = useOverlayCount();

  const layout = isTabLayout(settings.tabLayout) ? settings.tabLayout : 'pills';
  const tabs = snapshot.tabs ?? [];
  const active = tabs.find((tab) => tab.id === snapshot.activeId);
  /* Kalkan yalnızca http(s) sayfasında görünür; about:blank ya da iç sayfalarda bir site yoktur. */
  const activeHost = (() => {
    const url = active?.url ?? '';
    if (!/^https?:\/\//i.test(url)) return '';
    try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
  })();
  const siteAllowed = Boolean(activeHost) && adblockInfo.allowlist.some((entry) => activeHost === entry || activeHost.endsWith(`.${entry}`));
  /* Sansür kartı (1.4.0): PIN kuruluysa ve liste bu oturumda henüz açılmadıysa kart girdi satırı gösterir. */
  const censorLocked = Boolean(censorStatus?.hasPin) && Boolean(censorStatus?.locked);

  const readBoost = useCallback(() => {
    api.audio.status().then(setBoost).catch(() => {});
  }, []);

  const readDownloads = useCallback(() => {
    api.downloads.list().then((next) => { if (next) setDownloads(next); }).catch(() => {});
  }, []);

  const readAdblock = useCallback(() => {
    api.adblock.status().then((info) => {
      if (info?.allowlist) setAdblockInfo({ enabled: Boolean(info.enabled), allowlist: info.allowlist });
    }).catch(() => {});
  }, []);

  const readHistory = useCallback(async (query = '') => {
    const res = await api.history.list(query).catch(() => null);
    if (res?.items) setHistoryItems(res.items);
  }, []);

  const showHistory = useCallback(() => {
    setHistoryOpen(true);
    setHistoryQuery('');
    readHistory('');
    requestAnimationFrame(() => histInputRef.current?.focus());
  }, [readHistory]);

  const toggleHistory = useCallback(() => {
    if (historyOpen) setHistoryOpen(false);
    else showHistory();
  }, [historyOpen, showHistory]);

  const readWorkspaces = useCallback(async () => {
    const res = await api.workspaces.list().catch(() => null);
    if (res?.items) setWsItems(res.items);
  }, []);

  const showWorkspaces = useCallback(() => {
    setWsOpen(true);
    setWsName('');
    readWorkspaces();
    requestAnimationFrame(() => wsInputRef.current?.focus());
  }, [readWorkspaces]);

  const toggleWorkspaces = useCallback(() => {
    if (wsOpen) setWsOpen(false);
    else showWorkspaces();
  }, [wsOpen, showWorkspaces]);

  /* Sansür durumu (1.4.0): kural sayısı, PIN ve günlük limitler tek çağıda gelir. */
  const readCensor = useCallback(async () => {
    const res = await api.censor.status().catch(() => null);
    if (res) setCensorStatus(res);
  }, []);

  const readNotes = useCallback(async (query = '') => {
    const res = await api.notes.list(query).catch(() => null);
    if (res?.items) setNoteItems(res.items);
  }, []);

  const showNotes = useCallback(() => {
    setNotesOpen(true);
    setNoteQuery('');
    setNoteEdit(null);
    setNoteText('');
    readNotes('');
    requestAnimationFrame(() => notesInputRef.current?.focus());
  }, [readNotes]);

  const toggleNotes = useCallback(() => {
    if (notesOpen) setNotesOpen(false);
    else showNotes();
  }, [notesOpen, showNotes]);

  /* Ctrl+Shift+T (1.3.0): son kapanan sekmeyi geri açar; boş yığın bilgi, sınır hatası uyarı verir. */
  const reopenClosed = useCallback(async () => {
    const res = await api.tabs.reopenClosed().catch(() => null);
    if (res?.empty) toast.info(res.error);
    else if (res?.error) toast.error(res.error);
    return res;
  }, []);

  useEffect(() => {
    readDownloads();
    const offChanged = api.downloads.onChanged((next) => { if (next) setDownloads(next); });
    const offDone = api.downloads.onDone((info) => {
      if (info?.state === 'completed') toast.success(t('dl.doneToast', { name: info.filename }));
      else if (info?.state === 'interrupted') toast.error(t('dl.failedToast', { name: info.filename }));
    });
    return () => {
      offChanged?.();
      offDone?.();
    };
  }, [readDownloads, t]);

  /* İzin listesi main'de tutulur; sayfa açılınca bir kez okunur, sonraki her değişiklik yanıtla gelir. */
  useEffect(readAdblock, [readAdblock]);

  /* Sansür listesi de main'de durur (1.4.0): kart açılınca ve her eylemden sonra tazelenir.
     `readCensor` async olduğu için doğrudan verilemez — dönen söz React'e temizleme işlevi
     olarak görünür ve sayfa kapanırken "is not a function" ile ağacı devirir. */
  useEffect(() => { readCensor(); }, [readCensor]);

  /* Site kalkanı (1.2.0): izin listesini çevirir ve sayfayı tazeler, böylece değişiklik bir sonraki
     yüklemede değil hemen görünür olur. */
  const toggleSiteBlock = async () => {
    if (!activeHost) return;
    const res = siteAllowed
      ? await api.adblock.unallowHost(activeHost).catch(() => null)
      : await api.adblock.allowHost(activeHost).catch(() => null);
    if (!res) return;
    if (res.error) {
      toast.error(res.error);
      return;
    }
    if (res.allowlist) setAdblockInfo({ enabled: Boolean(res.enabled), allowlist: res.allowlist });
    api.tabs.reload().catch(() => {});
  };

  const pushFind = useCallback(async (text, options = {}) => {
    const id = snapshot.activeId;
    if (id == null) return null;
    if (!text) {
      findReqRef.current = 0;
      setFindResult({ current: 0, total: 0 });
      return api.tabs.stopFind('clearSelection').catch(() => null);
    }
    if (options.fresh) {
      /* Yeni sorguda eski sayı ekranda kalmasın; sonuç gelene kadar “eşleşme yok” görünür. */
      findReqRef.current = 0;
      setFindResult({ current: 0, total: 0 });
    }
    const res = await api.tabs.find(id, text, options).catch(() => null);
    if (res?.requestId) findReqRef.current = res.requestId;
    return res;
  }, [snapshot.activeId]);

  /* Bul sayfası sonucu main'den `tabs:found` ile gelir; eski bir isteğin geç kalan yanıtı sayacı bozmasın. */
  useEffect(() => {
    const offFound = api.tabs.onFound((info) => {
      if (!info || info.requestId !== findReqRef.current) return;
      setFindResult({ current: info.activeMatchOrdinal || 0, total: info.matches || 0 });
    });
    return () => offFound?.();
  }, []);

  useEffect(() => {
    readBoost();
    return () => {
      if (boostTimer.current) clearTimeout(boostTimer.current);
    };
  }, [readBoost]);

  /* A tab that has just appeared or taken focus may only now have handed its document to main. */
  useEffect(readBoost, [snapshot.activeId, tabs.length, readBoost]);

  const boostRows = boost?.tabs ?? [];
  const boostRow = boostRows.find((entry) => entry.id === active?.id) ?? null;
  /* The tab's own knob, or a neutral one while main has not answered yet. */
  const shownGain = draftGain && draftGain.id === active?.id ? draftGain.value : boostRow?.gain ?? 100;
  const boostLive = Boolean(boost?.enabled) && Number(boost?.master ?? 100) !== 100;
  /*
   * One word for what the page itself reported, so the knob can say "working" without a sentence —
   * `gesture` and `tainted` are the two cases where Chromium refuses the graph, and the hint text carries
   * the remedy instead of a silent, dead slider.
   */
  const boostState = boost?.enabled === false
    ? 'off'
    : boostRow?.reason === 'gesture-needed' || boostRow?.reason === 'no-audio-context' || boostRow?.reason === 'graph-refused'
      ? 'gesture'
      : boostRow?.reason === 'cross-origin-media'
        ? 'tainted'
        : boostRow?.engaged
          ? 'live'
          : shownGain !== 100 || boostLive
            ? 'pending'
            : 'idle';

  /**
   * Moving the knob repaints instantly and reaches the page 140 ms later: a slider fires dozens of
   * events a second, and each one would otherwise inject a script into the tab.
   */
  const pushGain = (value) => {
    const id = active?.id;
    if (id == null) return;
    setDraftGain({ id, value });
    if (boostTimer.current) clearTimeout(boostTimer.current);
    boostTimer.current = setTimeout(async () => {
      boostTimer.current = null;
      const res = await api.audio.setTab(id, value).catch(() => null);
      if (res?.error) toast.error(res.error);
      else if (res) setBoost(res);
      setDraftGain(null);
    }, 140);
  };

  const resetGain = async () => {
    const id = active?.id;
    if (id == null) return;
    if (boostTimer.current) {
      clearTimeout(boostTimer.current);
      boostTimer.current = null;
    }
    setDraftGain(null);
    const res = await api.audio.resetTab(id).catch(() => null);
    if (res?.error) toast.error(res.error);
    else if (res) {
      setBoost(res);
      toast.success(t('brw.boostResetToast', { percent: 100 }));
    }
  };

  const pushBounds = useCallback(() => {
    const node = hostRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const bounds = { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) };
    const key = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`;
    if (key === lastBounds.current) return;
    lastBounds.current = key;
    api.tabs.setBounds(bounds);
  }, []);

  const refresh = useCallback(async () => {
    const next = await api.tabs.list();
    if (!next) return;
    setSnapshot(next);
    const current = next.tabs.find((tab) => tab.id === next.activeId);
    if (current && !editingRef.current && !typedRef.current) setAddress(current.url === 'about:blank' ? '' : current.url);
  }, []);

  useEffect(() => {
    refresh();
    const off = api.tabs.onChanged((next) => {
      setSnapshot(next);
      const current = next?.tabs?.find((tab) => tab.id === next.activeId);
      if (current && !editingRef.current && !typedRef.current) setAddress(current.url === 'about:blank' ? '' : current.url);
    });
    const offError = api.tabs.onError(({ message }) => toast.error(t('brw.errorToast', { message })));
    /* Sansürlenen sekme (1.4.0): süre limiti ya da yeni bir kural sayfayı kapattığında satırın dili. */
    const offCensored = api.tabs.onCensored(({ by }) => {
      toast.info(by === 'time' ? t('censor.timeToast') : t('censor.appliedToast'));
      readCensor();
    });
    // Attaching/detaching the native view belongs to AppShell: it also has to happen
    // when a popup opens, and this page unmounts before that effect can be raced.
    return () => {
      off?.();
      offError?.();
      offCensored?.();
    };
  }, [refresh, t, readCensor]);

  useEffect(() => {
    const node = hostRef.current;
    if (!node || !window.ResizeObserver) return undefined;
    const observer = new ResizeObserver(() => {
      lastBounds.current = '';
      pushBounds();
    });
    observer.observe(node);
    window.addEventListener('resize', pushBounds);
    pushBounds();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', pushBounds);
    };
  }, [pushBounds]);

  // A structure change can move the host without resizing it, which the observer
  // would miss entirely — so ask for a fresh measurement ourselves.
  useEffect(() => {
    lastBounds.current = '';
    const raf = requestAnimationFrame(() => pushBounds());
    return () => cancelAnimationFrame(raf);
  }, [layout, pushBounds]);

  const cycle = useCallback((step) => {
    if (!tabs.length) return;
    const index = tabs.findIndex((tab) => tab.id === snapshot.activeId);
    const next = tabs[(index + step + tabs.length) % tabs.length];
    if (next) api.tabs.activate(next.id);
  }, [tabs, snapshot.activeId]);

  // Tab navigation belongs to this page: Ctrl+Tab cycles, Ctrl+1…9 jumps.
  useEffect(() => {
    const onKey = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      if (event.key === 'Tab') {
        event.preventDefault();
        cycle(event.shiftKey ? -1 : 1);
      } else if (/^[1-9]$/.test(event.key)) {
        const target = tabs[Number(event.key) - 1];
        if (target) {
          event.preventDefault();
          api.tabs.activate(target.id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cycle, tabs]);

  /* Bul sayfası (1.2.0): Ctrl+F çubuğu açar ya da odağı ona geri verir. */
  useEffect(() => {
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f') {
        if (!active) return;
        event.preventDefault();
        setFindOpen(true);
        const input = findInputRef.current;
        if (input) {
          input.focus();
          input.select();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    setFindResult({ current: 0, total: 0 });
    findReqRef.current = 0;
    api.tabs.stopFind('clearSelection').catch(() => {});
  }, []);

  const stepFind = useCallback((forward) => {
    if (!findQuery) return;
    pushFind(findQuery, { fresh: false, forward });
  }, [findQuery, pushFind]);

  /* Çubuk açılınca girdi odaklanır; elde önceki bir sorgu varsa hemen aranır. */
  useEffect(() => {
    if (!findOpen) return;
    const input = findInputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
    if (findQuery) pushFind(findQuery, { fresh: true });
  }, [findOpen]);

  /* Sekme değişince açık çubuk yeni sayfada aynı sorguyu baştan arar; sayaç önceki sayfadan kalmaz. */
  useEffect(() => {
    const previous = findTabRef.current;
    findTabRef.current = snapshot.activeId;
    if (previous === snapshot.activeId || !findOpen) return;
    if (snapshot.activeId == null) {
      findReqRef.current = 0;
      setFindResult({ current: 0, total: 0 });
      return;
    }
    if (findQuery) pushFind(findQuery, { fresh: true });
    else setFindResult({ current: 0, total: 0 });
  }, [snapshot.activeId, findOpen, findQuery, pushFind]);

  const openHistoryRow = async (row) => {
    setHistoryOpen(false);
    typedRef.current = false;
    const res = snapshot.activeId
      ? await api.tabs.navigate(row.url).catch(() => null)
      : await api.tabs.create(row.url, { activate: true }).catch(() => null);
    if (res?.error) toast.error(res.error);
    setTimeout(refresh, 150);
  };

  const removeHistoryRow = async (id) => {
    setHistoryItems((prev) => prev.filter((row) => row.id !== id));
    const res = await api.history.remove(id).catch(() => null);
    if (res?.ok) toast.success(t('hist.removed'));
  };

  const clearHistoryRows = async () => {
    const res = await api.history.clear().catch(() => null);
    if (res?.ok) {
      setHistoryItems([]);
      toast.success(t('hist.cleared'));
    }
  };

  const saveWorkspace = async () => {
    const name = wsName.trim();
    if (!name) {
      toast.error(t('ws.errName'));
      return;
    }
    const res = await api.workspaces.save(name).catch(() => null);
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    if (res?.items) setWsItems(res.items);
    setWsName('');
    toast.success(res?.updated ? t('ws.updated', { name }) : t('ws.saved', { name }));
  };

  /* Çalışma alanı uygula (1.3.0): `replace` şeridi kümeyle değiştirir (kapananlar Ctrl+Shift+T
     yığınında kalır), `append` yer varsa sona ekler. Panel kapanır, şerit tazelenir. */
  const applyWorkspace = async (id, mode) => {
    const res = await api.workspaces.apply(id, mode).catch(() => null);
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    setWsOpen(false);
    const msg = mode === 'append' ? t('ws.appended', { count: res?.added ?? 0 }) : t('ws.applied', { count: res?.added ?? 0 });
    const skipped = Number(res?.skipped) || 0;
    if (skipped > 0) toast.success(msg, { description: t('ws.skipped', { count: skipped }) });
    else toast.success(msg);
    setTimeout(refresh, 150);
  };

  const removeWorkspace = async (id) => {
    const res = await api.workspaces.remove(id).catch(() => null);
    if (res?.items) setWsItems(res.items);
    if (res?.ok) toast.success(t('ws.removed'));
  };

  /*
   * Sansür eylemleri (1.4.0). Sekme adresi arayüzde olmadığı için her iki yol da sekme kimliği
   * üzerinden yürür: `censorTab` açık adresi listeye yazar ve kartı açar, `uncensorTab` kuralı
   * düşürüp sayfayı yeniden kurar. PIN kuruluyysa reddi main söyler; kart o anda girdi gösterir.
   */
  const censorActiveTab = async (id = null) => {
    const res = await api.tabs.censorTab(id ?? undefined).catch(() => null);
    if (!res) return;
    if (res.error) {
      toast.error(res.error);
      return;
    }
    if (res.already) toast.info(t('censor.alreadyToast'));
    else toast.info(res.message || (res.host ? t('censor.hostToast', { host: res.host }) : t('censor.appliedToast')));
    readCensor();
    setTimeout(refresh, 120);
  };

  const releaseCensorTab = async (id = null) => {
    const res = await api.tabs.uncensorTab(id ?? active?.id, censorPin || undefined).catch(() => null);
    readCensor();
    if (res?.error) {
      toast.error(res.error);
      setTimeout(refresh, 120);
      return;
    }
    setCensorPin('');
    toast.success(t('censor.releasedToast'));
    setTimeout(refresh, 150);
  };

  /** Gizli sekme (1.4.0): aynı adresi geçmişe yazmadan açar; adres yoksa boş gelir. */
  const newPrivateTab = async (url = '') => {
    const res = await api.tabs.createPrivate(url || 'about:blank').catch(() => null);
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    typedRef.current = false;
    toast.info(t('brw.privateToast'));
    setTimeout(refresh, 120);
  };

  /* Not kaydet (1.4.0): düzenleme satırı günceller, yeni metin etkin sekmenin adresine iliştirilir. */
  const saveNote = async () => {
    const text = noteText.trim();
    if (!text) {
      toast.error(t('note.errEmpty'));
      return;
    }
    const res = noteEdit
      ? await api.notes.update(noteEdit, text).catch(() => null)
      : await api.notes.add({ text, url: active?.url ?? '', title: active?.title ?? '' }).catch(() => null);
    if (!res) return;
    if (res.error) {
      toast.error(res.error);
      return;
    }
    if (res.items) setNoteItems(res.items);
    setNoteText('');
    setNoteEdit(null);
    toast.success(noteEdit ? t('note.updated') : t('note.saved'));
    setTimeout(refresh, 120);
  };

  const editNote = (row) => {
    setNoteEdit(row.id);
    setNoteText(row.text);
    requestAnimationFrame(() => notesInputRef.current?.focus());
  };

  const removeNote = async (id) => {
    setNoteItems((prev) => prev.filter((row) => row.id !== id));
    if (noteEdit === id) {
      setNoteEdit(null);
      setNoteText('');
    }
    const res = await api.notes.remove(id).catch(() => null);
    if (res?.items) setNoteItems(res.items);
    if (res?.ok) {
      toast.success(t('note.removed'));
      /* Şerit rozeti sekmenin adresinden hesaplanır: son not düşünce de tazelenmesi gerekir. */
      setTimeout(refresh, 120);
    }
  };

  const clearNotes = async () => {
    const res = await api.notes.clear().catch(() => null);
    if (res?.ok) {
      setNoteItems([]);
      setNoteEdit(null);
      setNoteText('');
      toast.success(t('note.cleared'));
      setTimeout(refresh, 120);
    }
  };

  /** Not satırı tıklanınca adres etkin sekmede açılır; sansürlüyse main kartı gösterir. */
  const openNoteRow = async (row) => {
    if (!row.url) return;
    setNotesOpen(false);
    typedRef.current = false;
    const res = snapshot.activeId
      ? await api.tabs.navigate(row.url).catch(() => null)
      : await api.tabs.create(row.url, { activate: true }).catch(() => null);
    if (res?.error) toast.error(res.error);
    setTimeout(refresh, 150);
  };

  /* Sayfadan çıkınca vurgu asılı kalmasın. */
  useEffect(() => () => {
    api.tabs.stopFind('clearSelection').catch(() => {});
  }, []);

  const act = async (action) => {
    switch (action) {
      case 'new': {
        /*
         * Bug fix (1.1.0): a new tab opens on the address assigned to it — the text the user typed
         * and has not submitted yet, otherwise the configured home page. It never inherits what the
         * visible tab is showing, which is what made every "+" reopen the first/default URL.
         */
        const assigned = typedRef.current ? address.trim() : '';
        typedRef.current = false;
        await api.tabs.create(assigned || settings.tabHome || 'about:blank', { activate: true });
        setAddress('');
        break;
      }
      case 'back': await api.tabs.back(); break;
      case 'forward': await api.tabs.forward(); break;
      case 'reload': await api.tabs.reload(); break;
      case 'stop': await api.tabs.stop(); break;
      case 'zoom-in': await api.tabs.zoom(1); break;
      case 'zoom-out': await api.tabs.zoom(-1); break;
      case 'go': {
        const text = address.trim();
        if (!text) return;
        typedRef.current = false;
        if (!snapshot.activeId) await api.tabs.create(text, { activate: true });
        else await api.tabs.navigate(text);
        break;
      }
      default:
        break;
    }
    setTimeout(refresh, 120);
  };

  /** Switching (or opening a tab through the strip) hands the bar to that tab's own address. */
  const selectTab = useCallback((id) => {
    typedRef.current = false;
    api.tabs.activate(id);
  }, []);

  const moveTab = useCallback((fromId, toId) => {
    const ids = tabs.map((tab) => tab.id);
    const from = ids.indexOf(fromId);
    const to = ids.indexOf(toId);
    if (from === -1 || to === -1 || from === to) return;
    /* Sabit sekmeler sol grupta kalır (1.2.0): sürükleme gruplar arasında taşıyamaz. */
    if (Boolean(tabs[from]?.pinned) !== Boolean(tabs[to]?.pinned)) return;
    const next = [...ids];
    next.splice(from, 1);
    next.splice(to, 0, fromId);
    setSnapshot((prev) => ({
      ...prev,
      tabs: next.map((id) => prev.tabs.find((tab) => tab.id === id)).filter(Boolean),
    }));
    api.tabs.reorder(next);
  }, [tabs]);

  /* Right-click tab menu (0.7.0). It is plain DOM, so the native view would paint
     over it — opening it goes through the overlay counter, which detaches the view
     for as long as the menu is on screen (the same path selects and dialogs use). */
  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    const onKey = (event) => { if (event.key === 'Escape') close(); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', close);
    };
  }, [menu]);
  useOverlay(Boolean(menu) || dragTab != null, 'tab-menu');

  /* The downloads popover closes on an outside press or Escape, like the tab menu. */
  useEffect(() => {
    if (!dlOpen) return undefined;
    const onPointer = (event) => {
      if (dlWrapRef.current && !dlWrapRef.current.contains(event.target)) setDlOpen(false);
    };
    const onKey = (event) => { if (event.key === 'Escape') setDlOpen(false); };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [dlOpen]);
  useOverlay(dlOpen, 'downloads');

  /* Geçmiş paneli (1.3.0): dışarı tıklama ve Escape kapatır; açıkken overlay sayacı sayfayı kenara alır. */
  useEffect(() => {
    if (!historyOpen) return undefined;
    const onPointer = (event) => {
      if (histWrapRef.current && !histWrapRef.current.contains(event.target)) setHistoryOpen(false);
    };
    const onKey = (event) => { if (event.key === 'Escape') setHistoryOpen(false); };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [historyOpen]);
  useOverlay(historyOpen, 'history');

  /* Çalışma alanları paneli (1.3.0): geçmiş paneliyle aynı kalıp — dışarı tıklama ve Escape kapatır. */
  useEffect(() => {
    if (!wsOpen) return undefined;
    const onPointer = (event) => {
      if (wsWrapRef.current && !wsWrapRef.current.contains(event.target)) setWsOpen(false);
    };
    const onKey = (event) => { if (event.key === 'Escape') setWsOpen(false); };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [wsOpen]);
  useOverlay(wsOpen, 'workspaces');

  /* Not paneli (1.4.0): geçmişle aynı kapatma yolları — dışarı tıklama ve Escape. */
  useEffect(() => {
    if (!notesOpen) return undefined;
    const onPointer = (event) => {
      if (notesWrapRef.current && !notesWrapRef.current.contains(event.target)) setNotesOpen(false);
    };
    const onKey = (event) => { if (event.key === 'Escape') setNotesOpen(false); };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [notesOpen]);
  useOverlay(notesOpen, 'notes');

  /*
   * Geçmiş ve kapanan sekme (1.3.0): Ctrl+H paneli açar/kapatır, Ctrl+Shift+T son kapanan sekmeyi
   * geri getirir. Uygulama menüsünün hızlandırıcıları `menu:history` / `menu:reopenTab` ile aynı
   * yollara iner; sayfa daha bağlanmadan gelen geçmiş isteği `takeHistoryRequest` bayrağında bekler.
   */
  useEffect(() => {
    const onKey = (event) => {
      const mod = event.ctrlKey || event.metaKey;
      if (!mod || event.altKey) return;
      const key = String(event.key).toLowerCase();
      if (key === 'h' && !event.shiftKey) {
        event.preventDefault();
        toggleHistory();
      } else if (key === 't' && event.shiftKey) {
        event.preventDefault();
        reopenClosed();
      }
    };
    window.addEventListener('keydown', onKey);
    const offHistory = listen(EVENTS.history, () => {
      takeHistoryRequest();
      showHistory();
    });
    if (takeHistoryRequest()) showHistory();
    return () => {
      window.removeEventListener('keydown', onKey);
      offHistory?.();
    };
  }, [toggleHistory, reopenClosed, showHistory]);

  /*
   * Gizli sekme ve sansür (1.4.0): Ctrl+Shift+P adresi geçmişe yazmadan açar, Ctrl+Shift+X açık
   * sekmeyi listeye alır. Uygulama menüsü aynı kanalları `menu:invoke` ile düşürür; gömülü sayfa
   * odakta iken menü hızlandırıcısı çalışmadığı için burada da yakalanır.
   */
  useEffect(() => {
    const onKey = (event) => {
      const mod = event.ctrlKey || event.metaKey;
      if (!mod || !event.shiftKey || event.altKey) return;
      const key = String(event.key).toLowerCase();
      if (key === 'p') {
        event.preventDefault();
        newPrivateTab('');
      } else if (key === 'x') {
        event.preventDefault();
        censorActiveTab(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* Not paneli isteği (1.4.0): palet komutu sayfa daha bağlanmadan gelirse bayrak bekletir. */
  useEffect(() => {
    const offNotes = listen(EVENTS.notes, () => {
      takeNotesRequest();
      showNotes();
    });
    if (takeNotesRequest()) showNotes();
    return () => offNotes?.();
  }, [showNotes]);

  const dlItems = downloads.items ?? [];
  const dlLive = dlItems.filter((item) => item.state === 'progressing' || item.state === 'paused' || item.state === 'interrupted').length;
  const dlDone = dlItems.length - dlLive;

  /* Geçmiş satırları güne göre gruplanır (1.3.0): bugün, dün, sonra tarih. */
  const historyRows = historyItems ?? [];
  const historyGroups = (() => {
    const startOfDay = (ms) => {
      const d = new Date(ms);
      return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    };
    const today = startOfDay(Date.now());
    const yesterday = today - 86400000;
    const groups = [];
    for (const row of historyRows) {
      const day = startOfDay(Number(row.at) || 0);
      const label = day === today
        ? t('hist.today')
        : day === yesterday
          ? t('hist.yesterday')
          : new Date(day).toLocaleDateString(localeTag(), { day: 'numeric', month: 'long', year: 'numeric' });
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.rows.push(row);
      else groups.push({ label, rows: [row] });
    }
    return groups;
  })();

  /** Every download command answers with the fresh list (or an error); one path keeps the panel in step. */
  const dlAction = async (method, value) => {
    const res = await api.downloads[method](value).catch(() => null);
    if (res?.error) toast.error(res.error);
    else if (res?.items) setDownloads(res);
    return res;
  };

  const openMenu = (event, tab) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({
      x: Math.min(event.clientX, window.innerWidth - 230),
      y: Math.min(event.clientY, window.innerHeight - 424),
      id: tab.id,
      url: tab.url,
      detached: Boolean(tab.detached),
      pinned: Boolean(tab.pinned),
      muted: Boolean(tab.muted),
      sleeping: Boolean(tab.sleeping),
      /* 1.4.0: sansürlü satırın adresi yoktur; menü de onu istemez. */
      censored: Boolean(tab.censored),
      private: Boolean(tab.private),
    });
  };

  /* 0.8.0: hand the tab to its own window. `point` is the drop position in screen
     coordinates, so the new window opens on the monitor the cursor is on. */
  const detachTab = async (id, point) => {
    const res = await api.tabs.detachToWindow(id, point);
    if (res?.error) toast.error(res.error);
    else toast.success(t('brw.detachedToast'), { description: t('brw.detachedToastDesc') });
    setTimeout(refresh, 150);
  };

  const reattachTab = async (id) => {
    const res = await api.tabs.reattachToMain(id);
    if (res?.error) toast.error(res.error);
    else toast.success(t('brw.reattachedToast'));
    setTimeout(refresh, 150);
  };

  const menuAction = async (action) => {
    const target = menu?.id;
    setMenu(null);
    switch (action) {
      case 'duplicate':
        await api.tabs.duplicate(target);
        break;
      case 'copy':
        try {
          await navigator.clipboard.writeText(menu?.url ?? '');
          toast.success(t('brw.urlCopied'));
        } catch {
          toast.error(t('brw.copyFailed'));
        }
        break;
      case 'external': {
        const res = await api.tabs.sendToBrowser(target, sendTo === 'default' ? undefined : sendTo);
        if (res?.error) toast.error(t('brw.sendFailed', { error: res.error }));
        else toast.success(t('brw.sent'));
        break;
      }
      case 'activate':
        await api.tabs.activate(target);
        break;
      case 'detach':
        await detachTab(target, null);
        break;
      case 'reattach':
        await reattachTab(target);
        break;
      case 'pin':
        await api.tabs.setPinned(target, true);
        break;
      case 'unpin':
        await api.tabs.setPinned(target, false);
        break;
      case 'mute':
        await api.tabs.setMuted(target, true);
        break;
      case 'unmute':
        await api.tabs.setMuted(target, false);
        break;
      case 'sleep': {
        /* Uyuyan sekmeler (1.3.0): arka plandaki sekmeyi elle uyut; tıklanınca yeniden yüklenir. */
        const res = await api.tabs.sleepTab(target);
        if (res?.error) toast.error(res.error);
        else toast.info(t('brw.sleptToast'));
        break;
      }
      case 'censor':
        /* Sansür (1.4.0): sekmenin adresi listeye alınır, sayfa yerine uyarı kartı gelir. */
        await censorActiveTab(target);
        break;
      case 'uncensor':
        await releaseCensorTab(target);
        break;
      case 'note':
        /* Not (1.4.0): menü kapanır, panel açılır; yazı alanı etkin adres için hazır gelir. */
        setTimeout(() => showNotes(), 0);
        break;
      case 'private':
        /* Gizli sekme (1.4.0): aynı adresi geçmişe yazmadan yeniden açar. */
        await newPrivateTab(menu?.url && !menu?.censored ? menu.url : '');
        break;
      case 'close':
        await api.tabs.close(target);
        break;
      case 'close-others': {
        /* Sabit sekmeler "diğerleri" arasında kapatılmaz (1.2.0). */
        for (const tab of tabs.filter((x) => x.id !== target && !x.pinned)) await api.tabs.close(tab.id);
        break;
      }
      case 'reopen':
        /* Ctrl+Shift+T (1.3.0): menüden de son kapanan sekmeye geri dönülür. */
        await reopenClosed();
        break;
      case 'workspaces':
        /* Çalışma alanları (1.3.0): menü kapanınca panel açılır. */
        setTimeout(() => showWorkspaces(), 0);
        break;
      default:
        break;
    }
    setTimeout(refresh, 150);
  };

  const stripProps = {
    layout,
    tabs,
    activeId: snapshot.activeId,
    onSelect: selectTab,
    onClose: (id) => api.tabs.close(id),
    onNew: () => act('new'),
    onCycle: cycle,
    onMove: moveTab,
    onContext: openMenu,
    onDrag: setDragTab,
    /* 1.2.0: sabit sekme ve sekme başına sessize alma şeritten de yönetilir. */
    onPin: (id, pinned) => api.tabs.setPinned(id, pinned),
    onMute: (id, muted) => api.tabs.setMuted(id, muted),
  };

  /* Geçmiş paneli (1.3.0): indirmeler paneliyle aynı kalıp — DOM üstünde popover, overlay sayacıyla
     gömülü sayfa kenara alınır. Satır tıklanınca etkin sekmede açılır; × tek satırı, başlıktaki
     düğme hepsini siler. */
  const histPanel = historyOpen ? (
    <div
      data-history-panel
      className="absolute right-0 top-[calc(100%+6px)] z-50 w-[400px] overflow-hidden rounded-xl bg-popover shadow-xl ring-1 ring-border/70"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
        <Icon name="history" size={14} className="text-muted-foreground" />
        <span className="text-[13px] font-medium">{t('hist.title')}</span>
        <Badge variant="muted" data-history-count>{t('hist.count', { count: historyRows.length })}</Badge>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto h-7 px-2 text-[12px]"
          onClick={clearHistoryRows}
          disabled={!historyRows.length}
          data-history-clear
        >
          {t('hist.clear')}
        </Button>
      </div>
      <div className="border-b border-border/60 px-3 py-1.5">
        <div className="flex items-center gap-1.5 rounded-md bg-muted/40 px-2 ring-1 ring-border/50">
          <Icon name="search" size={13} className="shrink-0 text-muted-foreground" />
          <input
            ref={histInputRef}
            value={historyQuery}
            onChange={(event) => {
              const next = event.target.value;
              setHistoryQuery(next);
              readHistory(next);
            }}
            placeholder={t('hist.searchPlaceholder')}
            aria-label={t('hist.searchPlaceholder')}
            className="h-7 w-full bg-transparent text-[12.5px] outline-none placeholder:text-muted-foreground/70"
            data-history-input
          />
        </div>
      </div>
      {historyRows.length ? (
        <div className="max-h-[360px] overflow-y-auto p-1.5">
          {historyGroups.map((group) => (
            <div key={group.label}>
              <div className="px-2 pb-1 pt-1.5 text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground/80">{group.label}</div>
              {group.rows.map((row) => (
                <div
                  key={row.id}
                  data-history-row
                  data-history-id={row.id}
                  className="group flex items-center gap-1 rounded-lg px-1 hover:bg-accent/40"
                >
                  <button
                    type="button"
                    onClick={() => openHistoryRow(row)}
                    className="flex min-w-0 flex-1 items-center gap-2 px-1 py-1.5 text-left"
                    title={row.url}
                    data-history-open
                  >
                    <SiteLogo url={row.url} title={row.title || row.url} size={14} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] text-foreground">{row.title || row.url}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{row.url}</span>
                    </span>
                    <span className="shrink-0 text-[10.5px] tabular-nums text-muted-foreground">
                      {new Date(row.at).toLocaleTimeString(localeTag(), { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="size-6 shrink-0 rounded-md opacity-0 group-hover:opacity-100"
                    onClick={() => removeHistoryRow(row.id)}
                    aria-label={t('hist.removeAria')}
                    title={t('hist.removeAria')}
                    data-history-remove
                  >
                    <Icon name="close" size={12} />
                  </Button>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <div className="px-4 py-6 text-center" data-history-empty>
          <Icon name="history" size={20} className="mx-auto mb-2 text-muted-foreground/70" />
          <div className="text-[13px] text-foreground">{historyQuery.trim() ? t('hist.noMatch') : t('hist.empty')}</div>
          {!historyQuery.trim() ? <div className="mt-1 text-[11.5px] text-muted-foreground">{t('hist.emptyHint')}</div> : null}
        </div>
      )}
    </div>
  ) : null;

  /* Çalışma alanları paneli (1.3.0): üstte kaydetme alanı, altta kayıtlı kümeler. "Aç" şeridi
     değiştirir, "Ekle" sona katar; çöp kutusu kümeyi siler. */
  const wsPanel = wsOpen ? (
    <div
      data-workspaces-panel
      className="absolute right-0 top-[calc(100%+6px)] z-50 w-[380px] overflow-hidden rounded-xl bg-popover shadow-xl ring-1 ring-border/70"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
        <Icon name="layers" size={14} className="text-muted-foreground" />
        <span className="text-[13px] font-medium">{t('ws.title')}</span>
        <Badge variant="muted" data-workspaces-count>{t('ws.count', { count: wsItems.length })}</Badge>
      </div>
      <div className="border-b border-border/60 px-3 py-2">
        <div className="flex items-center gap-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-muted/40 px-2 ring-1 ring-border/50">
            <Icon name="layers" size={13} className="shrink-0 text-muted-foreground" />
            <input
              ref={wsInputRef}
              value={wsName}
              onChange={(event) => setWsName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  saveWorkspace();
                }
              }}
              maxLength={80}
              placeholder={t('ws.namePlaceholder')}
              aria-label={t('ws.namePlaceholder')}
              className="h-7 w-full bg-transparent text-[12.5px] outline-none placeholder:text-muted-foreground/70"
              data-workspaces-input
            />
          </div>
          <Button size="sm" variant="brand" className="h-7 shrink-0 px-2.5 text-[12px]" onClick={saveWorkspace} disabled={!wsName.trim()} data-workspaces-save>
            {t('ws.save')}
          </Button>
        </div>
        <div className="mt-1.5 text-[11px] text-muted-foreground">{t('ws.saveHint', { count: tabs.length })}</div>
      </div>
      {wsItems.length ? (
        <div className="max-h-[300px] overflow-y-auto p-1.5">
          {wsItems.map((ws) => (
            <div
              key={ws.id}
              data-workspace-row
              data-workspace-id={ws.id}
              className="group rounded-lg px-2 py-1.5 hover:bg-accent/40"
            >
              <div className="flex items-center gap-2">
                <Icon name="layers" size={14} className="shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium" title={ws.name}>{ws.name}</span>
                <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground" data-workspace-tabs>{t('ws.tabs', { count: ws.tabs?.length ?? 0 })}</span>
              </div>
              <div className="mt-1 flex items-center gap-1 pl-6">
                <span className="text-[11px] text-muted-foreground">{fmtAgo(ws.at)}</span>
                <span className="ml-auto flex items-center gap-0.5">
                  <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11.5px]" onClick={() => applyWorkspace(ws.id, 'replace')} title={t('ws.applyTip')} data-workspace-open>
                    {t('ws.apply')}
                  </Button>
                  <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11.5px]" onClick={() => applyWorkspace(ws.id, 'append')} title={t('ws.appendTip')} data-workspace-append>
                    {t('ws.append')}
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="size-6 shrink-0 rounded-md"
                    onClick={() => removeWorkspace(ws.id)}
                    aria-label={t('ws.removeAria')}
                    title={t('ws.removeAria')}
                    data-workspace-remove
                  >
                    <Icon name="trash" size={12} />
                  </Button>
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="px-4 py-6 text-center" data-workspaces-empty>
          <Icon name="layers" size={20} className="mx-auto mb-2 text-muted-foreground/70" />
          <div className="text-[13px] text-foreground">{t('ws.empty')}</div>
          <div className="mt-1 text-[11.5px] text-muted-foreground">{t('ws.emptyHint')}</div>
        </div>
      )}
    </div>
  ) : null;

  /*
   * Not paneli (1.4.0): üstte yazı alanı (yeni not ya da düzenleme), altta kayıtlı satırlar.
   * Panel geçmişle aynı kalıbı kullanır: DOM üstünde popover, overlay sayacı gömülü sayfayı kenara alır.
   */
  const noteRows = noteItems ?? [];
  const notesPanel = notesOpen ? (
    <div
      data-notes-panel
      className="absolute right-0 top-[calc(100%+6px)] z-50 w-[400px] overflow-hidden rounded-xl bg-popover shadow-xl ring-1 ring-border/70"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
        <Icon name="notebook" size={14} className="text-muted-foreground" />
        <span className="text-[13px] font-medium">{t('note.title')}</span>
        <Badge variant="muted" data-notes-count>{t('note.count', { count: noteRows.length })}</Badge>
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto h-7 px-2 text-[12px]"
          onClick={clearNotes}
          disabled={!noteRows.length}
          data-notes-clear
        >
          {t('note.clear')}
        </Button>
      </div>
      <div className="border-b border-border/60 px-3 py-2">
        <div className="flex items-center gap-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-muted/40 px-2 ring-1 ring-border/50">
            <Icon name={noteEdit ? 'pencil' : 'notebook-pen'} size={13} className="shrink-0 text-muted-foreground" />
            <input
              ref={notesInputRef}
              value={noteText}
              onChange={(event) => setNoteText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  saveNote();
                } else if (event.key === 'Escape' && noteEdit) {
                  event.preventDefault();
                  setNoteEdit(null);
                  setNoteText('');
                }
              }}
              maxLength={2000}
              placeholder={noteEdit ? t('note.editPlaceholder') : t('note.placeholder')}
              aria-label={noteEdit ? t('note.editPlaceholder') : t('note.placeholder')}
              className="h-7 w-full bg-transparent text-[12.5px] outline-none placeholder:text-muted-foreground/70"
              data-note-input
            />
          </div>
          <Button size="sm" variant="brand" className="h-7 shrink-0 px-2.5 text-[12px]" onClick={saveNote} disabled={!noteText.trim()} data-note-save>
            {noteEdit ? t('note.update') : t('note.save')}
          </Button>
          {noteEdit ? (
            <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2.5 text-[12px]" onClick={() => { setNoteEdit(null); setNoteText(''); }} data-note-cancel>
              {t('note.cancelEdit')}
            </Button>
          ) : null}
        </div>
        <div className="mt-1.5 text-[11px] text-muted-foreground" data-note-target>
          {noteEdit ? t('note.editHint') : t('note.hint', { title: active?.title || active?.url || t('brw.noTabs') })}
        </div>
      </div>
      <div className="border-b border-border/60 px-3 py-1.5">
        <div className="flex items-center gap-1.5 rounded-md bg-muted/40 px-2 ring-1 ring-border/50">
          <Icon name="search" size={13} className="shrink-0 text-muted-foreground" />
          <input
            value={noteQuery}
            onChange={(event) => {
              const next = event.target.value;
              setNoteQuery(next);
              readNotes(next);
            }}
            placeholder={t('note.searchPlaceholder')}
            aria-label={t('note.searchPlaceholder')}
            className="h-7 w-full bg-transparent text-[12.5px] outline-none placeholder:text-muted-foreground/70"
            data-notes-search
          />
        </div>
      </div>
      {noteRows.length ? (
        <div className="max-h-[320px] overflow-y-auto p-1.5">
          {noteRows.map((row) => (
            <div key={row.id} data-note-row data-note-id={row.id} className="group rounded-lg px-1 py-1.5 hover:bg-accent/40">
              <div className="flex items-start gap-2">
                <button
                  type="button"
                  onClick={() => openNoteRow(row)}
                  disabled={!row.url}
                  className="min-w-0 flex-1 text-left disabled:cursor-default"
                  title={row.url || t('note.noLink')}
                  data-note-open
                >
                  <span className="block text-[12.5px] leading-snug text-foreground">{row.text}</span>
                  <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <SiteLogo url={row.url} title={row.host || row.url || '?'} size={12} />
                    <span className="truncate">{row.host || row.url || t('note.tabOnly')}</span>
                    <span className="tabular-nums">{fmtAgo(row.at)}</span>
                  </span>
                </button>
                <span className="flex shrink-0 items-center gap-0.5">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="size-6 shrink-0 rounded-md opacity-0 group-hover:opacity-100"
                    onClick={() => editNote(row)}
                    aria-label={t('note.editAria')}
                    title={t('note.editAria')}
                    data-note-edit
                  >
                    <Icon name="pencil" size={12} />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="size-6 shrink-0 rounded-md opacity-0 group-hover:opacity-100"
                    onClick={() => removeNote(row.id)}
                    aria-label={t('note.removeAria')}
                    title={t('note.removeAria')}
                    data-note-remove
                  >
                    <Icon name="trash" size={12} />
                  </Button>
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="px-4 py-6 text-center" data-notes-empty>
          <Icon name="notebook" size={20} className="mx-auto mb-2 text-muted-foreground/70" />
          <div className="text-[13px] text-foreground">{noteQuery.trim() ? t('note.noMatch') : t('note.empty')}</div>
          <div className="mt-1 text-[11.5px] text-muted-foreground">{t('note.emptyHint')}</div>
        </div>
      )}
    </div>
  ) : null;

  const dlPanel = dlOpen ? (
    <div
      data-downloads-panel
      className="absolute right-0 top-[calc(100%+6px)] z-50 w-[380px] overflow-hidden rounded-xl bg-popover shadow-xl ring-1 ring-border/70"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
        <Icon name="download" size={14} className="text-muted-foreground" />
        <span className="text-[13px] font-medium">{t('dl.title')}</span>
        {dlLive > 0 ? <Badge variant="default" data-downloads-count>{t('dl.active', { count: dlLive })}</Badge> : null}
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto h-7 px-2 text-[12px]"
          onClick={() => dlAction('clear')}
          disabled={dlDone === 0}
          data-download-clear
        >
          {t('dl.clear')}
        </Button>
      </div>
      {dlItems.length ? (
        <div className="max-h-[340px] overflow-y-auto p-1.5">
          {dlItems.map((item) => {
            const live = item.state === 'progressing' || item.state === 'paused' || item.state === 'interrupted';
            const percent = item.totalBytes > 0 ? pct(item.receivedBytes, item.totalBytes) : 0;
            return (
              <div
                key={item.id}
                data-download-row
                data-download-id={item.id}
                data-download-state={item.state}
                className="rounded-lg px-2 py-1.5 hover:bg-accent/40"
              >
                <div className="flex items-center gap-2">
                  <Icon
                    name={item.state === 'completed' ? 'file-text' : item.state === 'cancelled' ? 'close' : item.state === 'interrupted' ? 'alert' : 'download'}
                    size={14}
                    className="shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium" title={item.savePath}>{item.filename}</span>
                  <span className="shrink-0 text-[11px] text-muted-foreground" data-download-state-label>{t(`dl.state.${item.state}`)}</span>
                </div>
                {live ? (
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full brand-gradient transition-[width] duration-200"
                      style={{ width: `${item.state === 'progressing' ? Math.max(percent, 2) : percent}%` }}
                    />
                  </div>
                ) : null}
                <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                  <span className="tabular-nums" data-download-size>
                    {item.totalBytes > 0
                      ? t('dl.size', { received: fmtBytes(item.receivedBytes), total: fmtBytes(item.totalBytes) })
                      : t('dl.sizeUnknown', { received: fmtBytes(item.receivedBytes) })}
                  </span>
                  {item.state === 'progressing' && item.speed > 0 ? (
                    <span className="tabular-nums" data-download-speed>{t('dl.speed', { speed: fmtBytes(item.speed) })}</span>
                  ) : null}
                  {item.state === 'progressing' && percent > 0 ? <span className="tabular-nums">{percent}%</span> : null}
                  <span className="ml-auto flex items-center gap-0.5">
                    {item.state === 'progressing' ? (
                      <Button size="icon-sm" variant="ghost" className="size-6 rounded-md" onClick={() => dlAction('pause', item.id)} aria-label={t('dl.pause')} title={t('dl.pause')} data-download-pause>
                        <Icon name="pause" size={13} />
                      </Button>
                    ) : null}
                    {item.state === 'paused' ? (
                      <Button size="icon-sm" variant="ghost" className="size-6 rounded-md" onClick={() => dlAction('resume', item.id)} aria-label={t('dl.resume')} title={t('dl.resume')} data-download-resume>
                        <Icon name="play" size={13} />
                      </Button>
                    ) : null}
                    {live ? (
                      <Button size="icon-sm" variant="ghost" className="size-6 rounded-md" onClick={() => dlAction('cancel', item.id)} aria-label={t('dl.cancel')} title={t('dl.cancel')} data-download-cancel>
                        <Icon name="close" size={13} />
                      </Button>
                    ) : null}
                    {item.state === 'completed' ? (
                      <>
                        <Button size="icon-sm" variant="ghost" className="size-6 rounded-md" onClick={() => dlAction('open', item.id)} aria-label={t('dl.open')} title={t('dl.open')} data-download-open>
                          <Icon name="external" size={13} />
                        </Button>
                        <Button size="icon-sm" variant="ghost" className="size-6 rounded-md" onClick={() => dlAction('reveal', item.id)} aria-label={t('dl.reveal')} title={t('dl.reveal')} data-download-reveal>
                          <Icon name="folder" size={13} />
                        </Button>
                      </>
                    ) : null}
                    {!live ? (
                      <Button size="icon-sm" variant="ghost" className="size-6 rounded-md" onClick={() => dlAction('remove', item.id)} aria-label={t('dl.remove')} title={t('dl.remove')} data-download-remove>
                        <Icon name="trash" size={13} />
                      </Button>
                    ) : null}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="px-4 py-6 text-center" data-downloads-empty>
          <Icon name="download" size={20} className="mx-auto mb-2 text-muted-foreground/70" />
          <div className="text-[13px] text-foreground">{t('dl.empty')}</div>
          <div className="mt-1 text-[11.5px] text-muted-foreground">{t('dl.emptyHint')}</div>
        </div>
      )}
      {downloads.dir ? (
        <div className="truncate border-t border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground" title={downloads.dir} data-downloads-dir>
          {t('dl.dirHint', { dir: downloads.dir })}
        </div>
      ) : null}
    </div>
  ) : null;

  /* Bul sayfası (1.2.0): araç çubuğunun altındaki ince şerit. Gömülü görünümün dışında kaldığı için
     overlay sayacına ihtiyaç duymaz — sayfa ve vurgular açık kalır. */
  const findBar = findOpen ? (
    <div data-find-bar className="flex shrink-0 items-center gap-1.5 rounded-lg bg-card/70 px-2 py-1 ring-1 ring-border/60">
      <Icon name="search" size={14} className="ml-1 shrink-0 text-muted-foreground" />
      <Input
        ref={findInputRef}
        value={findQuery}
        onChange={(event) => {
          const next = event.target.value;
          setFindQuery(next);
          pushFind(next, { fresh: true });
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            stepFind(!event.shiftKey);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            closeFind();
          }
        }}
        placeholder={t('find.placeholder')}
        aria-label={t('find.aria')}
        className="h-7 w-56 text-[12.5px]"
        data-find-input
      />
      <span
        data-find-count
        className={cn(
          'min-w-[62px] shrink-0 text-center font-mono text-[11px] tabular-nums',
          findQuery && !findResult.total ? 'text-destructive' : 'text-muted-foreground',
        )}
        aria-live="polite"
      >
        {findQuery ? (findResult.total ? t('find.count', { current: findResult.current, total: findResult.total }) : t('find.none')) : ''}
      </span>
      <Button
        size="icon-sm"
        variant="ghost"
        className="size-6 rounded-md"
        onClick={() => stepFind(false)}
        onMouseDown={(event) => event.preventDefault()}
        disabled={!findResult.total}
        aria-label={t('find.prev')}
        title={t('find.prev')}
        data-find-prev
      >
        <Icon name="chevron-up" size={13} />
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        className="size-6 rounded-md"
        onClick={() => stepFind(true)}
        onMouseDown={(event) => event.preventDefault()}
        disabled={!findResult.total}
        aria-label={t('find.next')}
        title={t('find.next')}
        data-find-next
      >
        <Icon name="chevron-down" size={13} />
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        className="size-6 rounded-md"
        onClick={closeFind}
        aria-label={t('find.close')}
        title={t('find.close')}
        data-find-close
      >
        <Icon name="close" size={13} />
      </Button>
    </div>
  ) : null;

  const toolbar = (
    <div
      className={cn(
        'flex items-center gap-1.5',
        layout === 'chrome' && 'rounded-b-lg bg-card/70 px-2 py-1.5 ring-1 ring-border/60',
      )}
    >
      {[
        { icon: 'arrow-left', act: 'back', label: t('brw.back') },
        { icon: 'arrow-right', act: 'forward', label: t('brw.forward') },
        { icon: 'reload', act: 'reload', label: t('brw.reload') },
        { icon: 'stop', act: 'stop', label: t('brw.stop') },
      ].map((btn) => (
        <Tooltip key={btn.act} content={btn.label}>
          <Button size="icon-sm" variant="ghost" onClick={() => act(btn.act)}>
            <Icon name={btn.icon} size={15} />
          </Button>
        </Tooltip>
      ))}
      {/*
        Sansürlü sekme (1.4.0): adres satırı boş kalır — main adresi göndermez — ve yanındaki rozet
        uyarıyı söyler. Satır yazmaya açık kalır: yeni bir adres kurulur, sekme sansürden çıkar.
      */}
      {active?.censored ? (
        <span
          data-censor-bar
          data-censor-by={active.censoredBy || 'rule'}
          title={active.censoredBy === 'time' ? t('censor.timeTip') : t('censor.ruleTip')}
          className="flex h-8 shrink-0 items-center gap-1 rounded-md bg-destructive/15 px-2 text-[11.5px] text-destructive ring-1 ring-destructive/40"
        >
          <Icon name="shield-ban" size={13} />
          {active.censoredBy === 'time' ? t('censor.barTime') : t('censor.bar')}
        </span>
      ) : null}
      <Input
        value={address}
        onChange={(event) => { typedRef.current = true; setAddress(event.target.value); }}
        onFocus={() => { editingRef.current = true; }}
        onBlur={() => { editingRef.current = false; }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') act('go');
          if (event.key === 'Escape') {
            /* Escape discards the typed text: the bar goes back to the tab that is actually open. */
            typedRef.current = false;
            event.currentTarget.blur();
            refresh();
          }
        }}
        placeholder={active?.censored ? t('censor.barPlaceholder') : t('brw.addressPlaceholder')}
        className="h-8 flex-1 text-[13px]"
        data-tab-url
        data-url-censored={active?.censored ? '1' : '0'}
      />
      <Button size="sm" variant="brand" onClick={() => act('go')}>{t('brw.go')}</Button>
      <div className="flex items-center gap-0.5 text-[13px]">
        <Button size="icon-sm" variant="ghost" onClick={() => act('zoom-out')} aria-label={t('brw.zoomOut')}>
          −
        </Button>
        <Button size="icon-sm" variant="ghost" onClick={() => act('zoom-in')} aria-label={t('brw.zoomIn')}>
          +
        </Button>
      </div>
      {/* Sekme başına sessize alma (1.2.0): etkin sekmenin sesi bu düğmeden kapatılır. */}
      {active ? (
        <Tooltip content={active.muted ? t('tab.unmute') : t('tab.mute')}>
          <Button
            size="icon-sm"
            variant={active.muted ? 'brand' : 'ghost'}
            onClick={() => api.tabs.setMuted(active.id, !active.muted)}
            aria-label={active.muted ? t('tab.unmute') : t('tab.mute')}
            data-tab-mute-toggle
            data-muted={active.muted ? '1' : '0'}
          >
            <Icon name={active.muted ? 'volume-x' : 'volume'} size={15} />
          </Button>
        </Tooltip>
      ) : null}
      {/* Reklam engelleyici 2.0 (1.2.0): etkin sitenin kalkanı ve bu sekmede engellenen istek sayısı. */}
      {active && activeHost ? (
        <div
          className="flex shrink-0 items-center gap-1"
          data-adblock-site
          data-site-host={activeHost}
          data-site-allowed={siteAllowed ? '1' : '0'}
        >
          <Tooltip content={siteAllowed ? t('brw.blockSiteOff') : t('brw.blockSiteOn')}>
            <Button
              size="icon-sm"
              variant={siteAllowed ? 'outline' : 'ghost'}
              onClick={toggleSiteBlock}
              aria-label={siteAllowed ? t('brw.blockSiteOff') : t('brw.blockSiteOn')}
              data-adblock-toggle
            >
              <Icon name={siteAllowed ? 'shield-x' : 'shield'} size={15} />
            </Button>
          </Tooltip>
          {Number(active.blocked) > 0 ? (
            <span
              className="tabular-nums text-[11.5px] font-medium text-muted-foreground"
              data-tab-blocked={active.blocked}
              title={t('brw.blockCount', { count: active.blocked })}
              aria-label={t('brw.blockCountAria')}
            >
              {active.blocked}
            </span>
          ) : null}
        </div>
      ) : null}
      {/*
        Ses yükseltici (1.1.0): the per-tab knob, next to the zoom pair. It lives in the chrome rather than
        in a popover on purpose — the native page paints above every DOM element, so only AppShell may
        detach it, and an overlay here would need the whole popup dance for one slider.
      */}
      {active ? (
        <div
          className="flex shrink-0 items-center gap-1.5 rounded-lg px-1.5 py-1 ring-1 ring-border/50"
          data-audio-boost={active.id}
          data-audio-gain={shownGain}
          data-audio-factor={boostRow?.factor ?? 100}
          data-audio-state={boostState}
          title={t('brw.boostHint', { factor: boostRow?.factor ?? 100 })}
        >
          <Icon name={iconFor(boostState, shownGain)} size={14} className={cn('text-muted-foreground', boostState === 'live' && 'text-foreground')} />
          <Slider
            min={0}
            max={Number(boost?.tabMax) || 400}
            step={5}
            value={shownGain}
            onValueChange={pushGain}
            aria-label={t('brw.boostAria')}
            data-audio-slider
            className="w-20"
          />
          <span className="w-9 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted-foreground" data-audio-value>
            {shownGain}%
          </span>
          {shownGain !== 100 ? (
            <button
              type="button"
              onClick={resetGain}
              aria-label={t('brw.boostReset')}
              data-audio-reset
              className="grid size-4 place-items-center rounded text-muted-foreground transition-colors hover:text-foreground"
            >
              <Icon name="rotate-ccw" size={12} />
            </button>
          ) : null}
        </div>
      ) : null}
      {/* Gizli sekme (1.4.0): Ctrl+Shift+P ile aynı yol; yeni sekme geçmişe yazmaz. */}
      <Tooltip content={t('brw.privateTip')}>
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={() => newPrivateTab('')}
          aria-label={t('brw.privateTip')}
          data-private-toggle
        >
          <Icon name="eye-off" size={15} />
        </Button>
      </Tooltip>
      {/* Göz atma geçmişi (1.3.0): Ctrl+H ile aynı panel; panel açıkken sayfa overlay sayacıyla kenara alınır. */}
      <div className="relative shrink-0" ref={histWrapRef}>
        <Tooltip content={t('hist.toggleAria')}>
          <Button
            size="icon-sm"
            variant={historyOpen ? 'brand' : 'ghost'}
            onClick={toggleHistory}
            aria-label={t('hist.toggleAria')}
            data-history-toggle
          >
            <Icon name="history" size={15} />
          </Button>
        </Tooltip>
        {histPanel}
      </div>
      {/* Çalışma alanları (1.3.0): kayıtlı sekme kümeleri; panel açıkken sayfa overlay sayacıyla kenara alınır. */}
      <div className="relative shrink-0" ref={wsWrapRef}>
        <Tooltip content={t('ws.toggleAria')}>
          <Button
            size="icon-sm"
            variant={wsOpen ? 'brand' : 'ghost'}
            onClick={toggleWorkspaces}
            aria-label={t('ws.toggleAria')}
            data-workspaces-toggle
          >
            <Icon name="layers" size={15} />
          </Button>
        </Tooltip>
        {wsPanel}
      </div>
      {/* Notlar (1.4.0): adrese iliştirilmiş kısa metinler; panel açıkken sayfa kenara alınır. */}
      <div className="relative shrink-0" ref={notesWrapRef}>
        <Tooltip content={t('note.toggleAria')}>
          <Button
            size="icon-sm"
            variant={notesOpen ? 'brand' : 'ghost'}
            onClick={toggleNotes}
            aria-label={t('note.toggleAria')}
            data-notes-toggle
          >
            <Icon name="notebook" size={15} />
          </Button>
        </Tooltip>
        {notesPanel}
      </div>
      {/* İndirme yöneticisi (1.2.0): badge + panel; panel açıkken sayfa overlay sayacıyla kenara alınır. */}
      <div className="relative shrink-0" ref={dlWrapRef}>
        <Tooltip content={t('dl.toggleAria')}>
          <Button
            size="icon-sm"
            variant={dlOpen ? 'brand' : 'ghost'}
            onClick={() => {
              setDlOpen((open) => !open);
              readDownloads();
            }}
            aria-label={t('dl.toggleAria')}
            data-downloads-toggle
          >
            <Icon name="download" size={15} />
          </Button>
        </Tooltip>
        {dlLive > 0 ? (
          <span
            data-downloads-active
            className="pointer-events-none absolute -right-1 -top-1 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-primary px-0.5 text-[9px] font-semibold leading-none text-primary-foreground"
          >
            {dlLive}
          </span>
        ) : null}
        {dlPanel}
      </div>
    </div>
  );

  const host = (
    <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl bg-card/50 ring-1 ring-border/70">
      {/* The native view is painted exactly over this rectangle. */}
      <div ref={hostRef} data-tab-host className="absolute inset-0" />
      {!tabs.length ? (
        <EmptyState
          className="absolute inset-0 z-10 bg-card/60"
          icon="window"
          title={t('brw.noTabs')}
          hint={t('brw.noTabsHint')}
          action={
            <Button size="sm" variant="brand" onClick={() => act('new')}>
              <Icon name="plus" size={15} />
              {t('brw.firstTab')}
            </Button>
          }
        />
      ) : null}
      {active?.loading ? (
        <div className="pointer-events-none absolute left-0 top-0 z-10 h-0.5 w-full overflow-hidden">
          <motion.div className="h-full w-1/3 brand-gradient" animate={{ x: ['-100%', '300%'] }} transition={{ repeat: Infinity, duration: 1.1, ease: 'easeInOut' }} />
        </div>
      ) : null}
      {overlays > 0 && tabs.length && !active?.censored ? (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center">
          <motion.span
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.18, duration: 0.16 }}
            className="flex items-center gap-2 rounded-full bg-muted/70 px-3 py-1.5 text-[12px] text-muted-foreground ring-1 ring-border/60"
          >
            <Icon name="info" size={13} />
            {t('brw.parkedNote')}
          </motion.span>
        </div>
      ) : null}
      {/*
        Sansür kartı (1.4.0): sekmenin görünümü main'de kapatıldığı için bu alan boş kalır; kart
        sayfanın ve adresin yerine geçer. Liste PIN ile korunuyorsa kart kendi girdi satırını açar.
      */}
      {active?.censored ? (
        <div data-censor-card data-censor-by={active.censoredBy || 'rule'} className="absolute inset-0 z-20 grid place-items-center bg-card/95 p-6">
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-[460px] rounded-2xl bg-popover/85 p-5 shadow-[0_30px_70px_-30px_rgb(0_0_0/0.9)] ring-1 ring-border/70"
          >
            <div className="flex items-start gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-destructive/15 text-destructive ring-1 ring-destructive/40">
                <Icon name="shield-ban" size={20} />
              </span>
              <div className="min-w-0">
                <div className="text-[15px] font-semibold text-foreground">{t('censor.cardTitle')}</div>
                <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">
                  {active.censoredBy === 'time' ? t('censor.cardTime') : t('censor.cardRule')}
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <Badge variant="muted" data-censor-count>{t('censor.rules', { count: censorStatus?.total ?? 0 })}</Badge>
              {/* Süre limitiyse dakikayı değil yalnızca limiti anlatan etiket taşınır: kart adresi bilmez. */}
              {active.censoredBy === 'time' ? (
                <Badge variant="muted" data-censor-budget>{t('censor.budgetBadge')}</Badge>
              ) : null}
            </div>
            {censorLocked ? (
              <div className="mt-3 flex items-center gap-1.5">
                <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-muted/40 px-2 ring-1 ring-border/50">
                  <Icon name="lock" size={13} className="shrink-0 text-muted-foreground" />
                  <input
                    type="password"
                    value={censorPin}
                    onChange={(event) => setCensorPin(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        releaseCensorTab(active.id);
                      }
                    }}
                    inputMode="numeric"
                    maxLength={8}
                    placeholder={t('censor.pinPlaceholder')}
                    aria-label={t('censor.pinAria')}
                    className="h-7 w-full bg-transparent text-[12.5px] outline-none placeholder:text-muted-foreground/70"
                    data-censor-pin
                  />
                </div>
              </div>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" variant="brand" onClick={() => releaseCensorTab(active.id)} data-censor-release>
                <Icon name="shield" size={14} />
                {t('censor.release')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => api.tabs.close(active.id)} data-censor-close>
                <Icon name="close" size={14} />
                {t('censor.closeTab')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => navigate('settings')} data-censor-settings>
                <Icon name="settings" size={14} />
                {t('censor.openSettings')}
              </Button>
            </div>
            <p className="mt-2 text-[11px] leading-snug text-muted-foreground/80">{t('censor.cardHint')}</p>
          </motion.div>
        </div>
      ) : null}
    </div>
  );

  const controls = (
    <div className="flex shrink-0 items-center gap-2">
      <Tooltip content={fullscreen ? t('brw.exitFullscreen') : t('brw.enterFullscreen')}>
        <Button
          size="icon-sm"
          variant={fullscreen ? 'brand' : 'ghost'}
          onClick={() => setFullscreenUi(!fullscreen)}
          aria-label={t('menu.fullscreen')}
          data-tab-fullscreen
        >
          <Icon name={fullscreen ? 'minimize' : 'fullscreen'} size={15} />
        </Button>
      </Tooltip>
      <Select
        ariaLabel={t('brw.layoutAria')}
        marker="layout"
        triggerIcon="grip"
        triggerTitle={t('brw.layoutTrigger')}
        align="end"
        value={layout}
        onChange={(value) => {
          setSettings({ tabLayout: value });
          toast.info(t('shell.tabLayout', { name: layoutName(value) }));
        }}
        options={TAB_LAYOUTS.map((item) => ({ value: item.id, label: layoutName(item.id), hint: layoutHint(item.id), icon: item.icon }))}
      />
      <Select
        ariaLabel={t('brw.sendAria')}
        triggerIcon="external"
        align="end"
        value={sendTo}
        onChange={setSendTo}
        options={[
          { value: 'default', label: t('topbar.defaultBrowser') },
          ...browsers.map((b) => ({ value: b.id, label: b.name, dot: b.color })),
        ]}
      />
      <Button
        size="sm"
        variant="surface"
        onClick={async () => {
          const res = await api.tabs.sendToBrowser(snapshot.activeId, sendTo === 'default' ? undefined : sendTo);
          if (res?.error) toast.error(t('brw.sendFailed', { error: res.error }));
          else toast.success(t('brw.sent'));
        }}
      >
        {t('brw.sendBtn')}
      </Button>
    </div>
  );

  /* The right-click menu is a fixed-position DOM panel. It sits above the native
     view because opening it registered with the overlay counter (view detached). */
  const detachedTarget = Boolean(menu?.detached);
  const menuTab = menu ? tabs.find((tab) => tab.id === menu.id) : null;
  const menuPinned = Boolean(menuTab?.pinned ?? menu?.pinned);
  const menuMuted = Boolean(menuTab?.muted ?? menu?.muted);
  const menuSleeping = Boolean(menuTab?.sleeping ?? menu?.sleeping);
  const menuCensored = Boolean(menuTab?.censored ?? menu?.censored);
  const menuPrivate = Boolean(menuTab?.private ?? menu?.private);
  const menuItems = [
    { id: 'activate', label: detachedTarget ? t('brw.menuFocusDetached') : t('brw.menuActivate'), icon: 'window' },
    { id: 'duplicate', label: t('brw.menuDuplicate'), icon: 'copy' },
    { id: 'copy', label: t('brw.menuCopy'), icon: 'clipboard' },
    { id: 'external', label: t('brw.menuExternal'), icon: 'arrow-up-right' },
    detachedTarget
      ? { id: 'reattach', label: t('brw.menuReattach'), icon: 'shrink' }
      : { id: 'detach', label: t('brw.menuDetach'), icon: 'external' },
    { id: 'sep', label: '', icon: '' },
    menuPinned
      ? { id: 'unpin', label: t('tab.unpin'), icon: 'pin' }
      : { id: 'pin', label: t('tab.pin'), icon: 'pin' },
    menuMuted
      ? { id: 'unmute', label: t('tab.unmute'), icon: 'volume-x' }
      : { id: 'mute', label: t('tab.mute'), icon: 'volume' },
    /* Uyuyan sekmeler (1.3.0): arka plandaki sekme elle uyutulur; etkin ve ayrı penceredeki sekme muaf. */
    ...(menuSleeping || menu?.id === snapshot.activeId || detachedTarget ? [] : [{ id: 'sleep', label: t('brw.menuSleep'), icon: 'moon' }]),
    /* Sansür (1.4.0): adres listedeyken satırda artık "listeden çıkar" yazar. İki dal da dizi
       döner: `...` olmadan dizi menü listesinin içine gömülür ve satır hiç çizilmez. */
    ...(menuCensored
      ? [{ id: 'uncensor', label: t('brw.menuUncensor'), icon: 'shield' }]
      : (menuTab?.url && /^https?:\/\//i.test(menuTab.url) ? [{ id: 'censor', label: t('brw.menuCensor'), icon: 'shield-ban' }] : [])),
    /* Not ve gizli sekme (1.4.0): sansürlü satırın adresi görünmediği için not eklenmez. */
    ...(menuCensored ? [] : [{ id: 'note', label: t('brw.menuNote'), icon: 'notebook' }]),
    ...(menuCensored || menuPrivate ? [] : [{ id: 'private', label: t('brw.menuPrivate'), icon: 'eye-off' }]),
    { id: 'sep', label: '', icon: '' },
    ...(menuPinned ? [] : [{ id: 'close', label: t('brw.menuClose'), icon: 'close' }]),
    { id: 'close-others', label: t('brw.menuCloseOthers'), icon: 'minimize' },
    { id: 'reopen', label: t('brw.menuReopenClosed'), icon: 'rotate-ccw' },
    { id: 'workspaces', label: t('brw.menuWorkspaces'), icon: 'layers' },
  ];
  const menuLayer = menu ? (
    <div
      data-tab-menu
      className="fixed z-50 w-[220px] overflow-hidden rounded-xl bg-popover p-1 shadow-xl ring-1 ring-border/70"
      style={{ left: menu.x, top: menu.y }}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      {menuItems.map((item) => (item.id === 'sep' ? (
        <div key="sep" className="my-1 h-px bg-border/60" />
      ) : (
        <button
          key={item.id}
          type="button"
          data-menu-action={item.id}
          onClick={() => menuAction(item.id)}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-foreground hover:bg-accent hover:text-accent-foreground"
        >
          <Icon name={item.icon} size={14} />
          {item.label}
        </button>
      )))}
    </div>
  ) : null;

  /* Fullscreen keeps the shell's peek button in a left gutter (`pl-9`); without the
     reservation it would paint over the first tab's icon. */
  const layoutPad = fullscreen ? 'p-1.5 pl-9' : 'p-4';
  const detachZone = <TabDetachZone tabId={dragTab} onDetach={(point) => detachTab(dragTab, point)} />;

  if (layout === 'vertical') {
    return (
      <div className={cn('flex h-full gap-3', layoutPad)} data-tab-layout={layout} data-fullscreen={fullscreen ? '1' : '0'}>
        <TabRail {...stripProps} />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex items-center gap-2">
            {toolbar}
            {controls}
          </div>
          {findBar}
          {host}
          <FooterHint active={active} layout={layout} />
        </div>
        {menuLayer}
        {detachZone}
      </div>
    );
  }

  return (
    <div className={cn('flex h-full flex-col gap-2', layoutPad)} data-tab-layout={layout} data-fullscreen={fullscreen ? '1' : '0'}>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          {layout === 'switcher' ? <TabSwitcher {...stripProps} /> : <TabStrip {...stripProps} />}
        </div>
        {controls}
      </div>
      {toolbar}
      {findBar}
      {host}
      <FooterHint active={active} layout={layout} />
      {menuLayer}
      {detachZone}
    </div>
  );
}

/** The knob's glyph: muted when off, raised when the page is being driven, plain otherwise. */
function iconFor(state, gain) {
  if (state === 'off') return 'volume-off';
  if (state === 'live') return 'volume';
  if (state === 'gesture' || state === 'tainted') return 'volume-1';
  return gain > 100 ? 'volume' : 'volume-1';
}

function FooterHint({ active, layout }) {
  const t = useT();
  return (
    <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
      <Icon name="info" size={13} />
      {t('brw.footerNote')}
      <span className="ml-auto hidden items-center gap-1.5 lg:flex">
        <kbd className="rounded border border-border/70 bg-muted/60 px-1 font-mono text-[10.5px]">Ctrl Tab</kbd>
        <span>{layout === 'vertical' ? t('brw.walkRail') : t('brw.walkStrip')}</span>
        <span className="text-muted-foreground/50">·</span>
        <span>{t('brw.dragReorder')}</span>
        <span className="text-muted-foreground/50">·</span>
        <span>{t('brw.dropDetach')}</span>
        <span className="text-muted-foreground/50">·</span>
        <span>{t('brw.middleClose')}</span>
      </span>
      {/* Sansürlü sekme (1.4.0): alt bilgi de adresi değil uyarıyı taşır. */}
      {active ? (
        <Badge
          variant="muted"
          className="max-w-[32%] truncate"
          data-url-badge={active.censored ? 'censored' : 'open'}
        >
          {active.censored
            ? (active.censoredBy === 'time' ? t('tab.censoredTimeTitle') : t('tab.censoredTitle'))
            : active.url}
        </Badge>
      ) : null}
    </div>
  );
}
