import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from './api';
import { tNow } from './i18n';

/**
 * One provider holds every piece of shared state (saved links, detected
 * browsers, Novus Stream status, live system stats) plus the actions that write
 * through the bridge. Pages stay presentational.
 */

const NovusCtx = createContext(null);

export function NovusProvider({ children }) {
  const [data, setData] = useState(null);
  const [browserInfo, setBrowserInfo] = useState(null);
  const [stream, setStream] = useState(null);
  const [stats, setStats] = useState(null);
  // null means "follow the engines the user enabled in Settings"; any array is
  // an explicit top-bar / search-lab selection.
  const [engineSelection, setEngineSelection] = useState(null);
  const [busy, setBusy] = useState({ browsers: false, stream: false, stats: false });
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const safe = useCallback(async (label, fn, fallback = null) => {
    try {
      return await fn();
    } catch (err) {
      console.warn(`[novus] ${label}:`, err?.message ?? err);
      return fallback;
    }
  }, []);

  const refreshData = useCallback(async () => {
    const next = await safe('data:get', () => api.data.get());
    if (next && mounted.current) setData(next);
  }, [safe]);

  const refreshBrowsers = useCallback(async (rescan = false) => {
    if (mounted.current) setBusy((b) => ({ ...b, browsers: true }));
    const next = await safe('browsers', () => (rescan ? api.browsers.rescan() : api.browsers.list()));
    if (next && mounted.current) {
      setBrowserInfo(next);
      setBusy((b) => ({ ...b, browsers: false }));
    }
  }, [safe]);

  const refreshStream = useCallback(async (rescan = false) => {
    if (mounted.current) setBusy((b) => ({ ...b, stream: true }));
    const next = await safe('stream', () => (rescan ? api.stream.rescan() : api.stream.status()));
    if (next && mounted.current) {
      setStream(next);
      setBusy((b) => ({ ...b, stream: false }));
    }
    return next;
  }, [safe]);

  const refreshStats = useCallback(async () => {
    if (mounted.current) setBusy((b) => ({ ...b, stats: true }));
    const next = await safe('stats', () => api.boost.stats());
    if (next && mounted.current) {
      setStats(next);
      setBusy((b) => ({ ...b, stats: false }));
    }
  }, [safe]);

  useEffect(() => {
    refreshData();
    refreshBrowsers();
    refreshStream();
    refreshStats();
    const timer = setInterval(() => refreshStats(), 5000);
    return () => clearInterval(timer);
  }, [refreshData, refreshBrowsers, refreshStream, refreshStats]);

  // Readiness marker for the screenshot / self-test harness: every async source
  // has answered at least once, so a capture taken now shows real data.
  useEffect(() => {
    if (data && browserInfo && stream && stats) document.documentElement.dataset.novusReady = '1';
  }, [data, browserInfo, stream, stats]);

  const setSettings = useCallback(async (patch) => {
    const next = await api.settings.set(patch);
    if (next) setData((prev) => (prev ? { ...prev, settings: next } : prev));
  }, []);

  const addLink = useCallback(async (payload) => {
    const res = await api.links.add(payload);
    if (res?.ok === false) toast.error(res.error ?? tNow('toast.linkFailed'));
    else {
      await refreshData();
      toast.success(tNow('toast.linkAdded'));
    }
    return res;
  }, [refreshData]);

  const updateLink = useCallback(async (id, patch) => {
    await api.links.update(id, patch);
    await refreshData();
  }, [refreshData]);

  const removeLink = useCallback(async (id) => {
    const removed = data?.links?.find((l) => l.id === id);
    await api.links.remove(id);
    await refreshData();
    if (removed) {
      toast.info(tNow('toast.linkRemoved'), {
        action: { label: tNow('common.undo'), onClick: () => api.links.add(removed).then(refreshData) },
      });
    }
  }, [data, refreshData]);

  const toggleFavorite = useCallback(async (id) => {
    await api.links.favorite(id);
    await refreshData();
  }, [refreshData]);

  const openLink = useCallback(async (link, options = {}) => {
    const res = await safe('links:open', () => api.links.open({ id: link.id, ...options }));
    if (res?.ok === false) toast.error(res.error ?? tNow('toast.browserFailed'));
    else {
      if (res?.browserName) toast.success(`${link.title} · ${res.browserName}`);
      await refreshData();
    }
    return res;
  }, [safe]);

  const openLinkIn = useCallback(async (id, browserId) => {
    const res = await safe('links:openIn', () => api.links.openIn(id, browserId));
    if (res?.ok === false) toast.error(res.error ?? tNow('toast.browserFailed'));
    return res;
  }, [safe]);

  const launchStream = useCallback(async () => {
    const res = await safe('stream:launch', () => api.stream.launch());
    if (res?.ok) toast.success(tNow('toast.streamStarted'));
    else toast.error(res?.error === 'exe-not-found' ? tNow('toast.streamMissing') : tNow('toast.streamFailed'));
    await refreshStream(true);
    return res;
  }, [refreshStream, safe]);

  const focusStream = useCallback(async () => {
    const res = await safe('stream:focus', () => api.stream.focus());
    if (!res?.ok) toast.info(tNow('toast.streamFocusFailed'));
    return res;
  }, [safe]);

  const enabledEngineIds = useMemo(
    () => (data?.engines ?? []).filter((engine) => engine.enabled).map((engine) => engine.id),
    [data],
  );

  const selectedEngines = useMemo(() => {
    const known = new Set((data?.engines ?? []).map((engine) => engine.id));
    return (engineSelection ?? enabledEngineIds).filter((id) => known.has(id));
  }, [engineSelection, enabledEngineIds, data]);

  const toggleEngine = useCallback((id) => {
    setEngineSelection((prev) => {
      const base = prev ?? enabledEngineIds;
      return base.includes(id) ? base.filter((x) => x !== id) : [...base, id];
    });
  }, [enabledEngineIds]);

  const selectEngines = useCallback((ids) => setEngineSelection([...ids]), []);

  /** Mirrors the shipped presets: fast / dev / enabled / all. */
  const applyPreset = useCallback((name) => {
    const engines = data?.engines ?? [];
    const map = {
      fast: engines.filter((e) => e.preset === 'fast').map((e) => e.id),
      dev: engines.filter((e) => e.preset === 'dev').map((e) => e.id),
      enabled: engines.filter((e) => e.enabled).map((e) => e.id),
      all: engines.map((e) => e.id),
    };
    const ids = map[name] ?? map.enabled;
    setEngineSelection(ids);
    setSettings({ searchPreset: name });
    return ids;
  }, [data, setSettings]);

  const value = useMemo(() => {
    const browsers = browserInfo?.browsers ?? [];
    const defaultBrowser = browsers.find((b) => b.id === browserInfo?.defaultBrowserId) ?? null;
    return {
      data,
      links: data?.links ?? [],
      engines: data?.engines ?? [],
      settings: data?.settings ?? {},
      browsers,
      browserInfo,
      defaultBrowser,
      stream,
      stats,
      busy,
      selectedEngines,
      enabledEngineIds,
      toggleEngine,
      selectEngines,
      applyPreset,
      refreshData,
      refreshBrowsers,
      refreshStream,
      refreshStats,
      setSettings,
      addLink,
      updateLink,
      removeLink,
      toggleFavorite,
      openLink,
      openLinkIn,
      launchStream,
      focusStream,
    };
  }, [
    data, browserInfo, stream, stats, busy, selectedEngines, enabledEngineIds, toggleEngine, selectEngines,
    applyPreset, refreshData, refreshBrowsers, refreshStream, refreshStats,
    setSettings, addLink, updateLink, removeLink, toggleFavorite, openLink, openLinkIn, launchStream, focusStream,
  ]);

  return <NovusCtx.Provider value={value}>{children}</NovusCtx.Provider>;
}

export function useNovus() {
  const ctx = useContext(NovusCtx);
  if (!ctx) throw new Error('useNovus must be used inside <NovusProvider>');
  return ctx;
}
