import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useT, tNow } from '../../lib/i18n';
import { fmtAgo, fmtBytes, fmtDecimal } from '../../lib/format';
import { cn } from '../../lib/cn';
import { Icon } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Checkbox, Progress } from '../ui/controls';
import { Dialog, DialogContent } from '../ui/dialog';
import { Skeleton } from '../ui/misc';

/* Only the badge tone lives here; the words are dictionary entries (1.0.0). */
const RISK = {
  low: { variant: 'muted', key: 'clean.riskLow' },
  medium: { variant: 'warning', key: 'clean.riskMedium' },
  high: { variant: 'destructive', key: 'clean.riskHigh' },
};

/** `special`/`blocked` wording comes from src/main/cleaner.js and is shown as-is. */
const rowPath = (target) => {
  if (target.special === 'recycle') return tNow('clean.recycle');
  return target.paths?.[0] ?? tNow('clean.noFolder');
};

/** cleaner.js sends a reason code next to its own wording, so the badge follows the language. */
const blockedText = (target) => {
  if (target.blockedCode === 'admin') return tNow('clean.blockedAdmin');
  if (target.blockedCode === 'running') return tNow('clean.blockedRunning');
  return target.blocked;
};

/**
 * Junk cleaner (0.3.0). The renderer only ever sends target *ids*; the guard that
 * refuses anything outside the registry lives in src/main/cleaner.js. Nothing is
 * deleted until the dialog is confirmed *and* the "understand" box is ticked.
 */
