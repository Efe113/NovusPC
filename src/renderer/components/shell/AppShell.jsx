import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { EVENTS, listen, requestHistoryOpen } from '../../lib/bus';
import { tNow, useT } from '../../lib/i18n';
import { PAGES } from '../../lib/nav';
import { useNovus } from '../../lib/store';
import { useRoute } from '../../lib/router';
import { useOverlayCount } from '../../lib/overlay';
import { useFullscreen, requestFullscreen } from '../../lib/fullscreen';
import { cn } from '../../lib/cn';
import { TAB_LAYOUTS, layoutName } from '../browser/TabStrip';
import { Icon } from '../icons';
import Sidebar from './Sidebar';
import TopBar from './TopBar';
import CommandPalette from './CommandPalette';
import ShortcutsDialog from './ShortcutsDialog';

/** Window chrome: rail + command strip + the routed page. */
export default function AppShell({ children }) {
  const t = useT();
  const { page, navigate } = useRoute();
  const { refreshData, refreshBrowsers, refreshStats, refreshStream, settings, setSettings } = useNovus();
  const [paletteOpen, setPaletteOpen] = useState(false);
  /* Klavye kısayolları penceresi (1.3.0): F1, palet girişi ve menü hızlandırıcısı açar. */
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const overlays = useOverlayCount();
  /* Browser fullscreen (0.7.0): the window goes native-fullscreen, the shell drops
     its sidebar and topbar, and the tab strip stays — the small peek button is the
     only way back to the rail without leaving fullscreen. State is shared with the
     browser page through lib/fullscreen (single source of truth). */
  const [fullscreen] = useFullscreen();
  const [peek, setPeek] = useState(false);
  /* The keydown effect lives until React re-registers it after a settings commit. A fast
     double-tap (Alt+B twice, two layout chords) lands on the old closure and would read the
     pre-toggle value, so the handler reads the latest settings from a ref instead (1.3.0). */
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Leaving the browser page can never leave the shell trapped in fullscreen.
  useEffect(() => {
    if (fullscreen && page !== 'browser') requestFullscreen(false);
  }, [page, fullscreen]);

  // Fullscreen ending (native Esc, F11, or the toggle) must retract the peeked rail.
  useEffect(() => {
    if (!fullscreen) setPeek(false);
  }, [fullscreen]);

  // Escape closes the peeked rail before it would close anything else.
  useEffect(() => {
    if (!peek) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setPeek(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [peek]);

  // Fullscreen is browser-only; the toggle itself lives on the tab toolbar, while the
  // native F11 menu accelerator keeps working from anywhere (both sync via main).
  const navigateApp = (target) => {
    if (fullscreen) requestFullscreen(false);
    setPeek(false);
    navigate(target);
  };

  /**
   * One detach entry point for the keyboard, the palette and the native menu. The decision
   * itself lives in main (`TabManager.toggleDetach`), because only main knows whether the
   * active tab is currently torn off. The browser route is where the tab strip is visible,
   * so the shortcut takes the user there instead of firing at an unseen strip.
   */
  const toggleDetachTab = async () => {
    navigate('browser');
    const res = await api.tabs.toggleDetach();
    if (res?.error) toast.error(res.error);
    else toast.success(res.reattached ? tNow('detach.reverted') : tNow('detach.done'));
    return res;
  };

  // Global shortcuts. Alt+digit mirrors the rail order; Ctrl+K opens the palette.
  useEffect(() => {
    const onKey = (event) => {
      /* F1 (1.3.0): klavye kısayolları penceresi; giriş alanlarında da tarayıcının yardımı açılmasın. */
      if (event.key === 'F1' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen(true);
        return;
      }
      // `code` instead of `key`: Alt+Shift changes the produced character on every
      // keyboard layout, but the physical number row is always Digit1…Digit5.
      const layoutIndex = event.altKey && event.shiftKey && /^Digit([1-5])$/.test(event.code || '') ? Number(event.code.slice(5)) - 1 : -1;
      if (layoutIndex >= 0) {
        const next = TAB_LAYOUTS[layoutIndex];
        if (next && settingsRef.current.tabLayout !== next.id) {
          event.preventDefault();
          setSettings({ tabLayout: next.id });
          toast.info(tNow('shell.tabLayout', { name: layoutName(next.id) }));
          return;
        }
      }
      /* Ctrl+Shift+D (0.9.0): the tear-off path for people who cannot drag a tab out.
         It is also a native menu accelerator, but that one stops working the moment an
         embedded tab has the focus — the page eats the keystroke. Handling it here too is
         what makes the shortcut reliable from anywhere in the shell. */
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && (event.code === 'KeyD' || String(event.key).toLowerCase() === 'd')) {
        event.preventDefault();
        toggleDetachTab();
        return;
      }
      if (event.altKey && !event.shiftKey && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        setSettings({ sidebarCollapsed: !Boolean(settingsRef.current.sidebarCollapsed) });
        return;
      }
      if (event.altKey && /^[1-9]$/.test(event.key)) {
        const target = PAGES[Number(event.key) - 1];
        if (!target) return;
        event.preventDefault();
        navigate(target.id);
        return;
      }
      if (event.key === '/' && !/input|textarea/i.test(String(event.target?.tagName))) {
        event.preventDefault();
        document.querySelector('[data-omni]')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, settings.tabLayout, settings.sidebarCollapsed, setSettings]);

  // Native menu accelerators (Ctrl+T / Ctrl+W / F5 / Ctrl+K / Ctrl+Shift+D) are owned by the
  // main process. The tray menu (0.8.0) rides the same channel and adds `args`, so a tray
  // click can navigate the shell after it brings the window back.
  useEffect(() => api.onMenu(async ({ channel, args }) => {
    if (channel === 'menu:palette') {
      setPaletteOpen(true);
    } else if (channel === 'menu:navigate') {
      // Deliberately not `navigateApp`: this listener is registered once, so it would read
      // a stale `fullscreen`. Dropping fullscreen unconditionally is idempotent.
      requestFullscreen(false);
      setPeek(false);
      navigate(args?.page ?? 'home');
    } else if (channel === 'menu:newTab') {
      navigate('browser');
      await api.tabs.create('about:blank');
    } else if (channel === 'menu:closeTab') {
      const snapshot = await api.tabs.list();
      if (snapshot?.activeId) await api.tabs.close(snapshot.activeId);
    } else if (channel === 'menu:reload') {
      await api.tabs.reload();
    } else if (channel === 'menu:toggleDetach') {
      await toggleDetachTab();
    } else if (channel === 'menu:reopenTab') {
      /* Ctrl+Shift+T (1.3.0): son kapanan sekmeyi geri açar; sonuç kadar kullanıcıya söylenir. */
      navigate('browser');
      const res = await api.tabs.reopenClosed();
      if (res?.empty) toast.info(res.error);
      else if (res?.error) toast.error(res.error);
    } else if (channel === 'menu:history') {
      /* Ctrl+H (1.3.0): tarayıcı sayfasındaki geçmiş panelini açar. */
      navigate('browser');
      requestHistoryOpen();
    } else if (channel === 'menu:newPrivateTab') {
      /* Ctrl+Shift+P (1.4.0): geçmişe, oturuma ve kapanan sekme yığına yazmayan sekme. */
      navigate('browser');
      await api.tabs.createPrivate('about:blank');
    } else if (channel === 'menu:censorTab') {
      /* Ctrl+Shift+X (1.4.0): açık sekmeyi sansürler; kart adresin yerine geçer. */
      const res = await api.tabs.censorTab();
      if (res?.error) toast.error(res.error);
      else if (!res?.already) toast.info(tNow('censor.appliedToast'));
    } else if (channel === 'menu:shortcuts') {
      /* F1 (1.3.0): her sayfada aynı kısayol penceresi. */
      setShortcutsOpen(true);
    }
  }), [navigate]);

  useEffect(() => listen(EVENTS.palette, () => setPaletteOpen(true)), []);
  useEffect(() => listen(EVENTS.shortcuts, () => setShortcutsOpen(true)), []);

  // F5-style manual refresh: pages ask for a full reload of bridge data.
  useEffect(() => listen(EVENTS.refreshAll, () => {
    refreshData();
    refreshBrowsers();
    refreshStream();
    refreshStats();
  }), [refreshData, refreshBrowsers, refreshStream, refreshStats]);

  // Who owns the native tab view: it composites above this document, so it has to be
  // detached whenever the route is not the browser page *or* a popup (select, dialog,
  // palette) needs the same pixels. The fullscreen peek rail is such a popup — without
  // the detach the page paints straight over the sidebar and the rail stays invisible.
  // Leaving the page drops it immediately instead of waiting for the unmount cleanup,
  // which the animated route swap can stall.
  useEffect(() => {
    if (page !== 'browser' || overlays > 0 || (fullscreen && peek)) api.tabs.detach();
    else api.tabs.reattach();
  }, [page, overlays, fullscreen, peek]);

  return (
    <div className="flex h-screen w-full overflow-hidden" data-page={page} data-fullscreen={fullscreen ? '1' : '0'}>
      {fullscreen ? (
        peek ? (
          <div className="fixed inset-0 z-40 flex" data-fullscreen-peek="1">
            <div className="absolute inset-0 bg-background/60" onClick={() => setPeek(false)} data-fullscreen-peek-backdrop />
            <motion.div
              initial={{ x: -24, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 38 }}
              className="relative z-10 h-full bg-card shadow-2xl shadow-black/50"
            >
              <Sidebar forceExpanded onOpenPalette={() => { setPeek(false); setPaletteOpen(true); }} onNavigate={navigateApp} />
            </motion.div>
          </div>
        ) : null
      ) : (
        <Sidebar onOpenPalette={() => setPaletteOpen(true)} />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {!fullscreen ? <TopBar onOpenPalette={() => setPaletteOpen(true)} /> : null}
        <main className="relative min-h-0 flex-1 overflow-hidden">
          {children}
          {fullscreen ? (
            <button
              type="button"
              data-sidebar-peek
              onClick={() => setPeek((v) => !v)}
              title={peek ? t('shell.peekClose') : t('shell.peekOpen')}
              className={cn(
                'absolute top-2 z-50 grid size-7 place-items-center rounded-md bg-card/85 text-muted-foreground ring-1 ring-border/70 backdrop-blur transition-all hover:text-foreground',
                // The peeked rail is wider than the collapsed strip; sit beside its header
                // instead of painting over the Novus mark.
                peek ? 'left-[264px]' : 'left-2',
              )}
            >
              <Icon name={peek ? 'close' : 'sidebar'} size={14} />
            </button>
          ) : null}
        </main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </div>
  );
}
