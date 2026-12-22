import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { useNovus } from '../../lib/store';
import { fmtBytes, fmtAgo, fmtWhen, localeTag } from '../../lib/format';
import { Icon } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Select } from '../ui/select';
import { Skeleton } from '../ui/misc';
import { Switch } from '../ui/controls';

/* Index 0 = Monday, the same order src/main/schedule.js writes into the task XML. */
const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
/** Reports and backups are listed by file name; the full path goes in the tooltip. */
const base = (file) => String(file ?? '').split(/[\\/]/).pop() || '';
const HOURS = Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: `${String(hour).padStart(2, '0')}:00` }));

/**
 * Zamanlanmış temizlik (0.6.0): a weekly Task Scheduler entry (`NovusHaftalikTemizlik`)
 * runs `--scheduled-clean` (src/main/schedule.js): low-risk user junk only, plus a
 * fresh .reg snapshot of the startup keys. "Şimdi çalıştır" runs the same routine.
 *
 * 0.8.0 bolts the weekly system report onto the same run: every execution also writes a
 * Markdown summary into `reports/` and keeps the newest handful. It is a bonus — a failed
 * report never marks the cleaning run as failed.
 *
 * 1.2.0 adds the disk pulse: the same run also records how full the fixed drives are, shown
 * as a settings row and as a chip on each log row.
 */
