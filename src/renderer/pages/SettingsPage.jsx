import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { LANG_NAMES, setLang, tNow, useT } from '../lib/i18n';
import { useNovus } from '../lib/store';
import { fmtAgo, localeTag } from '../lib/format';
import { cn } from '../lib/cn';
import { Button } from '../components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Badge } from '../components/ui/badge';
import { Field, Input } from '../components/ui/input';
import { Switch, Slider, Tooltip } from '../components/ui/controls';
import { applyDesign, DESIGN_GROUPS, DESIGN_TOKENS, DESIGN_COUNT } from '../lib/design';
import { Select, useOpenModes } from '../components/ui/select';
import { Dialog, DialogBody, DialogContent } from '../components/ui/dialog';
import { EngineLogo, Icon } from '../components/icons';
import AdultControl, { AdultNotice, AdultTag } from '../components/shell/AdultControl';
import { BrowserLogo } from '../components/icons/brand';
import { EmptyState, Kbd } from '../components/ui/misc';
import { LayoutPreview, TAB_LAYOUTS, layoutName } from '../components/browser/TabStrip';
import { shortcutGroups } from '../lib/shortcuts';
import { SETTINGS_CARDS } from '../lib/settings-search';

/** Everything the user can persist: look, opening behaviour, engines, data. */
export default function SettingsPage() {
  const t = useT();
  const openModes = useOpenModes();
  const { data, settings, setSettings, browsers, browserInfo, refreshData } = useNovus();
  const [system, setSystem] = useState(null);
  const [autostart, setAutostart] = useState(false);

  const save = async (patch, note = tNow('set.saved')) => {
    await setSettings(patch);
    toast.success(note);
  };

  useEffect(() => {
    api.sys.info().then(setSystem).catch(() => {});
    api.sys.autostart?.().then((value) => setAutostart(Boolean(value))).catch(() => {});
  }, []);

  const theme = settings.theme === 'light' ? 'light' : 'dark';
  const categories = data?.categories ?? [];

  /* 1.3.0: settings search. Every card's haystack is rebuilt when the language changes and matched
     against the typed text; non-matching cards are only hidden, never unmounted, so half-typed
     rules and open dialogs survive a search. */
  const [query, setQuery] = useState('');
  const q = query.trim().toLocaleLowerCase(localeTag());
  const haystack = useMemo(() => {
    const map = new Map();
    for (const card of SETTINGS_CARDS) {
      const text = [...card.keys.map((key) => tNow(key) ?? ''), ...card.words].join(' ');
      map.set(card.id, text.toLocaleLowerCase(localeTag()));
    }
    return map;
  }, [settings.lang]);
  const match = (id) => !q || (haystack.get(id) ?? '').includes(q);
  const shown = SETTINGS_CARDS.filter((card) => match(card.id)).length;

  const browserOptions = useMemo(
    () => [
      { value: 'default', label: tNow('set.defaultWindows') },
      ...browsers.map((browser) => ({ value: browser.id, label: browser.name ?? browser.id })),
    ],
    [browsers],
  );

  return (
    <div className="grid gap-4">
      <div className="sticky top-0 z-20 -mx-1 rounded-xl bg-background/85 px-1 py-2 backdrop-blur" data-settings-bar>
        <div className="relative">
          <span className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-muted-foreground">
            <Icon name="search" size={15} />
          </span>
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setQuery('');
              }
            }}
            placeholder={t('set.searchPlaceholder')}
            aria-label={t('set.searchAria')}
            data-settings-search
            className={cn(INPUT_CLASS, 'h-10 pr-28 pl-9')}
          />
          <div className="absolute inset-y-0 right-2 flex items-center gap-1.5">
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={t('set.searchClear')}
                data-settings-search-clear
                className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
              >
                <Icon name="circle-x" size={14} />
              </button>
            ) : null}
            <Badge variant="muted" data-settings-search-count>{t('set.searchCount', { shown, total: SETTINGS_CARDS.length })}</Badge>
          </div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card data-settings-card="view" data-settings-hidden={match('view') ? '0' : '1'} style={match('view') ? undefined : { display: 'none' }} className={cn(!match('open') && 'xl:col-span-2')}>
          <CardHeader>
            <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
              <Icon name="palette" size={15} />
            </span>
            <div>
              <CardTitle>{t('set.viewTitle')}</CardTitle>
              <CardDescription>{t('set.viewDesc')}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4">
            <Field label={t('set.theme')}>
              <div className="inline-flex rounded-lg bg-muted/40 p-1 ring-1 ring-border/60">
                {[
                  { value: 'dark', label: t('set.themeDark'), icon: 'moon' },
                  { value: 'light', label: t('set.themeLight'), icon: 'sun' },
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => theme !== option.value && save({ theme: option.value }, t('set.themeSet', { name: option.label }))}
                    className={cn(
                      'relative flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] transition-colors',
                      theme === option.value ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {theme === option.value ? (
                      <motion.span
                        layoutId="theme-pill"
                        transition={{ type: 'spring', stiffness: 430, damping: 34 }}
                        className="absolute inset-0 rounded-md bg-accent ring-1 ring-border/80"
                      />
                    ) : null}
                    <span className="relative flex items-center gap-1.5">
                      <Icon name={option.icon} size={14} />
                      {option.label}
                    </span>
                  </button>
                ))}
              </div>
            </Field>

            <Field label={t('set.homeTitle')} hint={t('set.homeHint')}>
              <input
                type="text"
                defaultValue={settings.tabHome ?? ''}
                placeholder="https://www.google.com"
                className={INPUT_CLASS}
                onBlur={(event) => save({ tabHome: event.target.value.trim() })}
              />
            </Field>

            <Field label={t('set.staggerTitle')} hint={t('set.staggerHint')}>
              <input
                type="number"
                min="0"
                max="2000"
                step="20"
                defaultValue={settings.staggerMs ?? 120}
                className={INPUT_CLASS}
                onBlur={(event) => save({ staggerMs: Math.min(2000, Math.max(0, Number(event.target.value) || 0)) })}
              />
            </Field>
          </CardContent>
        </Card>

        <Card data-settings-card="open" data-settings-hidden={match('open') ? '0' : '1'} style={match('open') ? undefined : { display: 'none' }} className={cn(!match('view') && 'xl:col-span-2')}>
          <CardHeader>
            <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
              <Icon name="external" size={15} />
            </span>
            <div>
              <CardTitle>{t('set.openTitle')}</CardTitle>
              <CardDescription>{t('set.openDesc')}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4">
            <Field label={t('set.openMode')}>
              <Select
                ariaLabel={t('set.openModeAria')}
                marker="openmode"
                value={settings.openMode ?? 'normal'}
                options={openModes}
                onChange={(value) => save({ openMode: value })}
                triggerIcon="globe"
                className="w-full"
              />
            </Field>

            <Field label={t('set.novusBrowser')} hint={t('set.novusBrowserHint')}>
              <Select
                ariaLabel={t('set.novusBrowserAria')}
                value={settings.defaultBrowserOverride ?? 'default'}
                options={browserOptions}
                onChange={(value) => save({ defaultBrowserOverride: value === 'default' ? null : value })}
                className="w-full"
              />
              <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
                <BrowserLogo
                  browser={browsers.find((b) => b.id === (settings.defaultBrowserOverride ?? browserInfo?.defaultBrowserId))}
                  size={16}
                />
                {settings.defaultBrowserOverride ?? browserInfo?.defaultBrowserId
                  ? browsers.find((b) => b.id === (settings.defaultBrowserOverride ?? browserInfo?.defaultBrowserId))?.name ?? t('set.unknownBrowser')
                  : t('set.defaultWindows')}
                <span className="opacity-50">·</span>
                {t('set.browserDetected', { count: browsers.length })}
              </div>
            </Field>

            <ToggleRow
              title={t('set.clickEmbedded')}
              hint={t('set.clickEmbeddedHint')}
              checked={Boolean(settings.clickOpensEmbedded)}
              onChange={(value) => save({ clickOpensEmbedded: value }, value ? t('set.embedOn') : t('set.embedOff'))}
            />

            <ToggleRow
              title={t('set.autostart')}
              hint={t('set.autostartHint')}
              checked={autostart}
              onChange={async (value) => {
                try {
                  const next = await api.sys.setAutostart(value);
                  setAutostart(Boolean(next));
                  toast[next === false ? 'warning' : 'success'](next ? t('set.autostartOn') : t('set.autostartOff'));
                } catch {
                  toast.error(t('set.autostartFailed'));
                }
              }}
            />
          </CardContent>
        </Card>
      </div>

      <SettingsSection id="layout" show={match('layout')}>
        <TabLayoutCard value={settings.tabLayout ?? 'pills'} onPick={(value) => save({ tabLayout: value }, t('shell.tabLayout', { name: layoutName(value) }))} />
      </SettingsSection>

      <SettingsSection id="design" show={match('design')}>
        <DesignStudioCard />
      </SettingsSection>

      <SettingsSection id="adblock" show={match('adblock')}>
        <AdBlockCard />
      </SettingsSection>

      <SettingsSection id="audio" show={match('audio')}>
        <AudioCard />
      </SettingsSection>

      <SettingsSection id="shortcuts" show={match('shortcuts')}>
        <ShortcutsCard />
      </SettingsSection>

      <SettingsSection id="tray" show={match('tray')}>
        <TrayCard />
      </SettingsSection>

      <SettingsSection id="session" show={match('session')}>
        <SessionCard />
      </SettingsSection>

      <SettingsSection id="sleep" show={match('sleep')}>
        <SleepCard />
      </SettingsSection>

      <SettingsSection id="censor" show={match('censor')}>
        <CensorCard />
      </SettingsSection>

      <SettingsSection id="language" show={match('language')}>
        <LanguageCard systemLocale={data?.systemLocale} />
      </SettingsSection>

      <SettingsSection id="engines" show={match('engines')}>
        <EngineTable categories={categories} onSaved={refreshData} />
      </SettingsSection>

      <SettingsSection id="backup" show={match('backup')}>
        <BackupCard onRefresh={refreshData} />
      </SettingsSection>

      {shown === 0 ? (
        <div data-settings-empty>
          <EmptyState icon="search-x" title={t('set.searchEmpty', { query: query.trim() })} hint={t('set.searchEmptyHint')} />
        </div>
      ) : null}

      <Card data-settings-card="about" data-settings-hidden={match('about') ? '0' : '1'} style={match('about') ? undefined : { display: 'none' }}>
        <CardHeader>
          <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
            <Icon name="info" size={15} />
          </span>
          <div>
            <CardTitle>{t('set.aboutTitle')}</CardTitle>
            <CardDescription>{t('set.aboutDesc')}</CardDescription>
          </div>
          <CardAction>
            <Button size="sm" variant="surface" onClick={() => data?.dataFile && api.sys.revealPath(data.dataFile)}>
              <Icon name="folder" size={14} />
              {t('set.revealData')}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {[
              [t('set.rowApp'), system ? `${system.name} v${system.version}` : `v${data?.appVersion ?? '–'}`],
              ['Windows', system ? `${system.platform} ${system.release} (${system.arch})` : '–'],
              ['Electron / Chromium', system ? `${system.electron} / ${system.chrome}` : '–'],
              ['Node', system?.node ?? '–'],
              [t('set.rowPackaged'), system ? (system.packaged ? t('common.yes') : t('set.packagedNo')) : '–'],
              [t('set.rowDataFile'), data?.dataFile ?? '–'],
            ].map(([label, value]) => (
              <div key={label} className="flex items-baseline gap-2 rounded-lg bg-muted/30 px-3 py-2 text-[12.5px] ring-1 ring-border/50">
                <span className="shrink-0 text-muted-foreground">{label}</span>
                <span className="ml-auto min-w-0 truncate text-right" title={String(value)}>{value}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** A filtered-out card keeps its state: hidden with an inline display, never unmounted. */
function SettingsSection({ id, show, children }) {
  return (
    <div data-settings-card={id} data-settings-hidden={show ? '0' : '1'} className="grid min-w-0" style={show ? undefined : { display: 'none' }}>
      {children}
    </div>
  );
}

const INPUT_CLASS =
  'flex h-9 w-full min-w-0 rounded-lg border border-input bg-muted/40 px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground/70 focus-visible:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-ring/35';

/*
 * Tasarım Stüdyosu (1.1.0).
 *
 * Eighty UI tokens, generated from `src/shared/design-tokens.json` — the same table the main process
 * validates against and `lib/design.js` paints from, so a knob that does nothing cannot appear here.
 * Editing is optimistic: the control moves, `applyDesign` repaints <html> in the same frame, and the
 * persisted write lands a moment later. Every token that left its default can be dropped back on its
 * own, and the whole studio can be cleared at once.
 */
function DesignStudioCard() {
  const t = useT();
  const { settings, setSettings } = useNovus();
  const lang = settings.lang === 'en' ? 'en' : 'tr';
  const [draft, setDraft] = useState(null);
  const [group, setGroup] = useState('color');
  const [query, setQuery] = useState('');
  const [presets, setPresets] = useState([]);
  const [busy, setBusy] = useState('');
  const design = draft ?? settings.design ?? {};

  /* The server snapshot is the truth; as soon as it answers, stop overriding it with the draft. */
  useEffect(() => { setDraft(null); }, [settings.design]);

  /* 1.2.0: curated presets come from the main process (`design.presets()`), so the card and the
     store read the same list; no bridge means no preset row, never a crash. */
  useEffect(() => {
    api.design?.presets?.().then((rows) => { if (Array.isArray(rows)) setPresets(rows); }).catch(() => {});
  }, []);

  const commit = (next) => {
    setDraft(next);
    applyDesign(next);
    setSettings({ design: next });
  };

  /* Replacing means sending every token id, defaults included: main merges key by key before it
     sanitises, so a bare map would leave the old overrides of untouched tokens behind. */
  const replace = (map, note) => {
    const next = {};
    for (const token of DESIGN_TOKENS) next[token.id] = token.v;
    Object.assign(next, map ?? {});
    commit(next);
    if (note) toast.success(note);
  };

  const runIO = async (kind) => {
    if (busy) return;
    setBusy(kind);
    try {
      if (kind === 'export') {
        const res = await api.design.export();
        if (res?.canceled) return;
        if (res?.error) return toast.error(res.error);
        toast.success(t('set.designExported'), { description: res.file });
      } else {
        const res = await api.design.import();
        if (res?.canceled) return;
        if (res?.error) return toast.error(res.error);
        replace(res.design, t('set.designImported', { count: res.count ?? 0 }));
        if (res.rejected) toast.warning(t('set.designRejected', { count: res.rejected }));
      }
    } catch {
      toast.error(kind === 'export' ? t('set.designExportFailed') : t('set.designImportFailed'));
    } finally {
      setBusy('');
    }
  };

  const valueOf = (token) => (design[token.id] === undefined ? token.v : design[token.id]);
  const isDefault = (token) => valueOf(token) === token.v;
  const pick = (id, value) => commit({ ...design, [id]: value });

  const changed = DESIGN_TOKENS.filter((token) => !isDefault(token)).length;
  const overrideOf = (map) => {
    const out = {};
    for (const token of DESIGN_TOKENS) {
      const value = map[token.id] === undefined ? token.v : map[token.id];
      if (value !== token.v) out[token.id] = value;
    }
    return out;
  };
  const signatureOf = (map) => JSON.stringify(DESIGN_TOKENS.map((token) => (map[token.id] === undefined ? null : map[token.id])));
  const activePreset = presets.find((row) => signatureOf(row.values) === signatureOf(overrideOf(design)))?.id ?? '';
  const applyPreset = (row) => replace(row.values, t('set.designPresetDone', { name: row[lang] ?? row.id }));
  const q = query.trim().toLocaleLowerCase('tr');
  const visible = DESIGN_TOKENS.filter((token) => {
    if (!q) return token.g === group;
    return `${token[lang] ?? token.id} ${token.hint?.[lang] ?? ''}`.toLocaleLowerCase('tr').includes(q);
  });

  const resetAll = () => replace({}, t('set.designResetAllDone'));

  /** Human-readable mirror of what the token currently means, so the row explains itself. */
  const readout = (token) => {
    const value = valueOf(token);
    if (token.k === 'bool') return value ? t('set.designYes') : t('set.designNo');
    if (token.k === 'select') {
      const option = (token.options ?? []).find((item) => item.v === value);
      return option ? option[lang] : String(value);
    }
    if (token.k === 'range') return token.raw ? `${value}%` : `${value}${token.u ?? ''}`;
    return String(value) || t('set.designFollow');
  };

  const control = (token) => {
    const value = valueOf(token);
    /* Every control carries its token id, so the self test can drive and read a row without ever
       matching on copy — these labels are translated twice and re-worded at will. */
    if (token.k === 'bool') {
      return <Switch checked={Boolean(value)} data-design-switch={token.id} onCheckedChange={(next) => pick(token.id, next)} />;
    }
    if (token.k === 'range') {
      return (
        <Slider
          min={token.min}
          max={token.max}
          step={token.step}
          value={Number(value)}
          data-design-range={token.id}
          onValueChange={(next) => pick(token.id, next)}
          aria-label={token[lang]}
        />
      );
    }
    if (token.k === 'select') {
      return (
        <div className="flex flex-wrap gap-1">
          {token.options.map((option) => (
            <button
              key={option.v}
              type="button"
              onClick={() => pick(token.id, option.v)}
              data-design-pick={`${token.id}:${option.v}`}
              className={cn(
                'rounded-md px-2 py-1 text-[11.5px] ring-1 transition-colors',
                value === option.v
                  ? 'bg-primary/15 text-primary ring-primary/40'
                  : 'bg-muted/40 text-muted-foreground ring-border/50 hover:text-foreground hover:ring-border',
              )}
            >
              {option[lang]}
            </button>
          ))}
        </div>
      );
    }
    if (token.k === 'color') {
      const hex = /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value) : '#8b8b8b';
      return (
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={hex}
            onChange={(event) => pick(token.id, event.target.value)}
            aria-label={token[lang]}
            data-design-color={token.id}
            className="size-8 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
          />
          <input
            className={cn(INPUT_CLASS, 'h-8 flex-1 font-mono text-[11.5px]')}
            value={value}
            placeholder={t('set.designFollow')}
            onChange={(event) => pick(token.id, event.target.value)}
            data-design-input={token.id}
          />
        </div>
      );
    }
    return (
      <input
        className={cn(INPUT_CLASS, 'h-8 text-[12.5px]')}
        value={value}
        placeholder={token.hint ? token.hint[lang] : ''}
        onChange={(event) => pick(token.id, event.target.value)}
        data-design-input={token.id}
        aria-label={token[lang]}
      />
    );
  };

  return (
    <Card data-design-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="palette" size={15} />
        </span>
        <div>
          <CardTitle>{t('set.designTitle')}</CardTitle>
          <CardDescription>{t('set.designDesc', { count: DESIGN_COUNT })}</CardDescription>
        </div>
        <CardAction>
          <Badge variant={changed ? 'info' : 'muted'}>{t('set.designChanged', { count: changed })}</Badge>
          <Button size="sm" variant="surface" onClick={resetAll} disabled={!changed} data-design-reset>
            <Icon name="rotate-ccw" size={14} />
            {t('set.designResetAll')}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3">
        {presets.length ? (
          <div className="grid gap-2 rounded-xl bg-muted/20 p-2.5 ring-1 ring-border/45" data-design-presets>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-medium">{t('set.designPresets')}</span>
              <span className="text-[11px] text-muted-foreground">{t('set.designPresetHint')}</span>
              <span className="ml-auto flex items-center gap-1">
                <Button size="sm" variant="ghost" className="h-7 px-2 text-[11.5px]" onClick={() => runIO('export')} disabled={Boolean(busy)} data-design-export>
                  <Icon name={busy === 'export' ? 'loader' : 'download'} size={13} className={busy === 'export' ? 'animate-spin' : undefined} />
                  {t('set.designExport')}
                </Button>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-[11.5px]" onClick={() => runIO('import')} disabled={Boolean(busy)} data-design-import>
                  <Icon name={busy === 'import' ? 'loader' : 'upload'} size={13} className={busy === 'import' ? 'animate-spin' : undefined} />
                  {t('set.designImport')}
                </Button>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {presets.map((row) => {
                const active = activePreset === row.id;
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => applyPreset(row)}
                    data-design-preset={row.id}
                    data-design-preset-active={active ? '1' : '0'}
                    aria-pressed={active}
                    className={cn(
                      'rounded-lg px-2.5 py-1.5 text-[12px] ring-1 transition-colors',
                      active
                        ? 'bg-primary/15 text-primary ring-primary/40'
                        : 'bg-muted/40 text-muted-foreground ring-border/50 hover:text-foreground hover:ring-border',
                    )}
                  >
                    {row[lang] ?? row.id}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-1">
          {DESIGN_GROUPS.map((item) => {
            const size = DESIGN_TOKENS.filter((token) => token.g === item.id).length;
            const on = !q && group === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => { setQuery(''); setGroup(item.id); }}
                data-design-group={item.id}
                className={cn(
                  'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] ring-1 transition-colors',
                  on
                    ? 'bg-primary/15 text-primary ring-primary/40'
                    : 'bg-muted/30 text-muted-foreground ring-border/50 hover:text-foreground hover:ring-border',
                )}
              >
                {item[lang]}
                <span className="font-mono text-[10.5px] opacity-70">{size}</span>
              </button>
            );
          })}
          <div className="ml-auto flex min-w-[180px] items-center gap-2">
            <Icon name="search" size={14} className="text-muted-foreground" />
            <input
              className={cn(INPUT_CLASS, 'h-8 text-[12.5px]')}
              value={query}
              placeholder={t('set.designSearch')}
              onChange={(event) => setQuery(event.target.value)}
              data-design-search
            />
          </div>
        </div>

        {visible.length ? (
          <div className="grid gap-2 md:grid-cols-2">
            {visible.map((token) => {
              const dirty = !isDefault(token);
              return (
                <div
                  key={token.id}
                  data-design={token.id}
                  className={cn(
                    'grid gap-2 rounded-lg p-2.5 ring-1 transition-colors',
                    dirty ? 'bg-primary/5 ring-primary/25' : 'bg-muted/25 ring-border/45',
                  )}
                >
                  <div className="flex items-baseline gap-2">
                    <span className="min-w-0 text-[12.5px] font-medium">{token[lang]}</span>
                    <span className="ml-auto shrink-0 font-mono text-[11px] text-muted-foreground">{readout(token)}</span>
                    {dirty ? (
                      <Tooltip content={t('set.designReset')}>
                        <button
                          type="button"
                          onClick={() => pick(token.id, token.v)}
                          aria-label={t('set.designReset')}
                          className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                        >
                          <Icon name="undo" size={13} />
                        </button>
                      </Tooltip>
                    ) : null}
                  </div>
                  {token.hint ? <p className="text-[11px] leading-4 text-muted-foreground/80">{token.hint[lang]}</p> : null}
                  {control(token)}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="rounded-lg bg-muted/25 px-3 py-4 text-center text-[12.5px] text-muted-foreground ring-1 ring-border/45">
            {t('set.designEmpty')}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/*
 * Yerleşik reklam engelleyici (1.1.0).
 *
 * `src/main/adblock.js` compiles the shipped ABP rule set — plus anything the user imports — and
 * cancels the matching requests on the session every embedded tab shares. This card is the whole
 * surface: the master switch, the counter that proves it is alive, the most-blocked hosts, personal
 * rules, imported lists, and a dry run that answers "would this be blocked?" without the network.
 *
 * The two counters are polled rather than pushed. A blocked pixel must never cost an IPC round trip
 * in main, so the tally is kept in memory there and read back a few seconds later here.
 *
 * 1.3.0: "refresh lists" re-reads the imported files from disk on demand; a file that vanished is
 * flagged on its chip and named in the toast instead of being dropped from the settings.
 */
function AdBlockCard() {
  const t = useT();
  const { data } = useNovus();
  const [status, setStatus] = useState(data?.adBlock ?? null);
  const [top, setTop] = useState([]);
  const [draft, setDraft] = useState('');
  const [probe, setProbe] = useState('');
  const [verdict, setVerdict] = useState('');
  const [missing, setMissing] = useState([]);

  const readCounts = () => {
    api.adblock.status().then(setStatus).catch(() => {});
    api.adblock.top().then((value) => setTop(Array.isArray(value) ? value : [])).catch(() => {});
  };

  useEffect(readCounts, []);
  /* Yalnızca sayılar kendiliğinden değişir; kural tabloları bu kartta bir şeye dokunulmadıkça aynı kalır. */
  useEffect(() => {
    const every = setInterval(readCounts, 4000);
    return () => clearInterval(every);
  }, []);

  /** Her eylem aynı kaptan geçer: main reddetmeyi `{ error }` ile bildirir, gerisi bu karta kalmıştır. */
  const run = async (action, note) => {
    try {
      const res = await action();
      if (res?.error) {
        toast.error(res.error);
        return null;
      }
      if (res && 'enabled' in res) setStatus(res);
      if (note) toast.success(note);
      return res;
    } catch {
      toast.error(t('set.adFailed'));
      return null;
    }
  };

  const on = status?.enabled !== false;
  const custom = status?.customRules ?? [];
  const lists = status?.listFiles ?? [];
  const baseName = String(status?.builtInFile ?? '').split(/[\\/]/).pop();
  const ruleCount = (Number(status?.hosts) || 0) + (Number(status?.patterns) || 0);
  const shortName = (file) => String(file ?? '').split(/[\\/]/).pop() || String(file ?? '');

  const addRule = async () => {
    const rule = draft.trim();
    if (!rule) {
      toast.error(t('set.adNeedRule'));
      return;
    }
    if (await run(() => api.adblock.addRule(rule), t('set.adRuleDone'))) setDraft('');
  };

  const importList = async () => {
    const res = await run(() => api.adblock.importList(), null);
    if (res && !res.canceled) {
      toast.success(t('set.adListDone', { name: shortName(res.file) }));
      setMissing((prev) => prev.filter((item) => item !== res.file));
    }
  };

  /* 1.3.0: yalnızca içe aktarılan dosyalar diskten yeniden okunur; hiçbir şey indirilmez. */
  const refreshLists = async () => {
    const res = await run(() => api.adblock.refreshLists(), null);
    if (!res) return;
    const rows = res.lists ?? [];
    setMissing(rows.filter((row) => !row.ok).map((row) => row.file));
    if (res.missing) {
      toast.warning(t('set.adRefreshMissing', { names: rows.filter((row) => !row.ok).map((row) => row.name).join(', ') }));
    } else if (res.changed) {
      toast.success(t('set.adRefreshChanged', { count: res.changed }));
    } else {
      toast.success(t('set.adRefreshSame', { count: res.refreshed }));
    }
  };

  const removeList = async (file) => {
    const res = await run(() => api.adblock.removeList(file), t('set.adListRemoved'));
    if (res) setMissing((prev) => prev.filter((item) => item !== file));
  };

  const testUrl = async () => {
    const url = probe.trim();
    if (!url) {
      toast.error(t('set.adNeedUrl'));
      return;
    }
    const res = await run(() => api.adblock.test(url), null);
    if (res) setVerdict(res.blocked ? t('set.adTestBlocked', { rule: res.rule }) : t('set.adTestPass'));
  };

  return (
    <Card data-adblock-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="shield" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('set.adTitle')}</CardTitle>
          <CardDescription>{t('set.adDesc')}</CardDescription>
        </div>
        <CardAction>
          <Badge variant={on ? 'success' : 'muted'} data-adblock-state>
            <Icon name={on ? 'shield' : 'ban'} size={12} />
            {on ? t('set.adOn') : t('set.adOff')}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3">
        <ToggleRow
          title={t('set.adMaster')}
          hint={t('set.adMasterHint')}
          checked={on}
          data-adblock-toggle
          onChange={async (value) => {
            await run(() => api.adblock.setEnabled(value), value ? t('set.adOnToast') : t('set.adOffToast'));
          }}
        />

        <div className="grid gap-2 sm:grid-cols-3">
          {[
            ['zap', (Number(status?.total) || 0).toLocaleString(localeTag()), t('set.adTotal')],
            ['clock', (Number(status?.blocked) || 0).toLocaleString(localeTag()), t('set.adSession')],
            ['list', ruleCount.toLocaleString(localeTag()), t('set.adRules')],
          ].map(([icon, value, label]) => (
            <div key={label} data-adblock-count className="rounded-lg bg-muted/25 px-3 py-2.5 ring-1 ring-border/45">
              <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                <Icon name={icon} size={12} />
                {label}
              </div>
              <div className="mt-1 font-mono text-[20px] leading-none tabular-nums">{value}</div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground">
          <span className="rounded-md bg-muted/25 px-2 py-1 ring-1 ring-border/45">{t('set.adHostRules', { hosts: Number(status?.hosts) || 0, patterns: Number(status?.patterns) || 0 })}</span>
          <span className="rounded-md bg-muted/25 px-2 py-1 ring-1 ring-border/45">{t('set.adCosmetic', { count: Number(status?.cosmetic) || 0 })}</span>
          <span className="rounded-md bg-muted/25 px-2 py-1 ring-1 ring-border/45">{t('set.adExceptions', { count: Number(status?.exceptions) || 0 })}</span>
          <span className="rounded-md bg-muted/25 px-2 py-1 ring-1 ring-border/45">{baseName || '–'}</span>
        </div>

        <div className="grid gap-1.5">
          <div className="text-[12px] text-muted-foreground">{t('set.adTop')}</div>
          {top.length ? (
            <div className="grid gap-1" data-adblock-top>
              {top.slice(0, 6).map((row) => (
                <div key={row.host} className="flex items-center gap-2 text-[12px]">
                  <Icon name="ban" size={12} className="text-muted-foreground" />
                  <span className="min-w-0 truncate font-mono" title={row.host}>{row.host}</span>
                  <span className="ml-auto font-mono tabular-nums text-muted-foreground">{row.count}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[12px] text-muted-foreground" data-adblock-top-empty>{t('set.adTopEmpty')}</div>
          )}
        </div>

        <div className="grid gap-2">
          <div className="text-[12px] text-muted-foreground">{t('set.adCustom')}</div>
          <div className="flex items-center gap-2">
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && addRule()}
              placeholder={t('set.adRulePlaceholder')}
              className={cn(INPUT_CLASS, 'font-mono text-[12px]')}
              data-adblock-rule
            />
            <Button size="sm" variant="surface" onClick={addRule} data-adblock-add>
              <Icon name="plus" size={14} />
              {t('set.adAddRule')}
            </Button>
          </div>
          {custom.length ? (
            <div className="flex flex-wrap gap-1.5">
              {custom.map((rule) => (
                <span key={rule} className="flex items-center gap-1.5 rounded-md bg-muted/30 py-1 pl-2 pr-1 font-mono text-[11.5px] ring-1 ring-border/50">
                  {rule}
                  <button type="button" onClick={() => run(() => api.adblock.removeRule(rule), t('set.adRuleRemoved'))} className="grid size-4 place-items-center rounded text-muted-foreground transition-colors hover:text-foreground">
                    <Icon name="close" size={11} />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <div className="text-[12px] text-muted-foreground">{t('set.adCustomEmpty')}</div>
          )}
        </div>

        <div className="grid gap-2">
          <div className="text-[12px] text-muted-foreground">{t('set.adImported')}</div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="surface" onClick={importList} data-adblock-import>
              <Icon name="folder" size={14} />
              {t('set.adImport')}
            </Button>
            {lists.length ? (
              <Tooltip content={t('set.adRefreshTip')}>
                <Button size="sm" variant="surface" onClick={refreshLists} data-adblock-refresh>
                  <Icon name="refresh" size={14} />
                  {t('set.adRefresh')}
                </Button>
              </Tooltip>
            ) : null}
            {lists.length ? (
              lists.map((file) => {
                const gone = missing.includes(file);
                return (
                  <span
                    key={file}
                    data-adblock-list={shortName(file)}
                    data-adblock-list-missing={gone ? '1' : '0'}
                    className={cn(
                      'flex items-center gap-1.5 rounded-md py-1 pl-2 pr-1 text-[11.5px] ring-1',
                      gone ? 'bg-warning/10 ring-warning/40' : 'bg-muted/30 ring-border/50',
                    )}
                    title={gone ? `${file} · ${t('set.adListMissing')}` : file}
                  >
                    <Icon name={gone ? 'circle-alert' : 'file-text'} size={11} className={gone ? 'text-warning' : 'text-muted-foreground'} />
                    {shortName(file)}
                    <button type="button" onClick={() => removeList(file)} className="grid size-4 place-items-center rounded text-muted-foreground transition-colors hover:text-foreground">
                      <Icon name="close" size={11} />
                    </button>
                  </span>
                );
              })
            ) : (
              <span className="text-[11.5px] text-muted-foreground">{t('set.adNoList')}</span>
            )}
          </div>
          <div className="text-[11.5px] text-muted-foreground">{t('set.adImportHint')}</div>
        </div>

        <div className="grid gap-2">
          <div className="flex items-center gap-2">
            <input
              value={probe}
              onChange={(event) => setProbe(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && testUrl()}
              placeholder={t('set.adTestPlaceholder')}
              className={cn(INPUT_CLASS, 'font-mono text-[12px]')}
              data-adblock-probe
            />
            <Button size="sm" variant="ghost" onClick={testUrl} data-adblock-test>
              <Icon name="search" size={14} />
              {t('set.adTest')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => run(() => api.adblock.reset(), t('set.adResetDone'))} data-adblock-reset>
              <Icon name="rotate-ccw" size={14} />
              {t('set.adReset')}
            </Button>
          </div>
          {verdict ? (
            <div className="text-[12px] text-muted-foreground" data-adblock-verdict>{verdict}</div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

/*
 * Yerleşik ses yükseltici (1.1.0).
 *
 * `src/main/audio.js` hands every open tab a Web Audio gain node, which is what lifts a page past the
 * %100 its own player offers. This card is the general half of that control — the switch, the general
 * level, and a row per open tab, so the level can be set from Ayarlar as well as from the browser
 * toolbar. Every row carries what the *page* reported back, which is the only honest way to show that a
 * boost is live rather than merely requested: Chromium refuses the graph without activation inside the
 * page, and refuses it altogether for media the site loads cross-origin without CORS.
 *
 * Writes are debounced here rather than in main, because a slider fires an event per frame and each one
 * would otherwise inject a script into every tab.
 */
function AudioCard() {
  const t = useT();
  const { data } = useNovus();
  const [status, setStatus] = useState(data?.audio ?? null);
  /* Values the user has moved but main has not answered for yet, keyed by tab id and 'master'. */
  const [drafts, setDrafts] = useState({});
  const timers = useRef(new Map());

  const read = () => api.audio.status().then(setStatus).catch(() => {});

  useEffect(() => {
    read();
    /* Rows appear, disappear and change their report on their own; nothing here is pushed from main. */
    const every = setInterval(read, 5000);
    return () => clearInterval(every);
  }, []);

  useEffect(() => {
    const bag = timers.current;
    return () => {
      for (const timer of bag.values()) clearTimeout(timer);
      bag.clear();
    };
  }, []);

  const run = async (action, note) => {
    try {
      const res = await action();
      if (res?.error) {
        toast.error(res.error);
        return null;
      }
      if (res) setStatus(res);
      if (note) toast.success(note);
      return res;
    } catch {
      toast.error(t('set.audioFailed'));
      return null;
    }
  };

  /** One trailing debounce per control, so a drag lands as a single write. */
  const later = (key, fn) => {
    const old = timers.current.get(key);
    if (old) clearTimeout(old);
    timers.current.set(key, setTimeout(() => {
      timers.current.delete(key);
      fn();
    }, 220));
  };

  const pushMaster = (value) => {
    setDrafts((prev) => ({ ...prev, master: value }));
    later('master', async () => {
      const res = await run(() => api.audio.setMaster(value), null);
      if (res) setDrafts((prev) => ({ ...prev, master: undefined }));
    });
  };

  const pushTab = (id, value) => {
    setDrafts((prev) => ({ ...prev, [id]: value }));
    later(id, async () => {
      const res = await run(() => api.audio.setTab(id, value), null);
      if (res) setDrafts((prev) => ({ ...prev, [id]: undefined }));
    });
  };

  const on = status?.enabled !== false;
  const master = drafts.master ?? Number(status?.master ?? 100);
  const masterMax = Number(status?.masterMax) || 200;
  const tabMax = Number(status?.tabMax) || 400;
  const rows = status?.tabs ?? [];
  const remembered = status?.remembered ?? [];
  const label = (state) => ({
    off: t('set.audioOff'),
    idle: t('set.audioIdle'),
    live: t('set.audioLive'),
    pending: t('set.audioPending'),
    gesture: t('set.audioGesture'),
    tainted: t('set.audioTainted'),
  })[state] ?? state;

  const rowState = (entry) => (!on ? 'off' : entry.engaged ? 'live' : entry.reason === 'gesture-needed' || String(entry.reason).endsWith('context') || entry.reason === 'graph-refused' ? 'gesture' : entry.reason === 'cross-origin-media' ? 'tainted' : entry.factor !== 100 ? 'pending' : 'idle');

  return (
    <Card data-audio-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="volume" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('set.audioTitle')}</CardTitle>
          <CardDescription>{t('set.audioDesc')}</CardDescription>
        </div>
        <CardAction>
          <Badge variant={on ? 'success' : 'muted'} data-audio-state>
            <Icon name={on ? 'volume' : 'volume-off'} size={12} />
            {on ? t('set.audioOn') : t('set.audioOff')}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3">
        <ToggleRow
          title={t('set.audioMaster')}
          hint={t('set.audioMasterHint')}
          checked={on}
          data-audio-toggle
          onChange={(value) => run(() => api.audio.setEnabled(value), value ? t('set.audioOnToast') : t('set.audioOffToast'))}
        />

        <div className="grid gap-2">
          <div className="flex items-baseline gap-2 text-[12px] text-muted-foreground">
            <Icon name="sliders" size={12} />
            {t('set.audioGeneral')}
            <span className="ml-auto font-mono tabular-nums text-foreground" data-audio-master-value>{master}%</span>
            {master !== 100 ? (
              <button
                type="button"
                onClick={() => run(() => api.audio.setMaster(100), t('set.audioNeutral'))}
                className="grid size-5 place-items-center rounded text-muted-foreground transition-colors hover:text-foreground"
                aria-label={t('set.audioNeutralAria')}
                data-audio-master-reset
              >
                <Icon name="rotate-ccw" size={12} />
              </button>
            ) : null}
          </div>
          <Slider
            min={0}
            max={masterMax}
            step={5}
            value={master}
            onValueChange={pushMaster}
            aria-label={t('set.audioGeneralAria')}
            data-audio-master
          />
          <div className="text-[11.5px] text-muted-foreground">{t('set.audioMasterRange', { max: masterMax })}</div>
        </div>

        <div className="grid gap-2">
          <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
            {t('set.audioTabs')}
            <span className="font-mono tabular-nums">{rows.length}</span>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => run(() => api.audio.recheck(), t('set.audioRechecked'))} data-audio-recheck>
              <Icon name="refresh" size={13} />
              {t('set.audioRecheck')}
            </Button>
          </div>
          {rows.length ? (
            <div className="grid gap-2">
              {rows.map((entry) => {
                const gain = drafts[entry.id] ?? entry.gain;
                const state = rowState(entry);
                return (
                  <div key={entry.id} data-audio-tab={entry.id} data-audio-tab-state={state} data-audio-tab-gain={gain} data-audio-tab-factor={entry.factor} className="flex items-center gap-2 rounded-lg bg-muted/20 px-2.5 py-2 ring-1 ring-border/45">
                    <span className="w-6 shrink-0 font-mono text-[11px] text-muted-foreground">#{entry.id}</span>
                    <span className="min-w-0 w-[26%] truncate text-[12px]" title={entry.host || '—'}>{entry.host || '—'}</span>
                    <Slider
                      min={0}
                      max={tabMax}
                      step={5}
                      value={gain}
                      onValueChange={(value) => pushTab(entry.id, value)}
                      aria-label={t('set.audioTabAria', { id: entry.id })}
                      data-audio-tab-slider
                      className="min-w-0 flex-1"
                    />
                    <span className="w-11 shrink-0 text-right font-mono text-[11.5px] tabular-nums">{gain}%</span>
                    <span className="w-14 shrink-0 text-right font-mono text-[11px] tabular-nums text-muted-foreground" title={t('set.audioFactorHint')}>
                      {entry.factor}%
                    </span>
                    <span className="w-[68px] shrink-0 truncate text-[11px] text-muted-foreground">{label(state)}</span>
                    {gain !== 100 ? (
                      <button
                        type="button"
                        onClick={() => run(() => api.audio.resetTab(entry.id), t('set.audioNeutral'))}
                        aria-label={t('set.audioNeutralAria')}
                        className="grid size-4 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:text-foreground"
                      >
                        <Icon name="rotate-ccw" size={11} />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="text-[12px] text-muted-foreground" data-audio-tabs-empty>{t('set.audioTabsEmpty')}</div>
          )}
        </div>

        <div className="grid gap-1.5">
          <div className="text-[12px] text-muted-foreground">{t('set.audioRemembered')}</div>
          {remembered.length ? (
            <div className="flex flex-wrap gap-1.5">
              {remembered.map((entry) => (
                <span key={entry.host} data-audio-remember className="flex items-center gap-1.5 rounded-md bg-muted/30 py-1 pl-2 pr-1 text-[11.5px] ring-1 ring-border/50">
                  <Icon name="volume-1" size={11} className="text-muted-foreground" />
                  {entry.host}
                  <span className="font-mono tabular-nums">{entry.gain}%</span>
                  <button
                    type="button"
                    onClick={() => run(() => api.audio.forgetHost(entry.host), t('set.audioForgot'))}
                    aria-label={t('set.audioForget')}
                    data-audio-forget
                    className="grid size-4 place-items-center rounded text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <Icon name="close" size={11} />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <div className="text-[12px] text-muted-foreground">{t('set.audioRememberEmpty')}</div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
          <span className="rounded-md bg-muted/25 px-2 py-1 ring-1 ring-border/45">{t('set.audioCap', { max: tabMax })}</span>
          <span className="rounded-md bg-muted/25 px-2 py-1 ring-1 ring-border/45">{t('set.audioLiveTabs', { count: rows.filter((entry) => entry.engaged).length })}</span>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => run(() => api.audio.resetAll(), t('set.audioResetAllDone'))} data-audio-reset-all>
            <Icon name="undo" size={13} />
            {t('set.audioResetAll')}
          </Button>
        </div>
        <div className="text-[11.5px] text-muted-foreground">{t('set.audioLimitHint')}</div>
      </CardContent>
    </Card>
  );
}

/**
 * Sistem tepsisi (0.8.0). Kapatmak uygulamayı öldürmez, sekmeler açık kalır; tepsi menüsü
 * hızlandırma / yeni sekme / rapor eylemlerini pencere olmadan da verir. `tray:status`
 * tepsinin gerçekten var olup olmadığını bildirir, böylece "küçült" butonu geri dönüşsüz
 * bir şekilde pencereyi kaybetmek yerine reddedebilir.
 */
function TrayCard() {
  const t = useT();
  const { settings, setSettings } = useNovus();
  const [status, setStatus] = useState(null);

  const reload = () => { api.tray.status().then(setStatus).catch(() => {}); };
  useEffect(reload, []);

  const keep = settings.closeToTray !== false;
  const ready = Boolean(status?.ready);

  const hide = async () => {
    const res = await api.tray.hide();
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    toast.success(t('set.trayKeptToast'), { description: t('set.trayKeptHint') });
  };

  const autoReport = async () => {
    const res = await api.report.auto();
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    toast.success(t('set.trayReportToast'), { description: `${res.file}${res.pruned ? ` · ${t('set.trayPruned', { count: res.pruned })}` : ''}` });
    reload();
  };

  return (
    <Card data-tray-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="minimize" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('set.trayTitle')}</CardTitle>
          <CardDescription>{t('set.trayDesc')}</CardDescription>
        </div>
        <CardAction>
          <Badge variant={ready ? 'success' : 'muted'} data-tray-state>
            <Icon name={ready ? 'bell' : 'power'} size={12} />
            {ready ? t('set.trayReady') : t('set.trayAbsent')}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-2">
        <div className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2.5 ring-1 ring-border/50">
          <div className="min-w-0 leading-tight">
            <div className="text-[13px]">{t('tray.keep')}</div>
            <div className="mt-0.5 text-[11.5px] text-muted-foreground">
              {t('set.trayKeepHint', { days: status?.hintCooldownDays ?? 7 })}
            </div>
          </div>
          <Switch
            checked={keep}
            data-tray-toggle
            className="ml-auto"
            onCheckedChange={async (value) => {
              await setSettings({ closeToTray: Boolean(value) });
              toast.success(value ? t('set.trayOnToast') : t('set.trayOffToast'));
              reload();
            }}
          />
        </div>
        {/* Roadmap `rd.autostart`: the login item is armed elsewhere (Ayarlar → "Windows'da başlat"),
            this decides whether that boot shows a window or simply joins the tray. */}
        <div className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2.5 ring-1 ring-border/50">
          <div className="min-w-0 leading-tight">
            <div className="text-[13px]">{t('set.launchTray')}</div>
            <div className="mt-0.5 text-[11.5px] text-muted-foreground">{t('set.launchTrayHint')}</div>
          </div>
          <Switch
            checked={Boolean(settings.launchInTray)}
            data-tray-autostart
            className="ml-auto"
            onCheckedChange={async (value) => {
              await setSettings({ launchInTray: Boolean(value) });
              toast.success(value ? t('set.launchTrayOn') : t('set.launchTrayOff'));
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="surface" onClick={hide} disabled={!ready} data-tray-hide>
            <Icon name="minimize" size={14} />
            {t('set.trayHide')}
          </Button>
          <Button size="sm" variant="ghost" onClick={autoReport} data-report-auto>
            <Icon name="file-text" size={14} />
            {t('set.trayReport')}
          </Button>
        </div>
        <p className="rounded-lg bg-muted/25 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground ring-1 ring-border/45">
          {t('set.trayAutoA')}
          <span className="font-mono text-[10.5px]"> {status?.reportsDir ?? 'reports'} </span>
          {t('set.trayAutoB', { count: status?.reportKeep ?? 6 })}
        </p>
      </CardContent>
    </Card>
  );
}

/**
 * Sekme oturumu (1.0.0). `src/main/tabs.js` writes the strip and the window rectangle to the store
 * whenever they change, and `src/main/index.js` reads them back at boot. The switch is the whole
 * feature: switching it off clears the saved strip immediately, so "do not remember me" also forgets
 * what was already remembered.
 */
function SessionCard() {
  const t = useT();
  const { data, settings, setSettings, refreshData } = useNovus();
  const saved = data?.session ?? {};
  const count = Number(saved.tabs) || 0;
  const on = settings.restoreSession !== false;
  const box = saved.window ?? null;

  const clear = async () => {
    await api.tabs.clearSession().catch(() => {});
    toast.success(t('session.cleared'));
    refreshData?.();
  };

  return (
    <Card data-session-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="history" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('session.title')}</CardTitle>
          <CardDescription>{t('session.desc')}</CardDescription>
        </div>
        <CardAction>
          <Badge variant={on && count ? 'success' : 'muted'} data-session-state>
            <Icon name={on && count ? 'history' : 'power'} size={12} />
            {on ? (count ? t('session.saved', { time: fmtAgo(saved.at), count }) : t('session.none')) : t('session.off')}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-2">
        <div className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2.5 ring-1 ring-border/50">
          <div className="min-w-0 leading-tight">
            <div className="text-[13px]">{t('session.toggle')}</div>
            <div className="mt-0.5 text-[11.5px] text-muted-foreground">{t('session.toggleHint')}</div>
          </div>
          <Switch
            checked={on}
            data-session-toggle
            className="ml-auto"
            onCheckedChange={async (value) => {
              await setSettings({ restoreSession: Boolean(value) });
              toast.success(value ? t('session.on') : t('session.offToast'));
              refreshData?.();
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg bg-muted/25 px-3 py-1.5 text-[11.5px] text-muted-foreground ring-1 ring-border/45">
            {t('window.title')}:{' '}
            {box?.width
              ? t('window.restored', { width: Math.round(box.width), height: Math.round(box.height) })
              : t('window.notRestored')}
          </span>
          <Button size="sm" variant="ghost" onClick={clear} disabled={!count && !box} data-session-clear>
            <Icon name="trash" size={14} />
            {t('session.clear')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

const SLEEP_CHOICES = [0, 15, 30, 60];

/**
 * Uyuyan sekmeler (1.3.0). `src/main/tabs.js` boşta kalan arka plan sekmelerini `sleepAfter` dakika
 * sonra uyutur; sabit, ses çalan, indirme yapan ve etkin sekmeler muaf. Sekmeye dönünce sayfa
 * yeniden yüklenir. Seçim anında kaydedilir, uyku zamanlayıcısı her turda ayarı yeniden okur.
 */
function SleepCard() {
  const t = useT();
  const { settings, setSettings } = useNovus();
  const raw = Number(settings.sleepAfter);
  const value = SLEEP_CHOICES.includes(raw) ? raw : 30;

  return (
    <Card data-sleep-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="moon" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('sleep.title')}</CardTitle>
          <CardDescription>{t('sleep.desc')}</CardDescription>
        </div>
        <CardAction>
          <Badge variant={value > 0 ? 'success' : 'muted'} data-sleep-state>
            <Icon name="moon" size={12} />
            {value > 0 ? t('sleep.on', { minutes: value }) : t('sleep.off')}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-2">
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/30 px-3 py-2.5 ring-1 ring-border/50">
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-[13px]">{t('sleep.row')}</div>
            <div className="mt-0.5 text-[11.5px] text-muted-foreground">{t('sleep.rowHint')}</div>
          </div>
          <Select
            ariaLabel={t('sleep.row')}
            marker="sleep"
            triggerIcon="moon"
            value={String(value)}
            className="w-44"
            onChange={async (next) => {
              const minutes = Number(next) || 0;
              await setSettings({ sleepAfter: minutes });
              toast.success(minutes ? t('sleep.saved', { minutes }) : t('sleep.savedOff'));
            }}
            options={SLEEP_CHOICES.map((minutes) => ({
              value: String(minutes),
              label: minutes ? t('sleep.minutes', { minutes }) : t('sleep.optOff'),
              icon: minutes ? 'moon' : 'power',
            }))}
          />
        </div>
      </CardContent>
    </Card>
  );
}

/** `src/main/censor.js` içindeki `BUDGET_CHOICES` ile aynı liste; arayüz onu içeri alamaz. */
const BUDGET_STEPS = [0, 5, 10, 15, 30, 60];

/**
 * Sansür kartı (1.4.0). Kapalı liste, alan satırları, günlük süre limiti ve PIN kapısı burada
 * yönetilir; sekmeye uygulanan sansür `BrowserPage` üzerinden aynı listeyi okur.
 *
 * Kural bilinçli: kısıtlama *getirmek* her zaman serbest, *kaldırmak* PIN ister. Bu yüzden düğmeler
 * engellenmez — ana sürecin `checkPin` kapısı reddeder ve gerekçe toast olarak görünür.
 */
function CensorCard() {
  const t = useT();
  const [status, setStatus] = useState(null);
  const [host, setHost] = useState('');
  const [pin, setPin] = useState('');
  const [oldPin, setOldPin] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [packLast, setPackLast] = useState(null);

  const read = useCallback(async () => {
    try {
      const res = await api.censor.status();
      if (res && !res.error) setStatus(res);
    } catch {
      /* köprü yoksa (istemci dışı çalışma) kart kendi boş biçimini çizer */
    }
  }, []);

  useEffect(() => { read(); }, [read]);

  const enabled = status?.enabled !== false;
  const rules = Array.isArray(status?.rules) ? status.rules : [];
  const locked = Boolean(status?.locked);
  const hasPin = Boolean(status?.hasPin);
  const budgetMap = useMemo(() => {
    const map = new Map();
    for (const row of status?.budgets ?? []) map.set(String(row?.host ?? ''), Number(row?.minutes) || 0);
    return map;
  }, [status]);

  /* Her eylem ya `{error}` ya da taze özet döndürür; hata yolsa bile ekran yeniden okunur ki
     PIN kapısının kilit durumu ekranda yalan kalmasın. */
  const run = async (kind, action, note) => {
    if (busy) return null;
    setBusy(kind);
    try {
      const res = await action();
      if (res?.error) toast.error(res.error);
      else if (note) toast.success(note, res?.file ? { description: res.file } : undefined);
      await read();
      return res;
    } catch (err) {
      toast.error(String(err?.message ?? err));
      return null;
    } finally {
      setBusy('');
    }
  };

  const addHost = async () => {
    const value = host.trim();
    if (!value) return;
    const res = await run('add', () => api.censor.add(value), t('censor.addedToast', { host: value }));
    if (res && !res.error && !res.already) setHost('');
  };

  const savePin = async () => {
    const value = pin.trim();
    const res = await run('pin', () => api.censor.setPin(value, oldPin), t('censor.pinSetToast'));
    if (res && !res.error) { setPin(''); setOldPin(''); }
  };

  /* Paket: tek JSON, yalnızca çalışma alanları + sansür listesi + notlar. PIN asla dışa gitmez. */
  const runPack = async (kind) => {
    if (busy) return;
    setBusy(kind);
    try {
      const res = kind === 'export' ? await api.pack.export() : await api.pack.import();
      if (res?.canceled) return;
      if (res?.error) return toast.error(res.error);
      const counts = res.counts ?? {};
      setPackLast(kind === 'export'
        ? t('pack.wrote', { ws: counts.workspaces ?? 0, rules: counts.rules ?? 0, notes: counts.notes ?? 0 })
        : t('pack.read', { ws: counts.workspaces ?? 0, rules: counts.rules ?? 0, notes: counts.notes ?? 0 }));
      toast.success(kind === 'export' ? t('pack.exported') : t('pack.imported'), { description: res.file });
      await read();
    } catch (err) {
      toast.error(String(err?.message ?? err));
    } finally {
      setBusy('');
      setConfirmClear(false);
    }
  };

  return (
    <Card data-censor-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="shield-ban" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('censor.title')}</CardTitle>
          <CardDescription>{t('censor.desc')}</CardDescription>
        </div>
        <CardAction>
          <Badge variant={enabled ? (rules.length ? 'destructive' : 'success') : 'muted'} data-censor-state>
            <Icon name={enabled ? 'shield-ban' : 'shield-x'} size={12} />
            {enabled ? t('censor.on', { count: rules.length }) : t('censor.off')}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-2">
        <ToggleRow
          title={t('censor.row')}
          hint={t('censor.rowHint')}
          checked={enabled}
          data-censor-toggle
          onChange={async (value) => {
            await run('enabled', () => api.censor.setEnabled(value, pin.trim() || undefined),
              value ? t('censor.enabledToast') : t('censor.disabledToast'));
            if (!value) setPin('');
          }}
        />

        {/* Alan ekleme: adresin tamamı yazılsa bile ana süreç etki alanına indirger. */}
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={host}
            onChange={(event) => setHost(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addHost(); } }}
            placeholder={t('censor.hostPlaceholder')}
            className="h-9 max-w-72 flex-1 font-mono text-[12.5px]"
            data-censor-host
          />
          <Button size="sm" variant="surface" onClick={addHost} disabled={Boolean(busy) || !host.trim()} data-censor-add>
            <Icon name={busy === 'add' ? 'loader' : 'plus'} size={14} className={busy === 'add' ? 'animate-spin' : ''} />
            {t('censor.add')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirmClear(true)} disabled={!rules.length || Boolean(busy)} data-censor-clear>
            <Icon name="trash" size={14} />
            {t('censor.clear')}
          </Button>
        </div>

        {rules.length ? (
          <div className="grid gap-1.5" data-censor-rules>
            {rules.map((row) => {
              const minutes = budgetMap.get(row.host) ?? 0;
              const used = (status?.budgets ?? []).find((x) => x.host === row.host)?.seconds ?? 0;
              return (
                <div
                  key={row.id ?? row.host}
                  data-censor-rule
                  data-censor-rule-host={row.host}
                  className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/50"
                >
                  <Icon name="shield-ban" size={13} className="text-destructive" />
                  <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]" title={row.host}>{row.host}</span>
                  {minutes ? (
                    <Badge variant="warning" data-censor-used title={t('censor.usedTip', { seconds: used })}>
                      <Icon name="timer" size={11} />
                      {t('censor.budgetLimit', { minutes })}
                    </Badge>
                  ) : null}
                  <Select
                    ariaLabel={t('censor.budget')}
                    marker={`censor-budget-${row.id ?? row.host}`}
                    triggerIcon="timer"
                    value={String(minutes)}
                    className="w-40"
                    onChange={async (next) => {
                      await run('budget', () => api.censor.setBudget(row.host, Number(next) || 0, pin.trim() || undefined),
                        Number(next) ? t('censor.budgetToast', { host: row.host, minutes: Number(next) }) : t('censor.budgetOffToast', { host: row.host }));
                    }}
                    options={BUDGET_STEPS.map((step) => ({
                      value: String(step),
                      label: step ? t('censor.budgetMinutes', { minutes: step }) : t('censor.budgetUnlimited'),
                      icon: step ? 'timer' : 'clock',
                    }))}
                  />
                  <Button size="sm" variant="ghost" onClick={() => run('remove', () => api.censor.remove(row.id ?? row.host, pin.trim() || undefined), t('censor.removedToast', { host: row.host }))} disabled={Boolean(busy)} data-censor-remove>
                    <Icon name="close" size={14} />
                    {t('censor.remove')}
                  </Button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg bg-muted/20 px-3 py-2.5 text-[11.5px] text-muted-foreground ring-1 ring-border/45" data-censor-empty>
            {t('censor.empty')}
          </div>
        )}

        {/* PIN: 4–8 karakter. Kurulduktan sonra kısıtlamaları kaldırmak bu koddan geçer. */}
        <div className="grid gap-2 rounded-lg bg-muted/25 p-3 ring-1 ring-border/45" data-censor-pin-box>
          <div className="flex items-center gap-2 text-[12.5px]">
            <Icon name={locked ? 'lock' : 'key'} size={14} className="text-muted-foreground" />
            <span className="min-w-0 flex-1">{hasPin ? (locked ? t('censor.pinLocked') : t('censor.pinUnlocked')) : t('censor.pinNone')}</span>
            <Badge variant={locked ? 'warning' : hasPin ? 'success' : 'muted'} data-censor-pin-state>
              {locked ? t('censor.pinStateLocked') : hasPin ? t('censor.pinStateOpen') : t('censor.pinStateNone')}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasPin && locked ? (
              <Input
                type="password"
                value={pin}
                onChange={(event) => setPin(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); run('unlock', () => api.censor.unlock(pin.trim()), t('censor.unlockedToast')).then(() => setPin('')); } }}
                placeholder={t('censor.pinUnlockPlaceholder')}
                className="h-9 w-40 font-mono"
                data-censor-pin-unlock-input
              />
            ) : (
              <>
                {/* Eski kod yalnızca kurulu bir PIN varsa anlam taşır; yoksa tek kutu kalır. */}
                {hasPin ? (
                  <Input
                    type="password"
                    value={oldPin}
                    onChange={(event) => setOldPin(event.target.value)}
                    placeholder={t('censor.pinOldPlaceholder')}
                    className="h-9 w-40 font-mono"
                    data-censor-pin-old
                  />
                ) : null}
                <Input
                  type="password"
                  value={pin}
                  onChange={(event) => setPin(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); savePin(); } }}
                  placeholder={hasPin ? t('censor.pinNewPlaceholder') : t('censor.pinSetPlaceholder')}
                  className={cn('h-9 font-mono', hasPin ? 'w-40' : 'w-52')}
                  data-censor-pin-input
                />
              </>
            )}
            {locked ? (
              <Button size="sm" variant="surface" onClick={() => run('unlock', () => api.censor.unlock(pin.trim()), t('censor.unlockedToast')).then(() => setPin(''))} disabled={Boolean(busy) || !pin.trim()} data-censor-pin-unlock>
                <Icon name={busy === 'unlock' ? 'loader' : 'key'} size={14} className={busy === 'unlock' ? 'animate-spin' : ''} />
                {t('censor.pinUnlock')}
              </Button>
            ) : (
              <Button size="sm" variant="surface" onClick={savePin} disabled={Boolean(busy) || !pin.trim()} data-censor-pin-save>
                <Icon name={busy === 'pin' ? 'loader' : 'lock'} size={14} className={busy === 'pin' ? 'animate-spin' : ''} />
                {hasPin ? t('censor.pinChange') : t('censor.pinSet')}
              </Button>
            )}
            {hasPin && !locked ? (
              <>
                <Button size="sm" variant="ghost" onClick={() => run('lock', () => api.censor.lock(), t('censor.lockedToast'))} disabled={Boolean(busy)} data-censor-pin-lock>
                  <Icon name="lock" size={14} />
                  {t('censor.pinLockNow')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => run('pinClear', () => api.censor.clearPin(pin.trim() || oldPin.trim()), t('censor.pinClearedToast')).then(() => { setPin(''); setOldPin(''); })} disabled={Boolean(busy)} data-censor-pin-clear>
                  <Icon name="shield-x" size={14} />
                  {t('censor.pinClear')}
                </Button>
              </>
            ) : null}
          </div>
          <p className="text-[11.5px] leading-4 text-muted-foreground/85">{t('censor.pinHint')}</p>
        </div>

        {/* Tek JSON paketi: arkadaşla paylaşılabilir, ayar ve PIN içermez. */}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="surface" onClick={() => runPack('export')} disabled={Boolean(busy)} data-pack-export>
            <Icon name={busy === 'export' ? 'loader' : 'download'} size={14} className={busy === 'export' ? 'animate-spin' : ''} />
            {t('pack.export')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => runPack('import')} disabled={Boolean(busy)} data-pack-import>
            <Icon name={busy === 'import' ? 'loader' : 'upload'} size={14} className={busy === 'import' ? 'animate-spin' : ''} />
            {t('pack.import')}
          </Button>
          {packLast ? <span className="text-[11.5px] text-muted-foreground" data-pack-last>{packLast}</span> : null}
        </div>

        <p className="rounded-lg bg-muted/25 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground ring-1 ring-border/45">
          {t('censor.footHint')}
        </p>
      </CardContent>
      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent
          title={t('censor.clear')}
          description={t('censor.clearDesc', { count: rules.length })}
          footer={(
            <>
              <Button variant="ghost" onClick={() => setConfirmClear(false)}>{t('common.cancel')}</Button>
              <Button variant="destructive" onClick={() => run('clear', () => api.censor.clear(pin.trim() || undefined), t('censor.clearedToast')).then(() => setConfirmClear(false))} disabled={Boolean(busy)} data-censor-clear-confirm>
                <Icon name={busy === 'clear' ? 'loader' : 'trash'} size={14} className={busy === 'clear' ? 'animate-spin' : ''} />
                {t('censor.clearConfirm')}
              </Button>
            </>
          )}
        >
          <div className="text-[12.5px] text-muted-foreground">{t('censor.clearWarn')}</div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/**
 * Arayüz dili (0.9.0). The choice is written to `settings.lang`; `settings:set` rebuilds the
 * native app menu and the tray menu in main, while `setLang` redraws every dictionary-driven
 * surface here. Nothing reloads and nothing is lost — embedded tabs keep their pages.
 */
function LanguageCard({ systemLocale }) {
  const t = useT();
  const { settings, setSettings } = useNovus();
  const active = LANG_NAMES[settings.lang] ? settings.lang : 'tr';
  const detected = String(systemLocale ?? '').slice(0, 2).toLowerCase();

  const pick = async (code) => {
    if (code === active) return;
    setLang(code);
    await setSettings({ lang: code, langAsked: true });
    // `tNow`, not the rendered `t`: the confirmation has to arrive in the language the user just
    // picked, and `t` is still bound to the one this card was drawn in.
    toast.success(tNow('lang.applied', { name: LANG_NAMES[code] }));
  };

  return (
    <Card data-lang-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="languages" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('lang.cardTitle')}</CardTitle>
          <CardDescription>{t('lang.cardDesc')}</CardDescription>
        </div>
        <CardAction>
          <Badge variant="muted" data-lang-state>{t('lang.systemDetected', { locale: systemLocale ?? 'tr' })}</Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div className="inline-flex self-start rounded-lg bg-muted/40 p-1 ring-1 ring-border/60">
          {['tr', 'en'].map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => pick(code)}
              data-lang-choice={code}
              className={cn(
                'relative flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-[12.5px] transition-colors',
                active === code ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {active === code ? (
                <motion.span
                  layoutId="lang-pill"
                  transition={{ type: 'spring', stiffness: 430, damping: 34 }}
                  className="absolute inset-0 rounded-md bg-accent ring-1 ring-border/80"
                />
              ) : null}
              <span className="relative flex items-center gap-1.5">
                {LANG_NAMES[code]}
                {detected === code ? <span className="text-[10.5px] opacity-60">· {t('lang.suggested')}</span> : null}
              </span>
            </button>
          ))}
        </div>
        <p className="rounded-lg bg-muted/25 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground ring-1 ring-border/45">
          {t('lang.askDesc')}
        </p>
      </CardContent>
    </Card>
  );
}

/**
 * Yedekleme & sistem raporu (0.7.0). Export bundles settings, links, engines, profiles
 * and the newest .reg backups into one JSON file; import validates it, snapshots the
 * current store first, then restores. The report writes a Markdown hardware snapshot.
 * All file paths are chosen in the main process (native save/open dialogs).
 */
function BackupCard({ onRefresh }) {
  const t = useT();
  const [busy, setBusy] = useState('');
  const [last, setLast] = useState(null);
  const [diff, setDiff] = useState(null);
  const [confirmImport, setConfirmImport] = useState(false);

  /* Roadmap `rd.backupDiff`: the answer to "what will change if I import this?" is shown
     here, before the destructive choice, and never written anywhere. */
  const runDiff = async (askBoth) => {
    if (busy) return;
    setBusy('diff');
    try {
      const res = await api.backup.diff({ askBoth });
      if (res?.canceled) return;
      if (res?.error) return toast.error(res.error);
      setDiff(res);
      toast.success(res.identical ? t('set.diffSame') : t('set.diffDone', { count: res.changed }));
    } catch (err) {
      toast.error(String(err?.message ?? err));
    } finally {
      setBusy('');
    }
  };

  const run = async (kind) => {
    if (busy) return;
    setBusy(kind);
    try {
      if (kind === 'export') {
        const res = await api.backup.export();
        if (res?.canceled) return;
        if (res?.error) return toast.error(res.error);
        setLast({ kind: 'export', text: `${res.file} · ${(res.bytes / 1024).toFixed(0)} KB · ${res.regCount} .reg` });
        toast.success(t('set.exported'), { description: res.file });
      } else if (kind === 'import') {
        const res = await api.backup.import();
        if (res?.canceled) return;
        if (res?.error) return toast.error(res.error);
        setLast({ kind: 'import', text: t('set.importCounts', { count: res.counts?.profiles ?? 0, reg: res.regRestored ?? 0 }) });
        toast.success(t('set.imported'), { description: t('set.importedHint') });
        await onRefresh?.();
      } else if (kind === 'report') {
        const res = await api.report.export();
        if (res?.canceled) return;
        if (res?.error) return toast.error(res.error);
        setLast({ kind: 'report', text: `${res.file} · ${(res.bytes / 1024).toFixed(0)} KB` });
        toast.success(t('set.reportSaved'), { description: res.file });
      }
    } catch (err) {
      toast.error(String(err?.message ?? err));
    } finally {
      setBusy('');
      setConfirmImport(false);
    }
  };

  return (
    <Card data-backup-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="download" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('set.backupTitle')}</CardTitle>
          <CardDescription>{t('set.backupDesc')}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="surface" onClick={() => run('export')} disabled={Boolean(busy)} data-backup-export>
            <Icon name={busy === 'export' ? 'loader' : 'download'} size={14} className={busy === 'export' ? 'animate-spin' : ''} />
            {t('set.export')}
          </Button>
          <Button size="sm" variant="surface" onClick={() => setConfirmImport(true)} disabled={Boolean(busy)} data-backup-import>
            <Icon name={busy === 'import' ? 'loader' : 'upload'} size={14} className={busy === 'import' ? 'animate-spin' : ''} />
            {t('set.import')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => run('report')} disabled={Boolean(busy)} data-report-export>
            <Icon name={busy === 'report' ? 'loader' : 'file'} size={14} className={busy === 'report' ? 'animate-spin' : ''} />
            {t('set.report')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => runDiff(false)} disabled={Boolean(busy)} data-backup-diff>
            <Icon name={busy === 'diff' ? 'loader' : 'scale'} size={14} className={busy === 'diff' ? 'animate-spin' : ''} />
            {t('set.diff')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => runDiff(true)} disabled={Boolean(busy)} data-backup-diff-both>
            <Icon name="layers" size={14} />
            {t('set.diffBoth')}
          </Button>
        </div>
        {diff ? (
          <div className="grid gap-1.5 rounded-lg bg-muted/25 p-2.5 ring-1 ring-border/45" data-backup-diff-result>
            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
              <Badge variant={diff.identical ? 'success' : 'warning'}>
                {diff.identical ? t('set.diffSame') : t('set.diffChanged', { count: diff.changed })}
              </Badge>
              <span className="text-muted-foreground">
                {diff.sides.a.live ? t('set.diffLive') : diff.sides.a.label}
                <span className="mx-1 opacity-60">↔</span>
                {diff.sides.b.live ? t('set.diffLive') : diff.sides.b.label}
              </span>
              <Button size="sm" variant="ghost" className="ml-auto h-7 px-2" onClick={() => setDiff(null)}>
                {t('common.close')}
              </Button>
            </div>
            {diff.sections.map((row) => (
              <div key={row.id} className="flex items-baseline gap-2 rounded-md bg-background/40 px-2.5 py-1.5 text-[11.5px] ring-1 ring-border/40">
                <span className="w-24 shrink-0 text-muted-foreground">{t(`set.diffSection.${row.id}`)}</span>
                <span className="font-mono text-[10.5px] opacity-70">{row.aCount} → {row.bCount}</span>
                <span className="ml-auto flex items-center gap-2 font-mono text-[10.5px]">
                  {row.added.length ? <span className="text-success">+{row.added.length}</span> : null}
                  {row.removed.length ? <span className="text-destructive">-{row.removed.length}</span> : null}
                  {row.changed.length ? <span className="text-warning">~{row.changed.length}</span> : null}
                  {!row.added.length && !row.removed.length && !row.changed.length ? <span className="opacity-50">=</span> : null}
                </span>
              </div>
            ))}
          </div>
        ) : null}
        {last ? (
          <div className="rounded-lg bg-muted/30 px-3 py-2 text-[11.5px] text-muted-foreground ring-1 ring-border/50" data-backup-last>
            {t('set.lastOp')} <span className="text-foreground/90">{last.text}</span>
          </div>
        ) : null}
        <p className="rounded-lg bg-muted/25 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground ring-1 ring-border/45">
          {t('set.regNoteA')} <span className="font-mono text-[10.5px]">.reg</span> {t('set.regNoteB')}
          <span className="font-mono text-[10.5px]"> backups/imported </span>
          {t('set.regNoteC')}
          <span className="font-mono text-[10.5px]"> backups/scheduled </span>
          {t('set.regNoteD')}
        </p>
      </CardContent>
      <Dialog open={confirmImport} onOpenChange={setConfirmImport}>
        <DialogContent
          title={t('set.import')}
          description={t('set.importDesc')}
          footer={(
            <>
              <Button variant="ghost" onClick={() => setConfirmImport(false)}>{t('common.cancel')}</Button>
              <Button variant="destructive" onClick={() => run('import')} disabled={Boolean(busy)} data-backup-import-confirm>
                <Icon name={busy === 'import' ? 'loader' : 'upload'} size={14} className={busy === 'import' ? 'animate-spin' : ''} />
                {t('set.importPick')}
              </Button>
            </>
          )}
        >
          <div className="text-[12.5px] text-muted-foreground">{t('set.importWarn')}</div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function ToggleRow({ title, hint, checked, onChange, disabled, ...rest }) {
  return (
    <div className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2.5 ring-1 ring-border/50" {...rest}>
      <div className="min-w-0 leading-tight">
        <div className="text-[13px]">{title}</div>
        {hint ? <div className="mt-0.5 text-[11.5px] text-muted-foreground">{hint}</div> : null}
      </div>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} className="ml-auto" />
    </div>
  );
}

/**
 * The five embedded-browser tab structures, with a live CSS mock of each so the
 * choice is visual instead of a dropdown of words. Picking one is stored in
 * `settings.tabLayout` and applies instantly, even while the browser page is open.
 */
function TabLayoutCard({ value, onPick }) {
  const t = useT();
  const activeIndex = TAB_LAYOUTS.findIndex((layout) => layout.id === value);
  return (
    <Card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="window" size={15} />
        </span>
        <div>
          <CardTitle>{t('set.layoutTitle')}</CardTitle>
          <CardDescription>
            {t('set.layoutDesc')}
          </CardDescription>
        </div>
        <CardAction>
          <div className="hidden items-center gap-1.5 text-[11.5px] text-muted-foreground lg:flex">
            <Kbd>Alt</Kbd>
            <span>+</span>
            <Kbd>Shift</Kbd>
            <span>+</span>
            <Kbd>1</Kbd>
            <span className="opacity-60">…</span>
            <Kbd>5</Kbd>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {TAB_LAYOUTS.map((layout, index) => {
            const active = layout.id === value;
            return (
              <button
                key={layout.id}
                type="button"
                data-tablayout={layout.id}
                onClick={() => !active && onPick(layout.id)}
                aria-pressed={active}
                className={cn(
                  'group relative flex flex-col gap-2 rounded-xl p-2.5 text-left transition-all',
                  'ring-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70',
                  active ? 'bg-primary/10 ring-primary/45' : 'bg-muted/25 ring-border/50 hover:bg-muted/45 hover:ring-border',
                )}
              >
                <span className="flex items-center gap-1.5">
                  <Icon name={layout.icon} size={14} className={cn(active ? 'text-primary' : 'text-muted-foreground')} />
                  <span className={cn('text-[12.5px] font-medium', active && 'text-foreground')}>{t(`tab.layout.${layout.id}`)}</span>
                  {active ? (
                    <motion.span layoutId="tablayout-check" className="ml-auto grid size-4 place-items-center rounded-full bg-primary text-primary-foreground">
                      <Icon name="check" size={10} />
                    </motion.span>
                  ) : (
                    <span className="ml-auto text-[10.5px] tabular-nums text-muted-foreground/55 opacity-0 transition-opacity group-hover:opacity-100">
                      {t('set.layoutKbd', { n: index + 1 })}
                    </span>
                  )}
                </span>
                <span className="block h-[68px] overflow-hidden rounded-lg bg-background/60 p-1.5 ring-1 ring-border/40">
                  <LayoutPreview layout={layout.id} active />
                </span>
                <span className="text-[11.5px] leading-tight text-muted-foreground">{t(`tab.layoutHint.${layout.id}`)}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-[11.5px] text-muted-foreground">
          {t('set.layoutCurrent')} <span className="text-foreground">{layoutName(TAB_LAYOUTS[activeIndex]?.id ?? 'pills')}</span> {t('set.layoutHintA')}
          <Icon name="grip" size={11} className="mx-1 inline-block align-[-1px]" />
          {t('set.layoutHintB')}
        </p>
      </CardContent>
    </Card>
  );
}

/**
 * Every shortcut the shell actually binds, in one place. Keeping it next to the
 * settings it controls means a user who discovers a feature can learn how to repeat
 * it without opening a README — and `npm run selftest` checks this list still
 * matches the handlers in AppShell / BrowserPage / HubPage.
 */
function ShortcutsCard() {
  const t = useT();
  /* 1.3.0: the rows come from `lib/shortcuts`, the same list the F1 dialog draws. */
  const groups = shortcutGroups(t);

  return (
    <Card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="key" size={15} />
        </span>
        <div>
          <CardTitle>{t('set.scTitle')}</CardTitle>
          <CardDescription>{t('set.scDesc')}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-4 md:grid-cols-3">
        {groups.map((group) => (
          <div key={group.id} className="grid content-start gap-1.5 rounded-xl bg-muted/25 p-3 ring-1 ring-border/50">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              <Icon name={group.icon} size={12} />
              {group.name}
            </div>
            {group.items.map(({ keys, label }) => (
              <div key={keys} className="flex items-baseline gap-2 text-[12.5px]" data-shortcut={keys}>
                <Kbd className="shrink-0">{keys}</Kbd>
                <span className="min-w-0 flex-1 truncate text-muted-foreground" title={label}>{label}</span>
              </div>
            ))}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------ engine table */

const ENGINE_PAGE = 12;
/*
 * Yalnızca ana süreç hiç kategori vermediğinde kullanılan düşüş listesi. +18 kategorisi burada
 * tutulmaz: o satırlar zaten ana sürecin yolladığı listeyle gelir, yani `categories` dolu olur.
 * Sözlük dışına çıkan tek bir arayüz metni bile bu dosyada duramaz (selftest bu satırı tarar).
 */
const ENGINE_CATEGORY_FALLBACK = ['genel', 'bilgi', 'video', 'kod', 'diger', 'yapay-zeka', 'bilim'];
const ENGINE_ID_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const EMPTY_ENGINE_FORM = { id: '', name: '', template: '', shortcut: '', category: 'diger', color: '#7C8894' };

/** Mirror of buildUrl's {q} handling so the row/dialog can preview the target URL. */
function previewTemplate(template) {
  const text = String(template ?? '').trim();
  if (!text) return '';
  const sample = encodeURIComponent('novus test');
  if (/\{q\}/i.test(text)) return text.replace(/\{q\}/gi, sample);
  return `${text}${text.includes('?') ? '&' : '?'}q=${sample}`;
}

function EngineTable({ categories, onSaved }) {
  const t = useT();
  const { engines, selectedEngines } = useNovus();
  const [query, setQuery] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [limit, setLimit] = useState(ENGINE_PAGE);

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(localeTag());
    if (!needle) return engines;
    return engines.filter((engine) => `${engine.name} ${engine.id} ${engine.shortcut ?? ''} ${engine.category ?? ''}`.toLocaleLowerCase(localeTag()).includes(needle));
  }, [engines, query]);
  const shown = visible.slice(0, limit);
  const enabledCount = engines.filter((engine) => engine.enabled !== false).length;

  const reset = async () => {
    if (resetting) return;
    setResetting(true);
    await api.engines.reset();
    await onSaved();
    setResetting(false);
    setResetOpen(false);
    setQuery('');
    toast.warning(t('eng.resetToast'));
  };

  const restore = async (engine) => {
    const res = await api.engines.upsert({ ...engine, enabled: engine.enabled !== false }).catch((err) => ({ error: String(err?.message ?? err) }));
    if (res?.error) return toast.error(res.error);
    await onSaved();
    toast.success(t('eng.restored', { name: engine.name }));
    return res;
  };

  const remove = async (engine) => {
    await api.engines.remove(engine.id);
    await onSaved();
    toast.warning(t('eng.removed', { name: engine.name }), { action: { label: t('common.undo'), onClick: () => restore(engine) } });
  };

  return (
    <Card data-engine-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="search" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('eng.title')}</CardTitle>
          <CardDescription>
            {t('eng.desc', { count: engines.length, enabled: enabledCount, selected: selectedEngines.length })}
          </CardDescription>
        </div>
        <CardAction className="flex flex-wrap items-center gap-1.5">
          <AdultControl />
          <div className="relative w-[168px]">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">
              <Icon name="search" size={13} />
            </span>
            <Input
              data-engine-search
              value={query}
              onChange={(event) => { setQuery(event.target.value); setLimit(ENGINE_PAGE); }}
              placeholder={t('eng.search')}
              className="h-8 pl-8 text-[12.5px]"
            />
          </div>
          <Button size="sm" variant="brand" onClick={() => setAddOpen(true)} data-engine-add>
            <Icon name="plus" size={14} />
            {t('eng.add')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setResetOpen(true)} data-engine-reset>
            <Icon name="undo" size={14} />
            {t('eng.defaultBtn')}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-1.5">
        <AdultNotice />
        {!visible.length ? (
          <EmptyState icon="search-x" title={t('eng.empty')} hint={t('eng.emptyHint')} />
        ) : (
          shown.map((engine) => (
            <EngineRow key={engine.id} engine={engine} categories={categories} onSaved={onSaved} onRemove={remove} />
          ))
        )}
        {visible.length > shown.length ? (
          <Button size="sm" variant="surface" className="mt-1 w-full" onClick={() => setLimit((prev) => prev + ENGINE_PAGE)} data-engine-more>
            <Icon name="chevron-right" size={14} className="rotate-90" />
            {t('eng.more', { count: visible.length - shown.length })}
          </Button>
        ) : null}
      </CardContent>
      <AddEngineDialog open={addOpen} onOpenChange={setAddOpen} categories={categories} onSaved={onSaved} />
      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent
          title={t('eng.resetTitle')}
          description={t('eng.resetDesc')}
          footer={(
            <>
              <Button variant="ghost" onClick={() => setResetOpen(false)}>{t('common.cancel')}</Button>
              <Button variant="destructive" onClick={reset} disabled={resetting} data-engine-reset-confirm>
                <Icon name={resetting ? 'loader' : 'undo'} size={14} className={resetting ? 'animate-spin' : ''} />
                {t('eng.resetConfirm')}
              </Button>
            </>
          )}
        >
          <DialogBody className="text-[12.5px] text-muted-foreground">
            {t('eng.resetWarn')}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function EngineRow({ engine, categories, onSaved, onRemove }) {
  const t = useT();
  const [draft, setDraft] = useState({
    name: engine.name ?? '',
    template: engine.template ?? '',
    shortcut: engine.shortcut ?? '',
    category: engine.category ?? 'diger',
    color: engine.color ?? '#7C8894',
  });
  const [busy, setBusy] = useState('');
  const dirty =
    draft.name !== (engine.name ?? '') ||
    draft.template !== (engine.template ?? '') ||
    draft.shortcut !== (engine.shortcut ?? '') ||
    draft.category !== (engine.category ?? 'diger') ||
    draft.color !== (engine.color ?? '#7C8894');

  // Keep the row in sync when the stored engine changes underneath (reset, undo).
  useEffect(() => {
    setDraft({
      name: engine.name ?? '',
      template: engine.template ?? '',
      shortcut: engine.shortcut ?? '',
      category: engine.category ?? 'diger',
      color: engine.color ?? '#7C8894',
    });
  }, [engine.name, engine.template, engine.shortcut, engine.category, engine.color]);

  const persist = async () => {
    if (busy) return null;
    setBusy('save');
    const res = await api.engines.upsert({
      id: engine.id,
      ...draft,
      name: draft.name.trim(),
      template: draft.template.trim(),
      shortcut: draft.shortcut.trim(),
      color: draft.color,
    }).catch((err) => ({ error: String(err?.message ?? err) }));
    setBusy('');
    if (res?.error) {
      toast.error(res.error);
      return res;
    }
    await onSaved();
    toast.success(t('eng.saved', { name: res.engine?.name ?? engine.name }));
    return res;
  };

  const toggleEnabled = async (next) => {
    if (busy) return;
    setBusy('enable');
    const res = await api.engines.upsert({ id: engine.id, enabled: next }).catch((err) => ({ error: String(err?.message ?? err) }));
    setBusy('');
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    await onSaved();
  };

  const options = (categories.length ? categories : ENGINE_CATEGORY_FALLBACK).map((value) => ({ value, label: value }));
  const swatch = /^#[0-9a-fA-F]{6}$/.test(draft.color) ? draft.color : '#7C8894';

  return (
    <div
      data-engine-row={engine.id}
      data-engine-dirty={dirty ? '1' : '0'}
      className="grid min-w-0 items-center gap-2 rounded-lg bg-muted/25 px-2.5 py-2 ring-1 ring-border/50 md:grid-cols-[auto_auto_auto_minmax(105px,1fr)_minmax(180px,1.5fr)_92px_84px_auto]"
    >
      {/* The engine's own brand file, so a row reads as the site it searches. */}
      <EngineLogo engine={engine} size={19} className="justify-self-center" />
      <span className="flex items-center" title={engine.enabled === false ? t('eng.rowOff') : t('eng.rowOn')}>
        <Switch
          data-engine-enabled={engine.id}
          checked={engine.enabled !== false}
          disabled={busy === 'enable'}
          onCheckedChange={toggleEnabled}
          aria-label={t('eng.rowAria', { name: engine.name })}
        />
      </span>
      <input
        type="color"
        value={swatch}
        onChange={(event) => setDraft({ ...draft, color: event.target.value })}
        className="size-8 min-w-0 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
        title={t('eng.color')}
        aria-label={t('eng.colorAria', { name: engine.name })}
        data-engine-field="color"
      />
      <input
        value={draft.name}
        onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        className={INPUT_CLASS}
        placeholder={t('eng.namePlaceholder')}
        aria-label={t('eng.nameAria', { name: engine.name })}
        data-engine-field="name"
      />
      <input
        value={draft.template}
        onChange={(event) => setDraft({ ...draft, template: event.target.value })}
        className={cn(INPUT_CLASS, 'font-mono text-[12px]')}
        placeholder="https://…?q={q}"
        spellCheck={false}
        title={previewTemplate(draft.template) || t('eng.template')}
        aria-label={t('eng.templateAria', { name: engine.name })}
        data-engine-field="template"
      />
      <Select
        ariaLabel={t('eng.category')}
        value={draft.category}
        options={options}
        onChange={(value) => setDraft({ ...draft, category: value })}
        className="h-9 text-[12.5px]"
      />
      <input
        value={draft.shortcut}
        onChange={(event) => setDraft({ ...draft, shortcut: event.target.value })}
        className={INPUT_CLASS}
        placeholder={t('eng.shortcutPlaceholder')}
        aria-label={t('eng.shortcutAria', { name: engine.name })}
        data-engine-field="shortcut"
      />
      <div className="flex items-center justify-end gap-1">
        {engine.adult === true ? <AdultTag /> : null}
        {engine.enabled === false ? <Badge variant="muted">{t('eng.off')}</Badge> : null}
        <Button
          size="icon-sm"
          variant={dirty ? 'brand' : 'ghost'}
          onClick={persist}
          disabled={!dirty || Boolean(busy)}
          title={t('common.save')}
          aria-label={t('eng.saveAria', { name: engine.name })}
          data-engine-save={engine.id}
        >
          <Icon name={busy === 'save' ? 'loader' : 'check'} size={14} className={busy === 'save' ? 'animate-spin' : ''} />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          onClick={() => onRemove?.(engine)}
          disabled={Boolean(busy)}
          title={t('common.remove')}
          aria-label={t('eng.removeAria', { name: engine.name })}
          data-engine-remove={engine.id}
        >
          <Icon name="trash" size={14} />
        </Button>
      </div>
    </div>
  );
}

function AddEngineDialog({ open, onOpenChange, categories, onSaved }) {
  const t = useT();
  const { selectEngines, selectedEngines } = useNovus();
  const [form, setForm] = useState(EMPTY_ENGINE_FORM);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(EMPTY_ENGINE_FORM);
      setBusy(false);
    }
  }, [open]);

  const preview = previewTemplate(form.template);
  const options = (categories.length ? categories : ENGINE_CATEGORY_FALLBACK).map((value) => ({ value, label: value }));
  const swatch = /^#[0-9a-fA-F]{6}$/.test(form.color) ? form.color : '#7C8894';

  const submit = async () => {
    if (busy) return null;
    const id = form.id.trim().toLowerCase();
    if (!ENGINE_ID_RE.test(id)) return toast.error(t('eng.idInvalid'));
    if (!/^https?:\/\//i.test(form.template.trim())) return toast.error(t('eng.templateInvalid'));
    setBusy(true);
    const res = await api.engines.upsert({
      create: true,
      id,
      name: form.name.trim() || id,
      template: form.template.trim(),
      shortcut: form.shortcut.trim(),
      category: form.category,
      color: form.color,
      enabled: true,
    }).catch((err) => ({ error: String(err?.message ?? err) }));
    setBusy(false);
    if (res?.error) {
      toast.error(res.error);
      return res;
    }
    await onSaved();
    selectEngines([...new Set([...selectedEngines, id])]);
    onOpenChange(false);
    toast.success(t('eng.added', { name: res.engine?.name ?? id }));
    return res;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('eng.newTitle')}
        description={t('eng.newDesc')}
        footer={(
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
            <Button variant="brand" onClick={submit} disabled={busy} data-engine-add-submit>
              <Icon name={busy ? 'loader' : 'plus'} size={14} className={busy ? 'animate-spin' : ''} />
              {t('eng.addBtn')}
            </Button>
          </>
        )}
      >
        <DialogBody className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="id" hint={t('eng.idHint')}>
              <Input
                data-engine-add-id
                value={form.id}
                onChange={(event) => setForm({ ...form, id: event.target.value.toLowerCase() })}
                placeholder="tardigrade"
                className="font-mono text-[12.5px]"
              />
            </Field>
            <Field label={t('eng.name')}>
              <Input data-engine-add-name value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Tardigrade" />
            </Field>
          </div>
          <Field label={t('eng.template')} hint={t('eng.templateHint')}>
            <Input
              data-engine-add-template
              value={form.template}
              onChange={(event) => setForm({ ...form, template: event.target.value })}
              placeholder="https://tardigrade.in/search?q={q}"
              className="font-mono text-[12.5px]"
              spellCheck={false}
            />
          </Field>
          <div className="break-all rounded-lg bg-muted/30 px-3 py-2 text-[11.5px] text-muted-foreground ring-1 ring-border/45">
            {t('eng.preview')} <span className="font-mono text-[11px] text-foreground/90" data-engine-add-preview>{preview || '—'}</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('eng.shortcut')}>
              <Input
                data-engine-add-shortcut
                value={form.shortcut}
                onChange={(event) => setForm({ ...form, shortcut: event.target.value.toLowerCase() })}
                placeholder="tg"
                className="font-mono text-[12.5px]"
              />
            </Field>
            <Field label={t('eng.category')}>
              <Select
                ariaLabel={t('eng.category')}
                value={form.category}
                options={options}
                onChange={(value) => setForm({ ...form, category: value })}
                className="w-full"
              />
            </Field>
            <Field label={t('eng.color')}>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={swatch}
                  onChange={(event) => setForm({ ...form, color: event.target.value })}
                  className="size-9 min-w-0 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
                  aria-label={t('eng.color')}
                  data-engine-add-color
                />
                <span className="font-mono text-[11.5px] text-muted-foreground">{swatch.toUpperCase()}</span>
              </div>
            </Field>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
