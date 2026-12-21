import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useT, tNow } from '../../lib/i18n';
import { fmtAgo } from '../../lib/format';
import { Icon } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Field, Input } from '../ui/input';
import { Switch, Tooltip } from '../ui/controls';
import { Select } from '../ui/select';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Dialog, DialogBody, DialogContent } from '../ui/dialog';
import { EmptyState, Skeleton } from '../ui/misc';

const LEVELS = ['normal', 'abovenormal', 'high'];
/** Values arrive from the store, so an unknown one is shown as it was written. */
const levelLabel = (value) => (LEVELS.includes(value) ? tNow(`prof.level.${value}`) : String(value ?? ''));
const EMPTY_FORM = { name: '', process: '', level: 'high', boostDvr: true, enabled: true };

/** Best-effort executable name from a scanned Start Menu entry. */
function guessProcess(app) {
  if (!app) return '';
  if (app.kind === 'shortcut' && /\.exe$/i.test(app.path ?? '')) {
    return String(app.path).split(/[\\/]/).pop().replace(/\.exe$/i, '').toLowerCase();
  }
  if (app.kind === 'steam') return '';
  return String(app.name ?? '').toLowerCase().replace(/[^a-z0-9 ._-]/g, '').trim().slice(0, 40);
}

function logText(entry) {
  const dvr = entry.dvr === 'off' ? ` · ${tNow('prof.dvrOffTag')}` : '';
  switch (entry.type) {
    case 'activate':
      return tNow('prof.logActivate', { name: entry.name, pid: entry.pid, level: entry.levelLabel ?? levelLabel(entry.level) }) + dvr;
    case 'manual':
      return tNow('prof.logManual', { name: entry.name, pid: entry.pid, level: entry.levelLabel ?? levelLabel(entry.level) }) + dvr;
    case 'exit':
      return tNow('prof.logExit', { name: entry.name, pid: entry.pid });
    case 'restore':
      return entry.message || tNow('prof.logRestore');
    case 'error':
      return `${entry.name}: ${entry.message}`;
    case 'removed':
      return tNow('prof.logRemoved', { name: entry.name });
    default:
      return entry.name || entry.type || '';
  }
}

/**
 * Oyun profilleri (0.6.0): when a profiled executable starts, the main-process
 * watcher (src/main/profiles.js) raises its priority and optionally turns Game DVR
 * off until it exits. "Şimdi uygula" does the same for processes already running.
 */
