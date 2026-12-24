import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { PAGES } from '../../lib/nav';
import { navText, useT } from '../../lib/i18n';
import { api } from '../../lib/api';
import { EVENTS, emit, requestNotesOpen } from '../../lib/bus';
import { useNovus } from '../../lib/store';
import { useRoute } from '../../lib/router';
import { looksLikeUrl, useOmniSubmit } from '../../lib/omni';
import { highlightFor, scoreCommand } from '../../lib/fuzzy';
import { TAB_LAYOUTS } from '../browser/TabStrip';
import { cn } from '../../lib/cn';
import { Icon, SiteLogo } from '../icons';
import { Dialog, DialogContent } from '../ui/dialog';
import { Kbd } from '../ui/misc';

/** Maximum rows in the list; the palette is meant to be scanned, not scrolled. */
const LIMIT = 20;

/** Emphasise the characters the query actually matched. */
function Highlight({ text, indices }) {
  const set = indices?.length ? new Set(indices) : null;
  if (!set) return <>{text}</>;
  return (
    <>
      {[...String(text)].map((ch, i) =>
        (set.has(i) ? (
          <mark key={i} className="bg-transparent font-semibold text-foreground">{ch}</mark>
        ) : (
          <span key={i}>{ch}</span>
        )),
      )}
    </>
  );
}

/**
 * Ctrl+K palette: routes, one-shot actions, saved links and — for anything that
 * is not a command — the same omni behaviour as the top bar (open the address or
 * fan the query out over the chosen engines).
 */
