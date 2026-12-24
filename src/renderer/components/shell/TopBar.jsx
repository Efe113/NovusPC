import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { PAGES } from '../../lib/nav';
import { navText, useT } from '../../lib/i18n';
import { useNovus } from '../../lib/store';
import { useRoute } from '../../lib/router';
import { looksLikeUrl, useOmni } from '../../lib/omni';
import { cn } from '../../lib/cn';
import { EVENTS, emit } from '../../lib/bus';
import { OverlayAnchor } from '../../lib/overlay';
import { EngineLogo, Icon } from '../icons';
import AdultControl from './AdultControl';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Kbd } from '../ui/misc';
import { Tooltip } from '../ui/controls';
import { Select } from '../ui/select';

/**
 * The always-visible command strip: what the page is, one box that can open an
 * address or search every chosen engine at once, and the shortcuts that matter.
 *
 * The box is the fastest path in the app, so it explains itself: while you type
 * it offers the concrete thing it will do (open this address here, search this
 * on that engine), remembers the last queries, and is fully keyboard driven.
 */
export default function TopBar({ onOpenPalette }) {
  const t = useT();
  const { page, navigate } = useRoute();
  const { engines, selectedEngines, toggleEngine, applyPreset, browsers, settings, setSettings, stream, launchStream } = useNovus();
  const omni = useOmni(settings.lastQuery ?? '');
  const [browserId, setBrowserId] = useState('default');
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const boxRef = useRef(null);
  const recents = settings.recentQueries ?? [];
  const current = PAGES.find((item) => item.id === page) ?? PAGES[0];
  const embedded = Boolean(settings.clickOpensEmbedded);
  const query = omni.value.trim();

  const toggleTarget = (next) => {
    setSettings({ clickOpensEmbedded: next });
    toast.info(next ? t('topbar.nowEmbedded') : t('topbar.nowExternal'));
  };

  const remember = (text) => {
    const value = String(text ?? '').trim();
    if (!value) return;
    setSettings({
      lastQuery: value,
      recentQueries: [value, ...recents.filter((item) => item !== value)].slice(0, 6),
    });
  };

  /** Single exit point: remember what was searched, close the panel, hand off to omni. */
  const run = (text, options = {}) => {
    remember(text);
    setSuggestOpen(false);
    omni.submit({ text, browserId, ...options });
  };

  /** Every row the panel can show right now, each with its own action. */
  const suggestions = useMemo(() => {
    if (!query) {
      return recents.slice(0, 5).map((text) => ({
        id: `recent-${text}`,
        icon: 'history',
        label: text,
        hint: t('topbar.lastSearch'),
        run: () => run(text),
      }));
    }
    if (looksLikeUrl(query)) {
      const rows = [
        {
          id: 'embedded',
          icon: 'window',
          label: t('topbar.openEmbedded'),
          hint: 'Ctrl Enter',
          run: () => run(query, { target: 'embedded' }),
        },
        {
          id: 'external',
          icon: 'external',
          label: browserId === 'default'
            ? t('topbar.openExternal')
            : t('topbar.openInBrowser', { name: browsers.find((b) => b.id === browserId)?.name ?? t('topbar.default') }),
          hint: 'Enter',
          run: () => run(query, { target: 'external', browserId }),
        },
        {
          id: 'link',
          icon: 'link',
          label: t('topbar.saveLink'),
          hint: t('topbar.saveLinkHint'),
          run: () => {
            remember(query);
            emit(EVENTS.addLink);
            navigate('hub');
          },
        },
      ];
      return rows;
    }
    const chosen = engines.filter((engine) => selectedEngines.includes(engine.id));
    const rows = chosen.length
      ? [{
        id: 'all',
        icon: 'zap',
        label: t('topbar.searchAll', { count: chosen.length }),
        hint: 'Enter',
        run: () => run(query),
      }]
      : [];
    for (const engine of chosen.slice(0, 5)) {
      rows.push({
        id: `engine-${engine.id}`,
        icon: null,
        engine,
        label: `${query} · ${engine.name}`,
        hint: `!${engine.shortcut ?? engine.id}`,
        run: () => run(query, { engineIds: [engine.id] }),
      });
    }
    rows.push({
      id: 'hub',
      icon: 'link',
      label: t('topbar.searchLinks'),
      hint: 'Link Hub',
      run: () => {
        remember(query);
        setSettings({ lastQuery: query });
        navigate('hub');
        setTimeout(() => document.querySelector('[data-hub-filter]')?.focus(), 120);
      },
    });
    return rows;
  }, [query, recents, engines, selectedEngines, browserId, browsers, navigate, setSettings, run, t]);

  useEffect(() => setCursor(0), [query]);

  // Click away closes the panel, but a click inside the box must not steal focus.
  useEffect(() => {
    if (!suggestOpen) return undefined;
    const onDown = (event) => {
      if (!boxRef.current?.contains(event.target)) setSuggestOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [suggestOpen]);

  const onOmniKey = (event) => {
    if (!suggestOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      setSuggestOpen(true);
      return;
    }
    if (event.key === 'Escape') {
      if (suggestOpen) {
        event.stopPropagation();
        setSuggestOpen(false);
        return;
      }
      event.currentTarget.blur();
      return;
    }
    if (!suggestOpen || !suggestions.length) {
      if (event.key === 'Enter') omni.submit({ browserId });
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setCursor((value) => (value + 1) % suggestions.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setCursor((value) => (value - 1 + suggestions.length) % suggestions.length);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const target = suggestions[cursor] ?? suggestions[0];
      if (event.ctrlKey && looksLikeUrl(query)) run(query, { target: 'embedded' });
      else target?.run();
    }
  };

  return (
    <header data-slot="topbar" className="relative z-10 shrink-0 border-b border-border/70 bg-card/35 px-5 pt-3.5 pb-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[190px] leading-tight">
          <h1 data-page-title className="flex items-center gap-2 text-[16.5px] font-semibold tracking-[-0.015em]">
            <Icon name={current.icon} size={17} className="text-primary" />
            {navText(t, current, 'title')}
          </h1>
          <p className="mt-0.5 text-[11.5px] text-muted-foreground">{navText(t, current, 'hint')}</p>
        </div>

        <div className="flex min-w-[280px] flex-1 items-center gap-2">
          <div ref={boxRef} className="relative flex-1">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">
              <Icon name={query && looksLikeUrl(query) ? 'link' : 'search'} size={15} />
            </span>
            <Input
              value={omni.value}
              onChange={(event) => {
                omni.setValue(event.target.value);
                setSuggestOpen(true);
              }}
              onFocus={() => setSuggestOpen(true)}
              onKeyDown={onOmniKey}
              placeholder={t('topbar.placeholder')}
              className="h-9 pl-9 pr-[124px] text-[13.5px]"
              data-omni
              aria-label={t('topbar.omniAria')}
              role="combobox"
              aria-expanded={suggestOpen && Boolean(suggestions.length)}
              aria-autocomplete="list"
            />
            <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1.5">
              <span className="hidden text-[11px] text-muted-foreground/70 xl:inline">
                {query ? (looksLikeUrl(query) ? t('topbar.address') : t('topbar.enginesCount', { count: selectedEngines.length })) : 'Ctrl K'}
              </span>
              <Button size="sm" variant="brand" onClick={() => run(omni.value)} disabled={omni.pending}>
                <Icon name="arrow-up-right" size={14} />
                {t('topbar.open')}
              </Button>
            </div>

            {suggestOpen && suggestions.length ? (
              <motion.div
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-xl bg-popover ring-1 ring-border shadow-[0_28px_60px_-28px_rgb(0_0_0/0.9)]"
                data-omni-suggest
              >
                {/* The list drops into the content area, which is the embedded page on
                    the browser route — ask the shell to step that view aside. */}
                <OverlayAnchor id="omni" />
                {!query ? (
                  <div className="flex items-center gap-2 border-b border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground">
                    <Icon name="history" size={12} />
                    {t('topbar.lastSearches')}
                    <button
                      type="button"
                      onClick={() => { setSettings({ recentQueries: [] }); setSuggestOpen(false); }}
                      className="ml-auto rounded px-1 py-0.5 ring-1 ring-border/60 transition-colors hover:bg-accent/60 hover:text-foreground"
                    >
                      {t('topbar.clear')}
                    </button>
                  </div>
                ) : null}
                <div className="scrollbar-thin max-h-[300px] overflow-y-auto p-1.5">
                  {suggestions.map((item, index) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={item.run}
                      onPointerMove={() => setCursor(index)}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[12.5px] transition-colors',
                        index === cursor ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/50',
                      )}
                    >
                      {item.engine ? (
                        <EngineLogo engine={item.engine} size={14} />
                      ) : (
                        <Icon name={item.icon} size={14} className="shrink-0" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      <span className="shrink-0 text-[11px] text-muted-foreground/65">{item.hint}</span>
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2 border-t border-border/60 bg-muted/20 px-3 py-1.5 text-[11px] text-muted-foreground">
                  <Kbd>↑ ↓</Kbd>
                  {t('topbar.select')}
                  <Kbd>Enter</Kbd>
                  {t('topbar.run')}
                  {query && !looksLikeUrl(query) ? (
                    <span className="ml-auto">{t('topbar.enginesSelected', { count: selectedEngines.length })}</span>
                  ) : (
                    <span className="ml-auto">{t('topbar.openInNovus')}</span>
                  )}
                </div>
              </motion.div>
            ) : null}
          </div>

          <Select
            ariaLabel={t('topbar.targetBrowser')}
            triggerIcon="window"
            placeholder={t('topbar.default')}
            align="end"
            value={browserId}
            onChange={setBrowserId}
            options={[
              { value: 'default', label: t('topbar.defaultBrowser') },
              ...browsers.map((browser) => ({
                value: browser.id,
                label: browser.name,
                dot: browser.color,
                hint: browser.isDefault ? t('topbar.systemBrowser') : '',
              })),
            ]}
          />

          <div className="flex items-center rounded-lg bg-secondary/60 p-0.5 ring-1 ring-border/70">
            {[
              { key: false, icon: 'external', label: t('topbar.externalBrowser') },
              { key: true, icon: 'window', label: t('topbar.novusTab') },
            ].map((option) => (
              <Tooltip key={String(option.key)} content={option.label}>
                <button
                  type="button"
                  onClick={() => toggleTarget(option.key)}
                  className={cn(
                    'relative grid size-7 place-items-center rounded-md transition-colors',
                    embedded === option.key ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                  aria-pressed={embedded === option.key}
                >
                  {embedded === option.key ? (
                    <motion.span layoutId="target-pill" className="absolute inset-0 rounded-md bg-accent ring-1 ring-border/80" />
                  ) : null}
                  <Icon name={option.icon} size={14} className="relative" />
                </button>
              </Tooltip>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <Tooltip content={t('topbar.addLink')}>
            <Button size="icon" variant="surface" data-add-link onClick={() => emit(EVENTS.addLink)}>
              <Icon name="plus" size={16} />
            </Button>
          </Tooltip>
          <Tooltip content={stream?.running ? t('topbar.streamRunning') : stream?.installed ? t('topbar.streamOpen') : t('topbar.streamPage')}>
            <Button
              size="icon"
              variant={stream?.installed ? 'surface' : 'ghost'}
              data-stream-quick
              onClick={() => {
                if (stream?.runnable && !stream.running) launchStream();
                else navigate('stream');
              }}
            >
              <Icon name="disc" size={16} className={stream?.running ? 'text-success' : ''} />
            </Button>
          </Tooltip>
          <Tooltip content={t('sidebar.palette')}>
            <Button size="icon" variant="ghost" onClick={onOpenPalette}>
              <Icon name="command" size={16} />
            </Button>
          </Tooltip>
        </div>
      </div>

      {/* Engine strip: the multi-engine promise is one click away on every page.
          Chips wrap instead of hiding behind a horizontal scroll — a half-visible
          tail behind a fade looked like those engines did not exist at all. */}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5" data-engine-strip>
        {engines.map((engine) => {
          const on = selectedEngines.includes(engine.id);
          return (
            <button
              key={engine.id}
              type="button"
              title={`${engine.name}${engine.shortcut ? ` · !${engine.shortcut}` : ''}\n${engine.template}`}
              onClick={() => toggleEngine(engine.id)}
              className={cn(
                'flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 text-[12px] transition-colors',
                on
                  ? 'border-primary/45 bg-primary/15 text-foreground'
                  : 'border-border/60 bg-transparent text-muted-foreground hover:border-border hover:text-foreground',
              )}
            >
              <EngineLogo engine={engine} size={14} />
              {engine.name}
              {/* 1.4.5: kapı açılmışsa +18 satırı adının yanında da işaretli kalır. */}
              {engine.adult === true ? <span className="text-[9.5px] font-semibold text-destructive">+18</span> : null}
            </button>
          );
        })}
        {!engines.length ? <span className="text-[12px] text-muted-foreground">{t('topbar.enginesLoading')}</span> : null}

        <div className="ml-auto flex shrink-0 items-center gap-1 pl-2 text-[11.5px] text-muted-foreground">
          <AdultControl />
          <span className="tabular-nums">{t('topbar.enginesCount', { count: selectedEngines.length })}</span>
          {['fast', 'dev', 'all'].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                applyPreset(preset);
                toast.info(t('topbar.presetToast', { name: t(`topbar.preset.${preset}`) }));
              }}
              className="rounded-md px-1.5 py-0.5 ring-1 ring-border/60 transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              {t(`topbar.preset.${preset}`)}
            </button>
          ))}
          <Tooltip content={t('topbar.labHint')}>
            <button
              type="button"
              onClick={() => navigate('search')}
              className="flex items-center gap-1 rounded-md px-1.5 py-0.5 ring-1 ring-border/60 transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              {t('topbar.lab')}
              <Icon name="arrow-up-right" size={11} />
            </button>
          </Tooltip>
        </div>
      </div>
    </header>
  );
}
