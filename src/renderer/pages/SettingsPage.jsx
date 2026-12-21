import { useEffect, useMemo, useState } from 'react';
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
import { Switch } from '../components/ui/controls';
import { Select, useOpenModes } from '../components/ui/select';
import { Dialog, DialogBody, DialogContent } from '../components/ui/dialog';
import { Icon } from '../components/icons';
import { BrowserLogo } from '../components/icons/brand';
import { EmptyState, Kbd } from '../components/ui/misc';
import { LayoutPreview, TAB_LAYOUTS, layoutName } from '../components/browser/TabStrip';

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

  const browserOptions = useMemo(
    () => [
      { value: 'default', label: tNow('set.defaultWindows') },
      ...browsers.map((browser) => ({ value: browser.id, label: browser.name ?? browser.id })),
    ],
    [browsers],
  );

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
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

        <Card>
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

      <TabLayoutCard value={settings.tabLayout ?? 'pills'} onPick={(value) => save({ tabLayout: value }, t('shell.tabLayout', { name: layoutName(value) }))} />

      <ShortcutsCard />

      <TrayCard />

      <SessionCard />

      <LanguageCard systemLocale={data?.systemLocale} />

      <EngineTable categories={categories} onSaved={refreshData} />

      <BackupCard onRefresh={refreshData} />

      <Card>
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

const INPUT_CLASS =
  'flex h-9 w-full min-w-0 rounded-lg border border-input bg-muted/40 px-3 text-sm outline-none transition-colors placeholder:text-muted-foreground/70 focus-visible:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-ring/35';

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
  const [confirmImport, setConfirmImport] = useState(false);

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
        </div>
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

function ToggleRow({ title, hint, checked, onChange, disabled }) {
  return (
    <div className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2.5 ring-1 ring-border/50">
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
  const groups = [
    {
      name: t('set.scGeneral'),
      icon: 'command',
      items: [
        ['Ctrl K', t('set.scPalette')],
        ['Alt 1 … 9', t('set.scPages')],
        ['/', t('set.scFocus')],
        ['Alt B', t('set.scSidebar')],
        ['F5', t('set.scRefresh')],
      ],
    },
    {
      name: t('set.scBrowser'),
      icon: 'tab',
      items: [
        ['Ctrl T', t('set.scNewTab')],
        ['Ctrl W', t('set.scCloseTab')],
        ['Ctrl Tab', t('set.scNextTab')],
        ['Ctrl 1 … 9', t('set.scJumpTab')],
        ['Alt Shift 1 … 5', t('set.scLayout')],
        ['Ctrl Shift D', t('set.scDetach')],
      ],
    },
    {
      name: 'Link Hub',
      icon: 'link',
      items: [
        ['V', t('set.scView')],
        ['F', t('set.scFilter')],
        [t('set.scDragKey'), t('set.scReorder')],
      ],
    },
  ];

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
          <div key={group.name} className="grid gap-1.5 rounded-xl bg-muted/25 p-3 ring-1 ring-border/50">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              <Icon name={group.icon} size={12} />
              {group.name}
            </div>
            {group.items.map(([keys, label]) => (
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
      className="grid min-w-0 items-center gap-2 rounded-lg bg-muted/25 px-2.5 py-2 ring-1 ring-border/50 md:grid-cols-[auto_auto_minmax(105px,1fr)_minmax(180px,1.5fr)_92px_84px_auto]"
    >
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
