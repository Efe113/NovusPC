import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useT } from '../lib/i18n';
import { useNovus } from '../lib/store';
import { fmtAgo, fmtBytes } from '../lib/format';
import { Markdown } from '../lib/markdown';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Badge } from './ui/badge';
import { Field, Input } from './ui/input';
import { Switch } from './ui/controls';
import { Icon } from './icons';

/**
 * Application update flow (0.9.0).
 *
 * Three states drive the whole card, and only main decides them:
 *   · checked but nothing newer  → "up to date"
 *   · a newer release with an artifact → download, then install
 *   · a failed / unconfigured check → the reason, never a blank spinner
 *
 * The install button is deliberately two actions: tick the confirmation, then start. Downloading
 * a package changes nothing on the system, running it does, and Novus never does that on its own.
 *
 * 1.0.0 adds *when* the installer runs. A packaged build cannot be rewritten while it is executing,
 * so the default there is to park the verified package in the store and start it from the quit path
 * (src/main/index.js `before-quit`). Running from source still installs straight away.
 */
export default function UpdateCard() {
  const t = useT();
  const { data, settings, setSettings } = useNovus();
  const [state, setState] = useState(null);
  const [phase, setPhase] = useState('idle');
  const [progress, setProgress] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [when, setWhen] = useState(null);
  const [editing, setEditing] = useState(false);
  const [sources, setSources] = useState({ url: '', repo: '', dir: '' });
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const sync = useCallback((next) => {
    if (!mounted.current || !next) return;
    setState(next);
    // Only `status()` carries the saved sources; a check result must not blank the fields.
    if (next.settings) {
      setSources({
        url: next.settings.url ?? '',
        repo: next.settings.repo ?? '',
        dir: next.settings.dir ?? '',
      });
    }
    if (next.available && next.downloaded?.verified) setPhase('ready');
    else if (next.available && next.downloaded) setPhase('checksum');
    else if (next.available) setPhase('idle');
  }, []);

  useEffect(() => {
    api.update.status().then(sync).catch(() => {});
    const off = api.update.onProgress?.((step) => {
      if (step?.phase === 'progress') { setProgress(step); return; }
      if (step?.phase === 'start') { setPhase('downloading'); setProgress(step); return; }
      if (step?.phase === 'done') { setPhase('ready'); setProgress(null); return; }
      if (step?.phase === 'checksum') { setPhase('checksum'); setProgress(null); return; }
      setPhase('idle');
    });
    return () => off?.();
  }, [sync]);

  const check = async () => {
    setPhase('checking');
    try {
      const res = await api.update.check();
      sync(res);
      if (res?.available) { toast.success(t('update.available'), { description: `v${res.version}` }); setPhase('idle'); }
      else if (res?.upToDate) { toast.info(t('update.upToDate'), { description: `v${res.current}` }); setPhase('idle'); }
      else { setPhase('failed'); toast.error(res?.error ?? t('update.failed')); }
    } catch {
      setPhase('failed');
      toast.error(t('update.failed'));
    }
  };

  const download = async () => {
    setPhase('downloading');
    const res = await api.update.download().catch(() => null);
    if (!res?.ok) {
      setPhase(res?.reason === 'cancelled' ? 'idle' : 'failed');
      toast.error(res?.error ?? t('update.downloadFailed'));
      return;
    }
    setProgress(null);
    setPhase('ready');
    toast.success(t('update.downloadDone'), { description: res.file });
    refresh();
  };

  const stop = async () => {
    await api.update.stop().catch(() => {});
    setPhase('idle');
    setProgress(null);
  };

  /* `status()` is the only call that carries the sources, the queue and the check together. */
  const refresh = () => {
    api.update.status().then((next) => { if (next) setState((prev) => ({ ...prev, ...next })); }).catch(() => {});
  };

  const disarm = async () => {
    setConfirming(false);
    // One consent per installer run: the switch goes back to off so the next release asks again.
    await setSettings({ updateArmed: false });
  };

  const install = async () => {
    if (mode === 'quit') {
      const queued = await api.update.install(true, 'quit').catch(() => null);
      if (!queued?.ok) {
        toast.error(queued?.error ?? t('update.installFailed'));
        return;
      }
      await disarm();
      toast.success(t('update.queued'), { description: t('update.queuedHint') });
      refresh();
      return;
    }
    const res = await api.update.install(true, 'now').catch(() => null);
    if (!res?.ok) { toast.error(res?.error ?? t('update.installFailed')); return; }
    await disarm();
    toast.success(t('update.installed'), { description: res.file });
  };

  /** Queue and leave straight away — the single-click path for "update me now". */
  const quitNow = async () => {
    const res = await api.update.quitAndInstall(true).catch(() => null);
    if (res && !res.ok) {
      toast.error(res.error ?? t('update.installFailed'));
      return;
    }
    await setSettings({ updateArmed: false });
    toast.success(t('update.quitting'), { description: t('update.queuedHint') });
  };

  const cancelQueue = async () => {
    await api.update.cancelQueue().catch(() => {});
    toast.info(t('update.queueCleared'));
    refresh();
  };

  const saveSource = async (patch) => {
    await setSettings(patch);
    toast.success(t('update.saved'));
    setPhase('idle');
    // Re-read the whole snapshot: the active source and the source label both follow the write.
    api.update.status().then(sync).catch(() => {});
  };

  const pickFolder = async () => {
    const dir = await api.sys.pickFolder().catch(() => null);
    if (dir) await saveSource({ updateDir: dir });
  };

  const available = Boolean(state?.available);
  const downloaded = state?.downloaded;
  const verified = Boolean(downloaded?.verified);
  /* A queued install outlives the check it came from (it lives in the store), so the card has to
     be able to show it on a boot where no denetim has happened yet. */
  const pending = state?.pending ?? { queued: false };
  const packaged = Boolean(state?.packaged);
  const mode = when ?? (packaged ? 'quit' : 'now');
  const sourceKind = state?.source ?? (sources.url ? 'url' : sources.repo ? 'repo' : sources.dir ? 'dir' : 'none');
  // `status()` answers even before the first denetim, so "no source" and "nothing checked yet"
  // are derived from the saved sources and the snapshot instead of being assumed from a failure.
  const configured = sourceKind !== 'none';
  const neverChecked = !state?.reason && !state?.checkedAt;
  const badge = pending.queued
    ? { label: t('update.queued'), tone: 'warning' }
    : !configured || state?.reason === 'not-configured'
      ? { label: t('update.notConfigured'), tone: 'muted' }
      : neverChecked
        ? { label: t('update.notChecked'), tone: 'muted' }
        : state.available
          ? { label: t('update.available'), tone: 'warning' }
          : state.upToDate
            ? { label: t('update.upToDate'), tone: 'success' }
            : { label: state.error ?? t('update.failed'), tone: 'destructive' };

  return (
    <Card data-update-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/25">
          <Icon name={phase === 'checking' || phase === 'downloading' ? 'loader' : 'cloud-download'} size={15} className={phase === 'checking' || phase === 'downloading' ? 'animate-spin' : ''} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('update.title')}</CardTitle>
          <CardDescription>{t('update.desc')}</CardDescription>
        </div>
        <CardAction>
          <Badge variant={badge.tone} data-update-state>{badge.label}</Badge>
        </CardAction>
      </CardHeader>

      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
          <span className="rounded-lg bg-muted/35 px-2.5 py-1 ring-1 ring-border/50">
            {t('update.current')} <span className="font-mono text-[11.5px] text-foreground">v{state?.current ?? data?.appVersion ?? '–'}</span>
          </span>
          <span className="rounded-lg bg-muted/35 px-2.5 py-1 ring-1 ring-border/50">
            {t('update.source')} <span className="font-mono text-[11.5px] text-foreground">{t(`update.source.${sourceKind}`)}{state?.sourceValue ? ` · ${shortSource(state.sourceValue)}` : ''}</span>
          </span>
          {state?.version && available ? (
            <span className="rounded-lg bg-warning/15 px-2.5 py-1 text-warning ring-1 ring-warning/30">
              {t('update.latestVersion', { version: state.version })}
            </span>
          ) : null}
          {state?.checkedAt ? <span className="ml-auto text-[11px]">{t('update.lastCheck', { time: fmtAgo(state.checkedAt) })}</span> : null}
        </div>

        {state?.error && state.reason !== 'not-configured' ? (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-[11.5px] text-destructive ring-1 ring-destructive/25">
            {state.error}
            {state.reason ? ` · ${t(`update.reason.${state.reason}`, { status: state.status ?? '' }) ?? state.reason}` : ''}
          </p>
        ) : null}
        {!configured || state?.reason === 'not-configured' ? (
          <p className="rounded-lg bg-muted/25 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground ring-1 ring-border/45">
            {t('update.notConfiguredHint')}
          </p>
        ) : null}

        {state?.notes && available ? (
          <div className="rounded-lg bg-muted/25 px-3 py-2 ring-1 ring-border/45">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground/80">{t('update.notes')}</div>
            <Markdown
              text={state.notes}
              data-update-notes
              className="scrollbar-thin mt-1 grid max-h-28 gap-1 overflow-y-auto text-[12px] leading-relaxed text-muted-foreground"
            />
          </div>
        ) : null}

        {progress && phase === 'downloading' ? (
          <div className="grid gap-1.5">
            <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
              <span>{t('update.downloading')}</span>
              <span className="ml-auto font-mono">{progress.percent ?? 0}%</span>
              <span className="font-mono">{fmtBytes(progress.received)} / {fmtBytes(progress.total)}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted/60">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-200"
                style={{ width: `${Math.max(3, progress.percent ?? 0)}%` }}
                data-update-progress
              />
            </div>
          </div>
        ) : null}

        {downloaded ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/25 px-3 py-2 text-[11.5px] ring-1 ring-border/45">
            <Icon name={verified ? 'shield' : 'alert'} size={13} className={verified ? 'text-success' : 'text-destructive'} />
            <span className={verified ? 'text-success' : 'text-destructive'}>{verified ? t('update.verified') : t('update.checksumFail')}</span>
            <span className="font-mono text-muted-foreground" title={downloaded.file}>{downloaded.name}</span>
            <span className="text-muted-foreground">{fmtBytes(downloaded.size)}</span>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => api.update.reveal()} data-update-reveal>
              <Icon name="folder" size={13} />
              {t('update.showFile')}
            </Button>
          </div>
        ) : null}

        {pending.queued ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-warning/10 px-3 py-2 text-[11.5px] ring-1 ring-warning/25" data-update-queued>
            <Icon name="clock" size={13} className="text-warning" />
            <span className="text-warning">{t('update.queued')}</span>
            <span className="font-mono text-muted-foreground" title={pending.file}>
              {pending.version ? t('update.queuedFile', { name: pending.name, version: pending.version }) : pending.name}
            </span>
            <span className="text-muted-foreground">{pending.missing ? t('update.queuedMissing') : t('update.queuedHint')}</span>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={cancelQueue} data-update-cancel-queue>
              <Icon name="close" size={13} />
              {t('update.cancelQueue')}
            </Button>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="surface" onClick={check} disabled={phase === 'checking' || phase === 'downloading'} data-update-check>
            <Icon name="refresh" size={14} />
            {phase === 'checking' ? t('update.checking') : t('update.check')}
          </Button>
          {available && !verified ? (
            <Button size="sm" variant="brand" onClick={download} disabled={phase === 'downloading'} data-update-download>
              <Icon name="download" size={14} />
              {phase === 'downloading' ? t('update.downloading') : t('update.download')}
            </Button>
          ) : null}
          {phase === 'downloading' ? (
            <Button size="sm" variant="ghost" onClick={stop} data-update-stop>
              <Icon name="close" size={14} />
              {t('update.cancel')}
            </Button>
          ) : null}
          {verified ? (
            <Button size="sm" variant="brand" onClick={() => { setWhen(packaged ? 'quit' : 'now'); setConfirming(true); }} data-update-install>
              <Icon name={packaged ? 'clock' : 'rocket'} size={14} />
              {packaged ? t('update.installOnQuit') : t('update.install')}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setEditing((v) => !v)} data-update-source>
            <Icon name="sliders" size={14} />
            {t('update.settings')}
          </Button>
        </div>

        {confirming ? (
          <div className="grid gap-2.5 rounded-xl bg-card p-3 ring-1 ring-primary/30" data-update-confirm>
            <div className="flex items-center gap-2 text-[13px] font-medium">{t('update.installTitle')}</div>
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">
              {mode === 'quit' ? t('update.installDescQuit') : t('update.installDesc')}
            </p>
            {/* When the installer runs. `packaged` decides the default, the user decides the rest. */}
            <div className="flex items-center gap-2 text-[12px]">
              <span className="text-muted-foreground">{t('update.whenLabel')}</span>
              <div className="ml-auto inline-flex rounded-lg bg-muted/40 p-1 ring-1 ring-border/60">
                {['now', 'quit'].map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setWhen(option)}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-[12px] transition-colors',
                      mode === option ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                    data-update-when={option}
                    aria-pressed={mode === option}
                  >
                    {t(`update.when.${option}`)}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center gap-2.5 text-[12.5px]">
              <Switch
                checked={Boolean(settings.updateArmed)}
                data-update-ack
                onCheckedChange={(value) => setSettings({ updateArmed: Boolean(value) })}
              />
              {t('update.installHint')}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="brand"
                disabled={settings.updateArmed !== true}
                onClick={install}
                data-update-run
              >
                {mode === 'quit' ? t('update.queueConfirm') : t('update.installConfirm')}
              </Button>
              {mode === 'quit' ? (
                <Button
                  size="sm"
                  variant="surface"
                  disabled={settings.updateArmed !== true}
                  onClick={quitNow}
                  data-update-quit
                >
                  <Icon name="power" size={13} />
                  {t('update.quitNow')}
                </Button>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>{t('common.cancel')}</Button>
            </div>
          </div>
        ) : null}

        {editing ? (
          <div className="grid gap-3 rounded-xl bg-muted/20 p-3 ring-1 ring-border/50">
            <Field label={t('update.urlLabel')} hint={t('update.urlHint')}>
              <Input
                value={sources.url}
                onChange={(event) => setSources((prev) => ({ ...prev, url: event.target.value }))}
                onBlur={(event) => event.target.value.trim() !== sources.url && saveSource({ updateUrl: event.target.value.trim() })}
                placeholder="https://…/latest.yml"
                data-update-url
              />
            </Field>
            <Field label={t('update.repoLabel')} hint={t('update.repoHint')}>
              <Input
                value={sources.repo}
                onChange={(event) => setSources((prev) => ({ ...prev, repo: event.target.value }))}
                onBlur={(event) => event.target.value.trim() !== sources.repo && saveSource({ updateRepo: event.target.value.trim() })}
                placeholder="owner/ad"
                data-update-repo
              />
            </Field>
            <Field label={t('update.dirLabel')} hint={t('update.dirHint')}>
              <div className="flex items-center gap-2">
                <Input
                  value={sources.dir}
                  onChange={(event) => setSources((prev) => ({ ...prev, dir: event.target.value }))}
                  onBlur={(event) => event.target.value.trim() !== sources.dir && saveSource({ updateDir: event.target.value.trim() })}
                  placeholder="D:\arsiv\novus"
                  data-update-dir
                />
                <Button size="sm" variant="surface" onClick={pickFolder} data-update-pick>
                  <Icon name="folder" size={14} />
                </Button>
              </div>
            </Field>
            <div className="flex items-center gap-2 text-[12px]">
              <span className="text-muted-foreground">{t('update.channelLabel')}</span>
              <div className="ml-auto inline-flex rounded-lg bg-muted/40 p-1 ring-1 ring-border/60">
                {['stable', 'early'].map((channel) => (
                  <button
                    key={channel}
                    type="button"
                    onClick={() => settings.updateChannel !== channel && saveSource({ updateChannel: channel })}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-[12px] transition-colors',
                      (settings.updateChannel ?? 'stable') === channel ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                    data-update-channel={channel}
                  >
                    {t(`update.channel.${channel}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** Long paths and URLs would push the meta row onto a second line. */
function shortSource(value) {
  const text = String(value ?? '');
  if (text.length <= 34) return text;
  return `…${text.slice(-32)}`;
}