export default function GameProfiles() {
  const t = useT();
  const [data, setData] = useState(null);
  const [apps, setApps] = useState([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState('');
  /* 0.7.0: one-click profile from a game that is already running. */
  const [detecting, setDetecting] = useState(false);
  const [candidates, setCandidates] = useState(null);

  const load = useCallback(async () => {
    const next = await api.profiles.list().catch(() => null);
    if (next) setData(next);
  }, []);

  useEffect(() => {
    load();
    api.apps.scan().then((res) => setApps(res?.apps ?? [])).catch(() => {});
  }, [load]);

  // Light poll: the watcher runs in main; this only mirrors its active set into the UI.
  useEffect(() => {
    const timer = setInterval(() => {
      api.profiles.status().then((state) => {
        if (!state || state.error) return;
        setData((prev) => (prev ? { ...prev, ...state } : prev));
      }).catch(() => {});
    }, 4000);
    return () => clearInterval(timer);
  }, []);

  const profiles = data?.profiles ?? [];
  const activeIds = useMemo(() => new Set((data?.active ?? []).map((item) => item.profileId)), [data]);
  const appOptions = useMemo(
    () => [{ value: '', label: t('prof.pickFromList') }, ...apps.slice(0, 120).map((app) => ({ value: app.id, label: `${app.name}${app.group ? ` · ${app.group}` : ''}` }))],
    [apps, t],
  );
  const levelText = (value) => (LEVELS.includes(value) ? t(`prof.level.${value}`) : String(value ?? ''));
  const levelOptions = useMemo(() => LEVELS.map((value) => ({ value, label: t(`prof.level.${value}`) })), [t]);

  const openNew = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setOpen(true);
  };

  const openEdit = (profile) => {
    setEditing(profile);
    setForm({ name: profile.name, process: profile.process, level: profile.level, boostDvr: Boolean(profile.boostDvr), enabled: Boolean(profile.enabled) });
    setOpen(true);
  };

  const pickApp = (appId) => {
    const app = apps.find((item) => item.id === appId);
    if (!app) return;
    const guess = guessProcess(app);
    setForm((prev) => ({
      ...prev,
      name: prev.name.trim() ? prev.name : app.name,
      process: guess || prev.process,
    }));
  };

  const save = async () => {
    if (busy) return;
    if (!form.name.trim()) return toast.error(t('prof.needName'));
    if (!form.process.trim()) return toast.error(t('prof.needProcess'));
    setBusy('save');
    const res = await api.profiles.save({ ...form, id: editing?.id }).catch((err) => ({ error: String(err?.message ?? err) }));
    setBusy('');
    if (res?.error) return toast.error(res.error);
    toast.success(editing ? t('prof.updated') : t('prof.added'), {
      description: `${res.profile.name} · ${levelText(res.profile.level)}${res.profile.boostDvr ? ` · ${t('prof.dvrWillClose')}` : ''}`,
    });
    setOpen(false);
    await load();
  };

  const remove = async (profile) => {
    if (busy) return;
    setBusy(`remove:${profile.id}`);
    const res = await api.profiles.remove(profile.id).catch((err) => ({ error: String(err?.message ?? err) }));
    setBusy('');
    if (res?.error) return toast.error(res.error);
    toast.warning(t('prof.removed', { name: profile.name }));
    await load();
  };

  const applyNow = async (profile) => {
    if (busy) return;
    setBusy(`apply:${profile.id}`);
    const res = await api.profiles.apply(profile.id, true).catch((err) => ({ error: String(err?.message ?? err) }));
    setBusy('');
    if (res?.error) return toast.error(res.error);
    toast.success(t('prof.boosted', { name: profile.name }), {
      description: t('prof.boostedDesc', { count: res.applied, level: levelText(profile.level) }) + (res.dvr === 'off' ? ` · ${t('prof.dvrClosed')}` : ''),
    });
    await load();
  };

  const detect = async () => {
    if (detecting) return;
    setDetecting(true);
    const res = await api.profiles.detect().catch((err) => ({ error: String(err?.message ?? err) }));
    setDetecting(false);
    if (res?.error) return toast.error(res.error);
    const list = res?.candidates ?? [];
    setCandidates(list);
    if (!list.length) toast.info(t('prof.noGame'), { description: t('prof.noGameHint') });
  };

  const fromCandidate = (candidate) => {
    setEditing(null);
    setForm({ name: candidate.suggestedName || candidate.title, process: candidate.process, level: 'high', boostDvr: true, enabled: true });
    setOpen(true);
  };

  const log = data?.log ?? [];

  return (
    <Card data-profiles-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="shield" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('prof.title')}</CardTitle>
          <CardDescription>{t('prof.desc')}</CardDescription>
        </div>
        <CardAction>
          <div className="flex items-center gap-1.5">
            <Tooltip content={t('prof.detectTip')}>
              <Button size="sm" variant="surface" onClick={detect} disabled={detecting} data-profile-detect>
                <Icon name={detecting ? 'loader' : 'search'} size={14} className={detecting ? 'animate-spin' : ''} />
                {t('prof.detect')}
              </Button>
            </Tooltip>
            <Button size="sm" variant="brand" onClick={openNew} data-profile-add>
              <Icon name="plus" size={14} />
              {t('prof.add')}
            </Button>
          </div>
        </CardAction>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-2">
        {candidates?.length ? (
          <div className="grid gap-1.5 rounded-lg bg-primary/5 p-2.5 ring-1 ring-primary/25" data-detect-panel>
            <div className="flex items-center gap-2 text-[12px] font-medium">
              <Icon name="target" size={13} className="text-primary" />
              {t('prof.candidates')}
              <button type="button" onClick={() => setCandidates(null)} className="ml-auto text-muted-foreground hover:text-foreground" aria-label={t('common.close')}>
                <Icon name="close" size={13} />
              </button>
            </div>
            {candidates.map((candidate) => (
              <div key={candidate.process} className="flex min-w-0 items-center gap-2 rounded-md bg-card/70 px-2.5 py-1.5 ring-1 ring-border/50">
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-[12.5px]">{candidate.suggestedName || candidate.title}</span>
                  <span className="block truncate font-mono text-[10.5px] text-muted-foreground">{candidate.process} · {t('prof.confidence', { value: candidate.confidence })}</span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => fromCandidate(candidate)} data-detect-use={candidate.process}>
                  <Icon name="plus" size={13} />
                  {t('prof.makeProfile')}
                </Button>
              </div>
            ))}
          </div>
        ) : null}
        {!data ? (
          <Skeleton className="h-24" />
        ) : !profiles.length ? (
          <EmptyState
            icon="shield"
            title={t('prof.empty')}
            description={t('prof.emptyDesc')}
          />
        ) : (
          profiles.map((profile) => {
            const active = activeIds.has(profile.id);
            return (
              <div
                key={profile.id}
                data-profile-row={profile.id}
                data-profile-active={active ? '1' : '0'}
                className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/45 sm:flex-nowrap"
              >
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-background/60 ring-1 ring-border/50">
                  <Icon name={profile.boostDvr ? 'zap' : 'target'} size={14} className={active ? 'text-primary' : 'text-muted-foreground'} />
                </span>
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[13px] font-medium" data-profile-name>{profile.name}</span>
                    <span className="shrink-0 rounded bg-background/70 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground ring-1 ring-border/50" data-profile-process>{profile.process}</span>
                    {active ? (
                      <Badge variant="success" data-profile-active-badge>
                        <span className="size-1.5 animate-pulse rounded-full bg-success" />
                        {t('prof.active')}
                      </Badge>
                    ) : null}
                    {!profile.enabled ? <Badge variant="muted">{t('prof.off')}</Badge> : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span>{t('prof.priority')} <span className="text-foreground/90">{levelText(profile.level)}</span></span>
                    <span className="opacity-50">·</span>
                    <span>{profile.boostDvr ? t('prof.dvrTemporary') : t('prof.dvrUntouched')}</span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Tooltip content={t('prof.applyTip')}>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => applyNow(profile)}
                      disabled={Boolean(busy) || !profile.enabled}
                      title={t('prof.apply')}
                      aria-label={t('prof.applyAria', { name: profile.name })}
                      data-profile-apply={profile.id}
                    >
                      <Icon name={busy === `apply:${profile.id}` ? 'loader' : 'play'} size={13} className={busy === `apply:${profile.id}` ? 'animate-spin' : ''} />
                    </Button>
                  </Tooltip>
                  <Tooltip content={t('prof.edit')}>
                    <Button size="icon-sm" variant="ghost" onClick={() => openEdit(profile)} title={t('prof.edit')} aria-label={t('prof.editAria', { name: profile.name })} data-profile-edit={profile.id}>
                      <Icon name="pencil" size={13} />
                    </Button>
                  </Tooltip>
                  <Tooltip content={t('common.remove')}>
                    <Button size="icon-sm" variant="ghost" onClick={() => remove(profile)} disabled={busy === `remove:${profile.id}`} title={t('common.remove')} aria-label={t('prof.removeAria', { name: profile.name })} data-profile-remove={profile.id}>
                      <Icon name="trash" size={13} />
                    </Button>
                  </Tooltip>
                  <Switch
                    className="ml-1"
                    data-profile-enabled={profile.id}
                    checked={Boolean(profile.enabled)}
                    onCheckedChange={async (next) => {
                      const res = await api.profiles.save({ ...profile, enabled: next }).catch((err) => ({ error: String(err?.message ?? err) }));
                      if (res?.error) toast.error(res.error);
                      else toast.info(next ? t('prof.enabledToast', { name: profile.name }) : t('prof.disabledToast', { name: profile.name }));
                      await load();
                    }}
                    aria-label={t('prof.switchAria', { name: profile.name, state: profile.enabled ? t('prof.turnOff') : t('prof.turnOn') })}
                  />
                </div>
              </div>
            );
          })
        )}

        <p className="text-[11px] leading-4 text-muted-foreground/80">
          {t('prof.footnote')}
        </p>

        {log.length ? (
          <div className="grid gap-1" data-profile-log>
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t('prof.recentEvents')}</div>
            {log.slice(0, 3).map((entry, index) => (
              <div key={`${entry.at}-${index}`} data-profile-log-row={entry.type} className="flex min-w-0 items-baseline gap-2 rounded-md bg-muted/25 px-2.5 py-1.5 text-[11.5px] ring-1 ring-border/40">
                <span className={entry.type === 'error' ? 'min-w-0 flex-1 truncate text-warning' : 'min-w-0 flex-1 truncate text-muted-foreground'} title={logText(entry)}>
                  {logText(entry)}
                </span>
                <span className="shrink-0 text-[10.5px] text-muted-foreground/70">{fmtAgo(entry.at)}</span>
              </div>
            ))}
          </div>
        ) : null}
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={editing ? t('prof.editTitle') : t('prof.newTitle')}
          description={t('prof.dialogDesc')}
          footer={(
            <>
              <Button variant="ghost" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
              <Button variant="brand" onClick={save} disabled={busy === 'save'} data-prof-save>
                <Icon name={busy === 'save' ? 'loader' : 'check'} size={14} className={busy === 'save' ? 'animate-spin' : ''} />
                {editing ? t('common.save') : t('prof.addBtn')}
              </Button>
            </>
          )}
        >
          <DialogBody className="grid gap-3" data-profile-dialog>
            <Field label={t('prof.pickApp')} hint={t('prof.pickAppHint')}>
              <Select
                ariaLabel={t('prof.pickAppAria')}
                value=""
                options={appOptions}
                onChange={pickApp}
                className="w-full"
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('prof.name')}>
                <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Counter-Strike 2" data-prof-name />
              </Field>
              <Field label={t('prof.process')}>
                <Input value={form.process} onChange={(event) => setForm({ ...form, process: event.target.value })} placeholder="cs2" className="font-mono text-[12.5px]" data-prof-process />
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('prof.levelField')}>
                <Select
                  ariaLabel={t('prof.levelField')}
                  value={form.level}
                  options={levelOptions}
                  onChange={(value) => setForm({ ...form, level: value })}
                  className="w-full"
                />
              </Field>
              <div className="grid content-end gap-2">
                <div className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/50">
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="text-[12.5px]">{t('prof.dvrSwitch')}</div>
                    <div className="text-[11px] text-muted-foreground">{t('prof.dvrSwitchHint')}</div>
                  </div>
                  <Switch checked={form.boostDvr} onCheckedChange={(next) => setForm({ ...form, boostDvr: next })} aria-label={t('prof.dvrAria')} />
                </div>
                <div className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/50">
                  <div className="min-w-0 flex-1 text-[12.5px]">{t('prof.enabledField')}</div>
                  <Switch checked={form.enabled} onCheckedChange={(next) => setForm({ ...form, enabled: next })} aria-label={t('prof.enabledField')} />
                </div>
              </div>
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