export default function CommandPalette({ open, onOpenChange }) {
  const t = useT();
  const { navigate } = useRoute();
  const { links, settings, setSettings, browsers, selectedEngines, refreshBrowsers, refreshStream, refreshData, stream, launchStream, openLink, data } = useNovus();
  const { submit } = useOmniSubmit();
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  /* Çalışma alanları (1.3.0): palet açılınca taze liste okunur. */
  const [workspaces, setWorkspaces] = useState([]);
  const listRef = useRef(null);
  const itemRefs = useRef(new Map());

  useEffect(() => {
    if (open) {
      setQuery('');
      setCursor(0);
      api.workspaces.list().then((res) => setWorkspaces(res?.items ?? [])).catch(() => {});
    }
  }, [open]);

  const commands = useMemo(() => {
    const routeItems = PAGES.map((page, index) => ({
      id: `go-${page.id}`,
      group: t('palette.group.pages'),
      label: navText(t, page, 'title'),
      hint: navText(t, page, 'hint'),
      icon: page.icon,
      keys: `Alt ${index + 1}`,
      run: () => navigate(page.id),
    }));

    const actions = [
      {
        id: 'add-link',
        group: t('palette.group.actions'),
        label: t('palette.action.addLink'),
        hint: t('palette.action.addLinkHint'),
        icon: 'plus',
        run: () => {
          navigate('hub');
          emit(EVENTS.addLink);
        },
      },
      {
        id: 'new-tab',
        group: t('palette.group.actions'),
        label: t('palette.action.newTab'),
        hint: t('palette.action.newTabHint'),
        icon: 'tab',
        keys: 'Ctrl T',
        run: async () => {
          navigate('browser');
          await api.tabs.create(settings.tabHome || 'about:blank');
        },
      },
      {
        /* 1.4.0: aynı adresi geçmişe yazmadan açan sekme. */
        id: 'private-tab',
        group: t('palette.group.actions'),
        label: t('palette.action.privateTab'),
        hint: t('palette.action.privateTabHint'),
        icon: 'eye-off',
        keys: 'Ctrl Shift P',
        run: async () => {
          navigate('browser');
          const res = await api.tabs.createPrivate(settings.tabHome || 'about:blank');
          if (res?.error) toast.error(res.error);
        },
      },
      {
        /* 1.4.0: açık sekmeyi sansür listesine alır; sekme uyarı kartına döner. */
        id: 'censor-tab',
        group: t('palette.group.actions'),
        label: t('palette.action.censorTab'),
        hint: t('palette.action.censorTabHint'),
        icon: 'shield-ban',
        keys: 'Ctrl Shift X',
        run: async () => {
          const res = await api.tabs.censorTab();
          if (res?.error) toast.error(res.error);
          else toast.info(res.message || t('censor.appliedToast'));
        },
      },
      {
        /* 1.4.0: not paneli tarayıcı sayfasında açılır; adresi yoksa bile çalışır. */
        id: 'notes-panel',
        group: t('palette.group.actions'),
        label: t('palette.action.notes'),
        hint: t('palette.action.notesHint'),
        icon: 'notebook',
        run: () => {
          navigate('browser');
          requestNotesOpen();
        },
      },
      {
        /* 1.4.0: sansür listesi, PIN ve günlük süreler Ayarlar'daki kartta. */
        id: 'censor-list',
        group: t('palette.group.actions'),
        label: t('palette.action.censorList'),
        hint: t('palette.action.censorListHint'),
        icon: 'shield',
        run: () => navigate('settings'),
      },
      {
        /* 1.4.5: +18 kapısı. Palet satırı da aynı onay diyalogunu çağırır; kısa yol kapıyı dolanmaz. */
        id: data?.adult?.unlocked ? 'adult-hide' : 'adult-show',
        group: t('palette.group.actions'),
        label: data?.adult?.unlocked ? t('palette.action.adultHide') : t('palette.action.adultShow'),
        hint: data?.adult?.unlocked ? t('palette.action.adultHideHint') : t('palette.action.adultShowHint'),
        icon: data?.adult?.unlocked ? 'eye-off' : 'shield-ban',
        run: async () => {
          if (data?.adult?.unlocked) {
            const res = await api.engines.setAdult(false, false).catch((err) => ({ error: String(err?.message ?? err) }));
            if (res?.error) return toast.error(res.error);
            await refreshData();
            return toast.info(t('adult.offToast'));
          }
          emit(EVENTS.adultAsk);
          return null;
        },
      },
      {
        id: 'rescan-browsers',
        group: t('palette.group.actions'),
        label: browsers.length ? t('palette.action.rescanBrowsersCount', { count: browsers.length }) : t('palette.action.rescanBrowsers'),
        hint: t('palette.action.rescanBrowsersHint'),
        icon: 'reload',
        run: async () => {
          const res = await api.browsers.rescan();
          await refreshBrowsers();
          return t('palette.action.browsersFound', { count: res?.browsers?.length ?? 0 });
        },
      },
      {
        id: 'rescan-stream',
        group: t('palette.group.actions'),
        label: t('palette.action.rescanStream'),
        hint: t('palette.action.rescanStreamHint'),
        icon: 'refresh',
        run: () => refreshStream(true),
      },
      stream?.runnable
        ? {
          id: 'launch-stream',
          group: t('palette.group.actions'),
          label: stream.running ? t('palette.action.streamFocus') : t('palette.action.streamLaunch'),
          hint: stream.version ? t('palette.action.streamVersion', { version: stream.version }) : t('palette.action.streamPending'),
          icon: 'play',
          run: () => (stream.running ? api.stream.focus() : launchStream()),
        }
        : null,
      {
        id: 'toggle-theme',
        group: t('palette.group.actions'),
        label: settings.theme === 'light' ? t('palette.action.themeDark') : t('palette.action.themeLight'),
        icon: settings.theme === 'light' ? 'moon' : 'sun',
        run: () => setSettings({ theme: settings.theme === 'light' ? 'dark' : 'light' }),
      },
      {
        id: 'toggle-embedded',
        group: t('palette.group.actions'),
        label: settings.clickOpensEmbedded ? t('palette.action.linksExternal') : t('palette.action.linksEmbedded'),
        hint: t('palette.action.clickTarget'),
        icon: settings.clickOpensEmbedded ? 'external' : 'window',
        run: () => setSettings({ clickOpensEmbedded: !settings.clickOpensEmbedded }),
      },
      {
        id: 'refresh-all',
        group: t('palette.group.actions'),
        label: t('palette.action.refreshAll'),
        hint: t('palette.action.refreshAllHint'),
        icon: 'history',
        run: () => emit(EVENTS.refreshAll),
      },
      // 0.8.0: the tray actions are reachable without the tray, so the same one-click
      // report / park / tear-off works from the keyboard too.
      {
        id: 'report-auto',
        group: t('palette.group.actions'),
        label: t('palette.action.report'),
        hint: t('palette.action.reportHint'),
        icon: 'file-text',
        run: async () => {
          const res = await api.report.auto();
          if (res?.error) {
            toast.error(res.error);
            return;
          }
          toast.success(t('palette.action.reportDone'), { description: res.file });
        },
      },
      {
        id: 'hide-tray',
        group: t('palette.group.actions'),
        label: t('palette.action.hideTray'),
        hint: t('palette.action.hideTrayHint'),
        icon: 'minimize',
        run: async () => {
          const res = await api.tray.hide();
          if (res?.error) toast.error(res.error);
        },
      },
      {
        // 0.9.0: the same keyboard path the shell binds to Ctrl+Shift+D, so the palette can
        // teach the shortcut instead of being the only way to find the feature.
        id: 'detach-tab',
        group: t('palette.group.actions'),
        label: t('palette.action.detach'),
        hint: t('palette.action.detachHint'),
        icon: 'external',
        keys: 'Ctrl Shift D',
        run: async () => {
          const res = await api.tabs.toggleDetach();
          if (res?.error) toast.error(res.error);
          else toast.success(res.reattached ? t('detach.reverted') : t('detach.done'));
        },
      },
      {
        id: 'toggle-sidebar',
        group: t('palette.group.actions'),
        label: settings.sidebarCollapsed ? t('palette.action.sidebarExpand') : t('palette.action.sidebarCollapse'),
        hint: t('palette.action.sidebarHint'),
        icon: 'sidebar',
        keys: 'Alt B',
        run: () => setSettings({ sidebarCollapsed: !Boolean(settings.sidebarCollapsed) }),
      },
      {
        id: 'toggle-hub-view',
        group: t('palette.group.actions'),
        label: (settings.hubView ?? 'grid') === 'grid' ? t('palette.action.hubList') : t('palette.action.hubCards'),
        hint: t('palette.action.hubHint'),
        icon: (settings.hubView ?? 'grid') === 'grid' ? 'list' : 'grid',
        keys: 'V',
        run: () => {
          navigate('hub');
          setSettings({ hubView: (settings.hubView ?? 'grid') === 'grid' ? 'list' : 'grid' });
        },
      },
      data?.dataFile
        ? {
          id: 'reveal-data',
          group: t('palette.group.actions'),
          label: t('palette.action.revealData'),
          hint: data.dataFile,
          icon: 'folder',
          run: () => api.sys.revealPath(data.dataFile),
        }
        : null,
      {
        id: 'go-engines',
        group: t('palette.group.actions'),
        label: t('palette.action.editEngines'),
        hint: t('palette.action.editEnginesHint'),
        icon: 'sliders',
        run: () => navigate('settings'),
      },
      {
        id: 'shortcuts',
        group: t('palette.group.actions'),
        label: t('palette.action.shortcuts'),
        hint: t('palette.action.shortcutsHint'),
        icon: 'key',
        keys: 'F1',
        run: () => emit(EVENTS.shortcuts),
      },
      // One entry per tab structure, so "sekme dikey yap" finds the right one.
      ...TAB_LAYOUTS.map((layout, index) => ({
        id: `tab-layout-${layout.id}`,
        group: t('palette.group.layouts'),
        label: t('palette.action.layout', { name: t(`tab.layout.${layout.id}`) }),
        hint: settings.tabLayout === layout.id ? t('palette.action.layoutCurrent', { hint: t(`tab.layoutHint.${layout.id}`) }) : t(`tab.layoutHint.${layout.id}`),
        icon: layout.icon,
        keys: `Alt Shift ${index + 1}`,
        run: () => {
          setSettings({ tabLayout: layout.id });
          navigate('browser');
          return t('palette.action.layout', { name: t(`tab.layout.${layout.id}`) });
        },
      })),
    ].filter(Boolean);

    const linkItems = (links ?? []).map((link) => ({
      id: `link-${link.id}`,
      group: t('palette.group.links'),
      label: link.title,
      hint: link.url,
      logo: link.url,
      run: () => openLink(link),
    }));

    /* Çalışma alanları (1.3.0): kayıtlı her küme paletten tek adımda açılır. */
    const workspaceItems = (workspaces ?? []).map((ws) => ({
      id: `ws-${ws.id}`,
      group: t('palette.group.workspaces'),
      label: t('palette.action.workspaceOpen', { name: ws.name }),
      hint: t('ws.tabs', { count: ws.tabs?.length ?? 0 }),
      icon: 'layers',
      run: async () => {
        const res = await api.workspaces.apply(ws.id, 'replace');
        if (res?.error) {
          toast.error(res.error);
          return;
        }
        navigate('browser');
        const skipped = Number(res?.skipped) || 0;
        if (skipped > 0) toast.success(t('ws.applied', { count: res?.added ?? 0 }), { description: t('ws.skipped', { count: skipped }) });
        else toast.success(t('ws.applied', { count: res?.added ?? 0 }));
      },
    }));

    return [...routeItems, ...actions, ...workspaceItems, ...linkItems];
  }, [navigate, browsers.length, stream, settings, links, data, workspaces, refreshBrowsers, refreshStream, refreshData, launchStream, openLink, setSettings, t]);

  const byId = useMemo(() => new Map(commands.map((cmd) => [cmd.id, cmd])), [commands]);

  const trimmed = query.trim();
  const webCommand = useMemo(() => {
    if (!trimmed) return null;
    const isUrl = looksLikeUrl(trimmed) && !trimmed.includes(' ');
    if (isUrl) {
      return {
        id: 'web-open',
        group: t('palette.group.open'),
        label: t('palette.openAddress', { query: trimmed }),
        hint: settings.clickOpensEmbedded ? t('palette.hereEmbedded') : t('palette.hereDefault'),
        icon: 'external',
        pinned: true,
        run: () => submit(trimmed),
      };
    }
    return {
      id: 'web-search',
      group: t('palette.group.search'),
      label: t('palette.searchIn', {
        query: trimmed,
        where: settings.clickOpensEmbedded ? t('palette.searchNovus') : t('palette.searchExternal'),
      }),
      hint: t('palette.searchHint', { count: selectedEngines.length }),
      icon: 'search',
      pinned: true,
      run: () => submit(trimmed),
    };
  }, [trimmed, settings.clickOpensEmbedded, submit, selectedEngines.length, t]);

  const rows = useMemo(() => {
    const map = new Map();
    const entries = [];
    if (trimmed) {
      const scored = commands
        .map((cmd) => {
          const hit = scoreCommand(cmd, trimmed);
          return hit ? { cmd, hit, group: cmd.group } : null;
        })
        .filter(Boolean)
        .sort((a, b) => b.hit.score - a.hit.score)
        .slice(0, LIMIT);
      entries.push(...scored);
    } else {
      const recent = (settings.recentCommands ?? [])
        .map((id) => byId.get(id))
        .filter(Boolean)
        .map((cmd) => ({ cmd, hit: null, group: t('palette.group.recent') }));
      entries.push(...recent, ...commands.map((cmd) => ({ cmd, hit: null, group: cmd.group })));
    }
    for (const entry of entries) {
      if (!map.has(entry.group)) map.set(entry.group, []);
      map.get(entry.group).push(entry);
    }

    // One flat list: headers are not selectable, so a single running index drives
    // both the keyboard cursor and the refs used for scroll-into-view.
    const list = [];
    let index = 0;
    if (webCommand) list.push({ kind: 'pinned', cmd: webCommand, group: webCommand.group, index: (index += 1) - 1 });
    for (const [group, items] of map) {
      list.push({ kind: 'header', group });
      for (const item of items) list.push({ ...item, kind: 'item', index: (index += 1) - 1 });
    }
    return list;
  }, [commands, byId, settings.recentCommands, trimmed, webCommand, t]);

  const selectable = useMemo(() => rows.filter((row) => row.kind !== 'header'), [rows]);

  /** Chips for the empty state; the dictionary holds them as one pipe-separated string. */
  const tries = useMemo(() => (t('palette.suggest') ?? '').split('|').filter(Boolean), [t]);

  useEffect(() => setCursor(0), [query]);

  useEffect(() => {
    itemRefs.current.get(cursor)?.scrollIntoView({ block: 'nearest' });
  }, [cursor, selectable.length]);

  const runAt = (index) => {
    const row = selectable[index];
    if (!row) return;
    const cmd = row.cmd;
    if (!cmd.pinned) {
      const next = [cmd.id, ...(settings.recentCommands ?? []).filter((id) => id !== cmd.id)].slice(0, 8);
      setSettings({ recentCommands: next });
    }
    onOpenChange(false);
    Promise.resolve(cmd.run()).catch(() => {});
  };

  const onKeyDown = (event) => {
    const last = selectable.length - 1;
    if (last < 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setCursor((i) => (i >= last ? 0 : i + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setCursor((i) => (i <= 0 ? last : i - 1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setCursor(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setCursor(last);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      runAt(cursor);
    } else if (event.key === 'Tab') {
      event.preventDefault();
      setCursor((i) => (i >= last ? 0 : i + 1));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('palette.title')}
        description={t('palette.desc')}
        width="max-w-2xl"
        footer={(
          <>
            <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd>
              {t('palette.navigate')}
            </span>
            <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <Kbd>Enter</Kbd>
              {t('palette.run')}
            </span>
            <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <Kbd>Esc</Kbd>
              {t('palette.close')}
            </span>
            <span className="ml-auto text-[11.5px] tabular-nums text-muted-foreground">
              {selectable.length}
              {' '}
              {t('palette.records')}
              {trimmed ? ` · "${trimmed}"` : ''}
            </span>
          </>
        )}
      >
        <div className="shrink-0 border-b border-border/70 px-4 py-3">
          <div className="flex items-center gap-2.5 rounded-xl bg-muted/50 px-3 ring-1 ring-border/60 transition-shadow focus-within:bg-muted/70 focus-within:ring-2 focus-within:ring-primary/50">
            <Icon name="command" size={15} className="shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={t('palette.placeholder')}
              aria-label={t('palette.aria')}
              className="h-10 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted-foreground/70"
              data-palette-input
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={t('palette.clear')}
                className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Icon name="close" size={13} />
              </button>
            ) : (
              <Kbd className="shrink-0">Esc</Kbd>
            )}
          </div>
        </div>

        <div ref={listRef} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-2 py-2" data-palette-list>
          {!selectable.length ? (
            <div className="grid gap-3 px-3 py-8 text-center">
              <p className="text-[13px] text-muted-foreground">
                {t('palette.noMatch', { query: trimmed })}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <span className="text-[11.5px] text-muted-foreground/80">{t('palette.tryThis')}</span>
                {tries.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setQuery(item)}
                    className="rounded-full border border-border/60 px-2 py-0.5 text-[11.5px] text-muted-foreground transition-colors hover:border-primary/50 hover:bg-accent/50 hover:text-foreground"
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            rows.map((row, position) => {
              if (row.kind === 'header') {
                return (
                  <div
                    key={`h-${row.group}`}
                    className="sticky top-0 z-10 bg-popover/95 px-2.5 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground/70 backdrop-blur"
                  >
                    {row.group}
                  </div>
                );
              }
              const { cmd, hit } = row;
              const active = row.index === cursor;
              return (
                <motion.button
                  key={`${row.group}-${cmd.id}`}
                  type="button"
                  ref={(node) => {
                    if (node) itemRefs.current.set(row.index, node);
                    else itemRefs.current.delete(row.index);
                  }}
                  initial={{ opacity: 0, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.12, delay: Math.min(position * 0.008, 0.08) }}
                  onPointerMove={() => setCursor(row.index)}
                  onClick={() => runAt(row.index)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13.5px] outline-none',
                    active ? 'bg-accent text-foreground ring-1 ring-border/70' : 'text-muted-foreground hover:bg-accent/40',
                  )}
                  data-palette-item={cmd.id}
                  aria-current={active ? 'true' : undefined}
                >
                  {cmd.logo ? (
                    <SiteLogo url={cmd.logo} title={cmd.label} size={19} />
                  ) : (
                    <span
                      className={cn(
                        'grid size-7 shrink-0 place-items-center rounded-lg ring-1 transition-colors',
                        cmd.pinned ? 'bg-primary/15 text-primary ring-primary/30' : 'bg-muted/60 text-muted-foreground ring-border/50',
                        active && 'text-foreground',
                      )}
                    >
                      <Icon name={cmd.icon} size={14} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate">
                      <Highlight text={cmd.label} indices={highlightFor(hit, 'label')} />
                    </span>
                    {cmd.hint ? (
                      <span className="mt-0.5 block truncate text-[11.5px] opacity-70">
                        <Highlight text={cmd.hint} indices={highlightFor(hit, 'hint')} />
                      </span>
                    ) : null}
                  </span>
                  {cmd.keys ? <Kbd className="shrink-0">{cmd.keys}</Kbd> : null}
                  {active ? <Icon name="arrow-up-right" size={14} className="shrink-0 opacity-60" /> : null}
                </motion.button>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