export default function JunkCleaner() {
  const t = useT();
  const [scan, setScan] = useState(null);
  const [log, setLog] = useState([]);
  const [selected, setSelected] = useState([]);
  const [dialog, setDialog] = useState(false);
  const [flow, setFlow] = useState('selected'); // selected | admin (UAC step)
  const [ack, setAck] = useState(false);
  const [mode, setMode] = useState('permanent');
  const [phase, setPhase] = useState('idle'); // idle | running | done
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [scanning, setScanning] = useState(false);

  const load = useCallback(async ({ keepResult = false } = {}) => {
    setScanning(true);
    const [junk, history] = await Promise.all([
      api.boost.junk().catch(() => null),
      api.cleaner.history().catch(() => []),
    ]);
    if (junk) {
      setScan(junk);
      // A fresh scan re-applies the pre-selected safe set, unless the user is looking
      // at a result — then their selection is left alone so the numbers still match.
      if (!keepResult) setSelected(junk.selectable ?? []);
    }
    setLog(Array.isArray(history) ? history : []);
    setScanning(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const targets = scan?.targets ?? [];
  const chosen = useMemo(() => targets.filter((t) => selected.includes(t.id)), [targets, selected]);
  const chosenBytes = useMemo(() => chosen.reduce((sum, t) => sum + (t.bytes || 0), 0), [chosen]);
  // Targets only a UAC step can reach: listed apart instead of as dead rows.
  const adminTargets = useMemo(
    () => targets.filter((item) => item.needsAdmin && !item.missing && item.blockedCode === 'admin'),
    [targets],
  );
  const adminBytes = useMemo(() => adminTargets.reduce((sum, t) => sum + (t.bytes || 0), 0), [adminTargets]);
  const adminFlow = flow === 'admin';
  const dialogTargets = adminFlow ? adminTargets : chosen;
  const risky = !adminFlow && chosen.some((t) => t.risk === 'high');

  const toggle = (id) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const openDialog = (nextFlow) => {
    setFlow(nextFlow);
    setAck(false);
    setDialog(true);
  };

  const run = useCallback(async () => {
    const ids = adminFlow ? adminTargets.map((t) => t.id) : selected;
    if (!ids.length) return;
    setPhase('running');
    setProgress({ step: 0, total: ids.length, label: adminFlow ? t('clean.askingUac') : t('clean.preparing') });
    // Subscribe before the invoke so the first per-target event is never missed.
    const off = api.cleaner.onProgress((step) => setProgress(step));
    const request = adminFlow
      ? api.cleaner.elevate({ ids, confirm: true })
      : api.cleaner.clean({ ids, mode, confirm: true });
    const res = await request.catch((err) => ({ error: String(err?.message ?? err) }));
    off();

    if (res?.error) {
      setPhase('idle');
      setProgress(null);
      toast.error(res.error);
      return;
    }
    setResult(res);
    setPhase('done');
    setDialog(false);
    setAck(false);
    toast.success(t('clean.freedToast', { size: fmtBytes(res.freed), count: res.deleted }));
    load({ keepResult: true });
  }, [adminFlow, adminTargets, load, mode, selected, t]);

  const busy = phase === 'running';
  const percent = progress?.total ? Math.round(((progress.step ?? 0) / progress.total) * 100) : 0;

  return (
    <Card data-junk-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="eraser" size={15} />
        </span>
        <div>
          <CardTitle>{t('clean.title')}</CardTitle>
          <CardDescription>{t('clean.desc')}</CardDescription>
        </div>
        <CardAction>
          <Badge variant="muted">{fmtBytes(scan?.totalBytes)}</Badge>
          <Button size="icon-sm" variant="ghost" onClick={() => { setPhase('idle'); setResult(null); load(); }} disabled={scanning || busy} aria-label={t('clean.rescan')} title={t('clean.rescan')}>
            <Icon name={scanning ? 'loader' : 'reload'} size={14} className={scanning ? 'animate-spin' : ''} />
          </Button>
        </CardAction>
      </CardHeader>

      <CardContent className="grid gap-3">
        {!scan ? (
          <div className="grid gap-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-11" />)}</div>
        ) : (
          <div className="grid gap-1.5" data-junk-rows>
            {targets.map((target) => {
              const picked = selected.includes(target.id);
              const disabled = Boolean(target.blocked) || target.missing;
              const risk = RISK[target.risk] ?? RISK.low;
              return (
                <div
                  key={target.id}
                  data-junk-row={target.id}
                  data-blocked={disabled ? '1' : '0'}
                  onClick={(event) => {
                    if (disabled || event.target?.closest?.('[data-slot="checkbox"]')) return;
                    toggle(target.id);
                  }}
                  className={cn(
                    'flex items-center gap-2.5 rounded-lg px-3 py-2 ring-1 transition-colors',
                    disabled ? 'bg-muted/20 opacity-70 ring-border/40' : 'cursor-pointer bg-muted/35 ring-border/50 hover:bg-muted/55',
                    picked && !disabled && 'ring-primary/45',
                  )}
                >
                  <Checkbox
                    checked={picked}
                    disabled={disabled}
                    onCheckedChange={() => toggle(target.id)}
                    aria-label={target.label}
                  />
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px]">{target.label}</span>
                      {target.risk !== 'low' ? <Badge variant={risk.variant}>{t(risk.key)}</Badge> : null}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground" title={target.paths?.join(' · ') || rowPath(target)}>
                      {rowPath(target)}
                    </div>
                  </div>
                  {target.missing ? <Badge variant="muted">{t('clean.missing')}</Badge> : null}
                  {target.blocked ? <Badge variant="warning">{blockedText(target)}</Badge> : null}
                  {!target.missing && !target.blocked ? <Badge variant="muted">{t('clean.files', { count: target.files })}</Badge> : null}
                  <Badge variant={target.bytes ? 'success' : 'outline'} className="tabular-nums">
                    {target.unknownBytes ? t('clean.unknown') : fmtBytes(target.bytes)}
                  </Badge>
                </div>
              );
            })}
          </div>
        )}

        {/* No AnimatePresence here on purpose: `mode="wait"` mounts the next panel only
            after the previous one's exit animation ends, and a hidden/throttled window
            stops rAF — the result panel would never appear at all. */}
        {phase === 'running' ? (
          <motion.div
            key="running"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            data-junk-progress
            className="grid gap-2 rounded-xl bg-muted/30 p-3 ring-1 ring-border/60"
          >
            <div className="flex items-center gap-2 text-[12.5px]">
              <Icon name="loader" size={14} className="animate-spin text-primary" />
              <span className="truncate">{progress?.label ?? t('clean.running')}</span>
              <span className="ml-auto tabular-nums text-muted-foreground">
                {progress?.step ?? 0}/{progress?.total ?? 0}
              </span>
            </div>
            <Progress value={percent} />
            <p className="text-[11px] text-muted-foreground">
              {adminFlow ? t('clean.runningAdmin') : t('clean.runningNormal')}
            </p>
          </motion.div>
        ) : phase === 'done' && result ? (
          <motion.div
            key="done"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            data-junk-result
            className="grid gap-2 rounded-xl bg-success/10 p-3 ring-1 ring-success/35"
          >
            <div className="flex items-center gap-2">
              <Icon name="check-check" size={15} className="text-success" />
              <span className="text-[13.5px] font-semibold">{t('clean.freed', { size: fmtBytes(result.freed) })}</span>
              <Badge variant="muted" className="ml-auto">{fmtDurationText(result.durationMs)}</Badge>
            </div>
            <p className="text-[12px] text-muted-foreground">
              {t('clean.resultLine', { deleted: result.deleted, skipped: result.skipped, denied: result.denied })}
              {result.mode === 'recycle' ? ` ${t('clean.toRecycle')}` : ''}
              {result.elevated ? ` ${t('clean.adminStep')}` : ''}
            </p>
            <div className="grid gap-1">
              {result.targets?.filter((row) => row.deleted || row.skipped || row.denied).slice(0, 6).map((row) => (
                <div key={row.id} className="flex items-center gap-2 text-[11.5px]">
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{row.label}</span>
                  {row.note ? <span className="truncate text-muted-foreground/80">{row.note}</span> : null}
                  <span className="tabular-nums">{t('clean.deletedCount', { count: row.deleted })}</span>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="surface" onClick={() => { setPhase('idle'); setResult(null); }}>
                <Icon name="close" size={14} />
                {t('clean.close')}
              </Button>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="toolbar"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="flex flex-wrap items-center gap-2"
          >
            <Button size="sm" variant="ghost" onClick={() => setSelected(scan?.selectable ?? [])} disabled={!targets.length}>
              <Icon name="shield" size={14} />
              {t('clean.onlySafe')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSelected(targets.filter((t) => !t.blocked && !t.missing).map((t) => t.id))}
              disabled={!targets.length}
            >
              <Icon name="list-checks" size={14} />
              {t('clean.selectAll')}
            </Button>
            <span className="text-[11.5px] text-muted-foreground tabular-nums">
              {t('clean.chosen', { count: selected.length, size: fmtBytes(chosenBytes) })}
            </span>
            <Button data-junk-clean className="ml-auto" variant="brand" onClick={() => openDialog('selected')} disabled={!selected.length}>
              <Icon name="trash" size={15} />
              {t('clean.cleanSelected')}
            </Button>
          </motion.div>
        )}

        {/* Admin targets live apart from the selectable rows: one click opens the UAC
            step for all of them together instead of leaving a dead row behind. */}
        {adminTargets.length && phase !== 'running' ? (
          <div data-junk-admin-panel className="flex flex-wrap items-center gap-2.5 rounded-xl bg-warning/10 px-3 py-2.5 ring-1 ring-warning/30">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-warning/15 text-warning ring-1 ring-warning/30">
              <Icon name="shield" size={15} />
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium">
                {t('clean.adminTitle')}
                <Badge variant="warning">{t('clean.adminTargets', { count: adminTargets.length })}</Badge>
                <span className="text-[11.5px] font-normal text-muted-foreground tabular-nums">{fmtBytes(adminBytes)}</span>
              </div>
              <div className="mt-0.5 truncate text-[11px] text-muted-foreground" title={adminTargets.map((item) => item.label).join(' · ')}>
                {adminTargets.map((item) => item.label).join(' · ')} {t('clean.adminHint')}
              </div>
            </div>
            <Button data-junk-admin size="sm" variant="surface" onClick={() => openDialog('admin')}>
              <Icon name="shield" size={14} />
              {t('clean.cleanWithUac')}
            </Button>
          </div>
        ) : null}

        <div data-junk-history className="grid gap-1 border-t border-border/60 pt-3">
          <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <Icon name="history" size={13} />
            {t('clean.recent')}
          </div>
          {log.length ? (
            log.slice(0, 4).map((entry) => (
              <div key={entry.at} data-junk-history-row className="flex items-center gap-2 text-[11.5px]">
                <span className="text-muted-foreground">{fmtAgo(entry.at)}</span>
                <Badge variant={entry.elevated || entry.mode === 'recycle' ? 'info' : 'muted'}>
                  {entry.elevated ? t('clean.kindAdmin') : entry.mode === 'recycle' ? t('clean.kindRecycle') : t('clean.kindPermanent')}
                </Badge>
                <span className="ml-auto tabular-nums">{fmtBytes(entry.freed)}</span>
                <span className="text-muted-foreground tabular-nums">{t('clean.historyCounts', { deleted: entry.deleted, skipped: entry.skipped })}</span>
              </div>
            ))
          ) : (
            <p className="text-[11.5px] text-muted-foreground/80">{t('clean.noHistory')}</p>
          )}
        </div>
      </CardContent>

      <Dialog
        open={dialog}
        // Escape and the backdrop must not abort a run that already started deleting.
        onOpenChange={(next) => { if (!busy) setDialog(next); }}
      >
        <DialogContent
          data-junk-dialog
          data-junk-flow={flow}
          width="max-w-md"
          title={adminFlow ? t('clean.adminDialogTitle') : t('clean.dialogTitle')}
          description={adminFlow ? t('clean.adminDialogDesc') : t('clean.dialogDesc')}
          footer={(
            <>
              <Button data-junk-cancel variant="ghost" onClick={() => setDialog(false)} disabled={busy}>{t('clean.cancel')}</Button>
              <Button
                data-junk-run
                variant="destructive"
                onClick={run}
                disabled={!ack || busy || !dialogTargets.length}
                title={ack ? '' : t('clean.ackFirst')}
              >
                <Icon name={busy ? 'loader' : adminFlow ? 'shield' : 'trash'} size={15} className={busy ? 'animate-spin' : ''} />
                {busy
                  ? adminFlow ? t('clean.waitingUac') : t('clean.running')
                  : adminFlow ? t('clean.deleteAsAdmin') : mode === 'recycle' ? t('clean.moveToRecycle') : t('clean.deletePermanent')}
              </Button>
            </>
          )}
        >
          <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <div className="grid gap-3">
              <div className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-[12.5px] ring-1 ring-destructive/35">
                <Icon name={risky ? 'alert' : 'shield'} size={15} className={risky ? 'mt-0.5 text-destructive' : 'mt-0.5 text-warning'} />
                <div className="grid gap-1">
                  {adminFlow ? (
                    <>
                      <span>{t('clean.adminWarn')}</span>
                      <span className="text-muted-foreground">{t('clean.adminWarnSub')}</span>
                    </>
                  ) : (
                    <>
                      <span>{mode === 'recycle' ? t('clean.warnRecycle') : t('clean.warnPermanent')}</span>
                      {risky ? <span className="text-destructive">{t('clean.warnRisky')}</span> : null}
                      {adminTargets.length ? <span className="text-muted-foreground">{t('clean.warnAdminSeparate', { count: adminTargets.length })}</span> : null}
                    </>
                  )}
                </div>
              </div>

              <div className="grid gap-1">
                {dialogTargets.map((target) => (
                  <div key={target.id} className="flex items-center gap-2 rounded-lg bg-muted/30 px-3 py-1.5 text-[12.5px] ring-1 ring-border/50">
                    <span className="min-w-0 flex-1 truncate">{target.label}</span>
                    <span className="text-muted-foreground tabular-nums">{t('clean.files', { count: target.files })}</span>
                    <span className="tabular-nums">{target.unknownBytes ? '–' : fmtBytes(target.bytes)}</span>
                  </div>
                ))}
              </div>

              {adminFlow ? (
                <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
                  <Icon name="shield" size={13} className="text-warning" />
                  {t('clean.adminUacNote')}
                  <span className="ml-auto tabular-nums">{fmtBytes(adminBytes)}</span>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-[11.5px] text-muted-foreground">{t('clean.mode')}</span>
                  <div className="flex gap-1 rounded-lg bg-muted/40 p-1 ring-1 ring-border/60">
                    {[
                      { value: 'permanent', label: t('clean.deletePermanent'), icon: 'trash' },
                      { value: 'recycle', label: t('clean.modeRecycle'), icon: 'recycle' },
                    ].map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        data-junk-mode={option.value}
                        onClick={() => setMode(option.value)}
                        disabled={busy}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] transition-colors',
                          mode === option.value ? 'bg-accent text-foreground ring-1 ring-border' : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <Icon name={option.icon} size={13} />
                        {option.label}
                      </button>
                    ))}
                  </div>
                  <span className="ml-auto text-[11.5px] text-muted-foreground tabular-nums">{fmtBytes(chosenBytes)}</span>
                </div>
              )}

              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg bg-muted/25 p-3 text-[12.5px] ring-1 ring-border/60">
                <Checkbox data-junk-ack checked={ack} disabled={busy} onCheckedChange={(v) => setAck(v === true)} />
                <span className="leading-5">
                  {adminFlow
                    ? t('clean.ackAdmin', { count: adminTargets.length, size: fmtBytes(adminBytes) })
                    : t('clean.ackNormal', { count: chosen.length, size: fmtBytes(chosenBytes) })}
                </span>
              </label>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/** 1.4 s rather than 1400 — the dialog footer has no room for a long string. */
function fmtDurationText(ms) {
  const value = Number(ms) || 0;
  return value < 1000 ? `${value} ms` : `${fmtDecimal(value / 1000)} ${tNow('time.unitSecond')}`;
}