export default function ScheduledClean() {
  const t = useT();
  const { setSettings } = useNovus();
  const [status, setStatus] = useState(null);
  const [form, setForm] = useState({ day: '0', hour: '3' });
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    const next = await api.schedule.status().catch(() => null);
    if (next) setStatus(next);
    return next;
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Reflect the installed task's day/hour in the pickers when it changes.
  useEffect(() => {
    if (!status?.installed) return;
    setForm({ day: String(status.day ?? 0), hour: String(status.hour ?? 3) });
  }, [status?.installed, status?.day, status?.hour]);

  const days = useMemo(() => DAY_KEYS.map((key) => t(`sched.day.${key}`)), [t]);
  const dayName = (index) => days[Number(index)] ?? days[0];
  const installed = Boolean(status?.installed);

  const install = async () => {
    if (busy) return;
    setBusy('install');
    const res = await api.schedule.install({ day: Number(form.day), hour: Number(form.hour), minute: 0 }).catch((err) => ({ error: String(err?.message ?? err) }));
    setBusy('');
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    toast.success(t('sched.installedToast'), {
      description: t('sched.installedDesc', { day: dayName(form.day), time: `${String(Number(form.hour)).padStart(2, '0')}:00` }),
    });
    await load();
  };

  const remove = async () => {
    if (busy) return;
    setBusy('remove');
    const res = await api.schedule.remove().catch((err) => ({ error: String(err?.message ?? err) }));
    setBusy('');
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    toast.warning(t('sched.removedToast'));
    await load();
  };

  const runNow = async () => {
    if (busy) return;
    setBusy('run');
    const res = await api.schedule.runNow(true).catch((err) => ({ error: String(err?.message ?? err) }));
    setBusy('');
    if (res?.error && !res?.ok) {
      toast.error(res.error);
    } else if (res?.ok) {
      toast.success(t('sched.doneToast', { size: fmtBytes(res.freed) }), {
        description: t('sched.doneDesc', { deleted: res.deleted, skipped: res.skipped, reg: res.backupCount })
          + (res.reportFile ? ` · ${t('sched.reportTag')} ${base(res.reportFile)}` : '')
          + (res.scan?.ok ? ` · ${t('sched.scan.tag', { count: res.scan.total })}` : '')
          + (res.disk?.ok && res.disk.drives?.[0] ? ` · ${t('sched.disk.tag', { letter: res.disk.drives[0].letter, percent: res.disk.drives[0].percent })}` : ''),
      });
    } else {
      toast.warning(res?.error || t('sched.failed'));
    }
    await load();
  };

  const log = status?.log ?? [];
  const weekly = status?.weeklyReport !== false;
  const diskSnap = status?.diskSnapshot !== false;
  const latestDisk = log[0]?.disk?.ok && log[0].disk.drives?.length ? log[0].disk.drives[0] : null;

  return (
    <Card data-sched-card data-weekly-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="calendar-clock" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('sched.title')}</CardTitle>
          <CardDescription>{t('sched.desc')}</CardDescription>
        </div>
        <CardAction>
          <Badge variant={installed ? 'success' : 'muted'} data-sched-status={installed ? 'installed' : 'none'}>
            {installed ? t('sched.installed', { day: dayName(status?.day), time: `${String(status.hour).padStart(2, '0')}:${String(status.minute ?? 0).padStart(2, '0')}` }) : t('sched.notInstalled')}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-2.5">
        {!status ? (
          <Skeleton className="h-24" />
        ) : (
          <>
            {installed ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-success/10 px-3 py-2 text-[11.5px] ring-1 ring-success/25" data-sched-detail>
                <span className="inline-flex items-center gap-1.5 text-success">
                  <Icon name="circle-check" size={13} />
                  {t('sched.taskOn')}
                </span>
                <span className="text-muted-foreground">{t('sched.nextRun')} <span className="text-foreground">{fmtWhen(status.nextRun)}</span></span>
                <span className="text-muted-foreground/70">·</span>
                <span className="font-mono text-[10.5px] text-muted-foreground/80">{status.taskName}</span>
              </div>
            ) : null}

            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <label className="grid min-w-0 gap-1 text-[11px] text-muted-foreground">
                {t('sched.day')}
                <Select
                  ariaLabel={t('sched.dayAria')}
                  value={form.day}
                  options={days.map((label, index) => ({ value: String(index), label }))}
                  onChange={(value) => setForm((prev) => ({ ...prev, day: value }))}
                  className="h-9 w-full text-[12.5px]"
                />
              </label>
              <label className="grid min-w-0 gap-1 text-[11px] text-muted-foreground">
                {t('sched.hour')}
                <Select
                  ariaLabel={t('sched.hourAria')}
                  value={form.hour}
                  options={HOURS}
                  onChange={(value) => setForm((prev) => ({ ...prev, hour: value }))}
                  className="h-9 w-full text-[12.5px]"
                />
              </label>
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="brand" onClick={install} disabled={Boolean(busy)} data-sched-install>
                  <Icon name={busy === 'install' ? 'loader' : installed ? 'refresh' : 'plus'} size={14} className={busy === 'install' ? 'animate-spin' : ''} />
                  {installed ? t('sched.updateTask') : t('sched.installTask')}
                </Button>
                <Button size="sm" variant="surface" onClick={runNow} disabled={Boolean(busy)} data-sched-run>
                  <Icon name={busy === 'run' ? 'loader' : 'play'} size={14} className={busy === 'run' ? 'animate-spin' : ''} />
                  {t('sched.runNow')}
                </Button>
                {installed ? (
                  <Button size="sm" variant="ghost" onClick={remove} disabled={Boolean(busy)} data-sched-remove title={t('sched.removeTip')}>
                    <Icon name="trash" size={14} />
                    {t('common.remove')}
                  </Button>
                ) : null}
              </div>
            </div>

            <p className="rounded-lg bg-muted/25 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground ring-1 ring-border/45">
              {t('sched.noteA')} <span className="text-foreground">{t('sched.noteBold')}</span> {t('sched.noteB')}
              <span className="font-mono text-[10.5px]"> backups/scheduled </span>
              {t('sched.noteC')} <span className="font-mono text-[10.5px]">.reg</span> {t('sched.noteD', { count: 6 })}
            </p>

            {/* 0.8.0: the report half of the weekly run. */}
            <div className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2.5 ring-1 ring-border/50">
              <div className="min-w-0 leading-tight">
                <div className="flex items-center gap-1.5 text-[13px]">
                  <Icon name="file-text" size={13} className="text-muted-foreground" />
                  {t('sched.weekly')}
                </div>
                <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground" title={status?.reportDir ?? ''}>
                  {t('sched.weeklyA')} <span className="font-mono text-[10.5px]">reports/</span> {t('sched.weeklyB')}
                </div>
              </div>
              <Switch
                checked={weekly}
                data-weekly-toggle
                className="ml-auto"
                onCheckedChange={async (value) => {
                  await setSettings({ weeklyReport: Boolean(value) });
                  toast.success(value ? t('sched.reportOn') : t('sched.reportOff'));
                  await load();
                }}
              />
            </div>

            {/* 1.2.0: the disk pulse half of the weekly run. */}
            <div className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2.5 ring-1 ring-border/50" data-sched-disk-row>
              <div className="min-w-0 leading-tight">
                <div className="flex items-center gap-1.5 text-[13px]">
                  <Icon name="disk" size={13} className="text-muted-foreground" />
                  {t('sched.diskSnap')}
                </div>
                <div
                  className="mt-0.5 truncate text-[11.5px] text-muted-foreground"
                  title={latestDisk ? t('sched.diskSnapLatest', { letter: latestDisk.letter, percent: latestDisk.percent, free: fmtBytes(latestDisk.free) }) : ''}
                >
                  {latestDisk
                    ? t('sched.diskSnapLatest', { letter: latestDisk.letter, percent: latestDisk.percent, free: fmtBytes(latestDisk.free) })
                    : t('sched.diskSnapNone')}
                </div>
              </div>
              <Switch
                checked={diskSnap}
                data-disk-snapshot-toggle
                className="ml-auto"
                onCheckedChange={async (value) => {
                  await setSettings({ diskSnapshot: Boolean(value) });
                  toast.success(value ? t('sched.diskSnapOn') : t('sched.diskSnapOff'));
                  await load();
                }}
              />
            </div>

            <div className="grid gap-1" data-sched-log>
              <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{t('sched.runs')}</div>
              {!log.length ? (
                <p className="text-[12px] text-muted-foreground/80">{t('sched.noRun')}</p>
              ) : (
                log.slice(0, 4).map((entry, index) => (
                  <div key={`${entry.at}-${index}`} data-sched-log-row data-sched-at={entry.at} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md bg-muted/25 px-2.5 py-1.5 text-[11.5px] ring-1 ring-border/40">
                    <Badge variant={entry.source === 'scheduled' ? 'info' : 'muted'} className="shrink-0">{entry.source === 'scheduled' ? t('sched.sourceTimer') : entry.source === 'manual' ? t('sched.sourceManual') : entry.source}</Badge>
                    <span className={entry.ok ? 'text-foreground' : 'text-warning'}>{fmtBytes(entry.freed)}</span>
                    <span className="text-muted-foreground">{t('sched.files', { count: entry.deleted })}</span>
                    <span className="text-muted-foreground">· {entry.backupCount} .reg</span>
                    {entry.reportFile ? (
                      <span className="inline-flex min-w-0 items-center gap-1 text-muted-foreground" data-sched-report title={entry.reportFile}>
                        ·
                        <Icon name="file-text" size={11} />
                        <span className="max-w-[150px] truncate">{base(entry.reportFile)}</span>
                      </span>
                    ) : null}
                    {entry.reportError ? <span className="truncate text-warning" title={entry.reportError} data-sched-report-error>· {t('sched.reportTag')}: {entry.reportError}</span> : null}
                    {entry.scan?.ok ? (
                      <span
                        className="inline-flex items-center gap-1 text-muted-foreground"
                        data-sched-scan={entry.scan.verdict}
                        data-sched-scan-total={entry.scan.total}
                        title={t(`sec.verdict.${entry.scan.verdict}`)}
                      >
                        · <Icon name="shield" size={11} />
                        <span>{t('sched.scan.tag', { count: entry.scan.total })}</span>
                      </span>
                    ) : null}
                    {entry.scan && !entry.scan.ok && entry.scan.error ? <span className="truncate text-warning" title={entry.scan.error} data-sched-scan-error>· {t('sched.scan.tagError')}</span> : null}
                    {entry.disk?.ok && entry.disk.drives?.length ? (
                      <span
                        className="inline-flex items-center gap-1 text-muted-foreground"
                        data-sched-disk={entry.disk.drives[0].letter}
                        data-sched-disk-pct={entry.disk.drives[0].percent}
                        title={entry.disk.drives.map((drive) => `${drive.letter} %${drive.percent} · ${fmtBytes(drive.free)}`).join(' · ')}
                      >
                        · <Icon name="disk" size={11} />
                        <span>{t('sched.disk.tag', { letter: entry.disk.drives[0].letter, percent: entry.disk.drives[0].percent })}</span>
                      </span>
                    ) : null}
                    {entry.error ? <span className="truncate text-warning" title={entry.error}>· {entry.error}</span> : null}
                    <span className="ml-auto shrink-0 text-muted-foreground/70" title={new Date(entry.at).toLocaleString(localeTag())}>{fmtAgo(entry.at)}</span>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
