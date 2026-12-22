import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useNovus } from '../lib/store';
import { cn } from '../lib/cn';
import { useT } from '../lib/i18n';
import { useOverlay, useOverlayCount } from '../lib/overlay';
import { useFullscreen } from '../lib/fullscreen';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Badge } from '../components/ui/badge';
import { Icon } from '../components/icons';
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

  const readBoost = useCallback(() => {
    api.audio.status().then(setBoost).catch(() => {});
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
    // Attaching/detaching the native view belongs to AppShell: it also has to happen
    // when a popup opens, and this page unmounts before that effect can be raced.
    return () => {
      off?.();
      offError?.();
    };
  }, [refresh, t]);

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

  const openMenu = (event, tab) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({
      x: Math.min(event.clientX, window.innerWidth - 230),
      y: Math.min(event.clientY, window.innerHeight - 260),
      id: tab.id,
      url: tab.url,
      detached: Boolean(tab.detached),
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
      case 'close':
        await api.tabs.close(target);
        break;
      case 'close-others': {
        for (const tab of tabs.filter((x) => x.id !== target)) await api.tabs.close(tab.id);
        break;
      }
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
  };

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
        placeholder={t('brw.addressPlaceholder')}
        className="h-8 flex-1 text-[13px]"
        data-tab-url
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
      {overlays > 0 && tabs.length ? (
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
  const menuItems = [
    { id: 'activate', label: detachedTarget ? t('brw.menuFocusDetached') : t('brw.menuActivate'), icon: 'window' },
    { id: 'duplicate', label: t('brw.menuDuplicate'), icon: 'copy' },
    { id: 'copy', label: t('brw.menuCopy'), icon: 'clipboard' },
    { id: 'external', label: t('brw.menuExternal'), icon: 'arrow-up-right' },
    detachedTarget
      ? { id: 'reattach', label: t('brw.menuReattach'), icon: 'shrink' }
      : { id: 'detach', label: t('brw.menuDetach'), icon: 'external' },
    { id: 'sep', label: '', icon: '' },
    { id: 'close', label: t('brw.menuClose'), icon: 'close' },
    { id: 'close-others', label: t('brw.menuCloseOthers'), icon: 'minimize' },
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
      {active ? <Badge variant="muted" className="max-w-[32%] truncate">{active.url}</Badge> : null}
    </div>
  );
}
