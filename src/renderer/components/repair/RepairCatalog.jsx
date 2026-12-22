import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { useT } from '../../lib/i18n';
import { fmtBytes, fmtClock, fmtDuration } from '../../lib/format';
import { Icon } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Checkbox, Tooltip } from '../ui/controls';
import { Input } from '../ui/input';
import { Skeleton } from '../ui/misc';
import { Dialog, DialogBody, DialogContent } from '../ui/dialog';

/** Only the rows this build may actually run are offered by the bulk button. */
const RISK_ORDER = { low: 0, medium: 1, high: 2 };

const STATUS_TONE = {
  done: 'success',
  noop: 'success',
  partial: 'warning',
  timeout: 'warning',
  failed: 'destructive',
  refused: 'muted',
};

/**
 * The repair catalogue (1.1.0, item 7) — 28 Windows repairs grouped by what they touch.
 *
 * The renderer only ever knows ids. `src/main/repair.js` owns the executables, the folders and the
 * registry paths, and it re-checks four things on its side: the id is in the catalogue, `confirm` is
 * true, `ack` is true for the high-risk rows, and elevation/harness rules are satisfied. This component
 * mirrors that gate in the UI (the dialog will not enable "run" without the tick) so the two halves
 * agree, and it prints the report the run answers with.
 */
export default function RepairCatalog() {
  const t = useT();
  const [catalogue, setCatalogue] = useState(null);
  const [log, setLog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('all');
  const [ask, setAsk] = useState(null);
  const [ack, setAck] = useState(false);
  /* 1.2.0: high-risk rows offer a System Restore checkpoint first; ticked by default. */
  const [wantCheckpoint, setWantCheckpoint] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [report, setReport] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const load = useCallback(async () => {
    const next = await api.repair.list().catch(() => null);
    if (next) setCatalogue(next);
    const hist = await api.repair.history().catch(() => null);
    if (hist?.log) setLog(hist.log);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const repairs = catalogue?.repairs ?? [];
  const groups = catalogue?.groups ?? [];
  const safeCount = useMemo(
    () => repairs.filter((row) => row.risk === 'low' && !row.admin && (!catalogue?.harness || row.probe)).length,
    [repairs, catalogue?.harness],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return repairs
      .filter((row) => (group === 'all' ? true : row.group === group))
      .filter((row) => (!needle ? true : `${row.title} ${row.desc}`.toLocaleLowerCase().includes(needle)))
      .sort((a, b) => RISK_ORDER[a.risk] - RISK_ORDER[b.risk] || a.title.localeCompare(b.title));
  }, [repairs, group, query]);

  const openAsk = (row) => {
    setAsk(row);
    setAck(false);
    setWantCheckpoint(true);
  };

  const apply = async (row) => {
    if (busyId) return;
    setBusyId(row.id);
    const res = await api.repair
      .run(row.id, { confirm: true, ack: true, checkpoint: row.risk === 'high' && wantCheckpoint })
      .catch((err) => ({ error: String(err?.message ?? err) }));
    if (res?.catalogue) setCatalogue(res.catalogue);
    if (res?.report) {
      setReport(res.report);
      setLog((prev) => [res.report, ...prev].slice(0, 40));
      if (res.report.status === 'done') toast.success(t('rp.toast.done', { title: row.title }));
      else if (res.report.status === 'refused') toast.warning(res.error ?? t('rp.toast.refused'));
      else toast.error(res.error ?? t('rp.toast.failed', { status: t(`rp.status.${res.report.status}`) }));
    } else if (res?.error) {
      toast.error(res.error);
    }
    setBusyId(null);
    setAsk(null);
  };

  const runBulk = async () => {
    if (bulkBusy) return;
    setBulkBusy(true);
    const res = await api.repair.runSafe(true).catch((err) => ({ error: String(err?.message ?? err) }));
    if (res?.error) toast.error(res.error);
    else {
      if (res.catalogue) setCatalogue(res.catalogue);
      const hist = await api.repair.history().catch(() => null);
      if (hist?.log) setLog(hist.log);
      setReport(res.reports?.[res.reports.length - 1] ?? null);
      toast.success(t('rp.bulk.toast', { done: res.done, total: res.total }));
    }
    setBulkBusy(false);
  };

  const clearLog = async () => {
    const res = await api.repair.clearHistory().catch(() => null);
    if (res?.ok) {
      setLog([]);
      if (res.catalogue) setCatalogue(res.catalogue);
      toast.success(t('rp.log.cleared'));
    }
  };

  const statusOf = (row) => (busyId === row.id ? 'running' : report?.id === row.id ? report.status : row.last?.status ?? 'idle');

  return (
    <Card data-repair-card data-repair-elevated={catalogue?.elevated ? 'true' : 'false'}>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="wrench" size={15} />
        </span>
        <div>
          <CardTitle>{t('rp.title')}</CardTitle>
          <CardDescription>{t('rp.desc')}</CardDescription>
        </div>
        <CardAction className="flex items-center gap-1.5">
          <Badge variant="muted" data-repair-count>
            {t('rp.count', { shown: visible.length, total: catalogue?.total ?? repairs.length })}
          </Badge>
          <Tooltip content={t('rp.reloadTip')}>
            <Button size="icon-sm" variant="ghost" onClick={load} aria-label={t('rp.reloadAria')}>
              <Icon name="refresh" size={14} />
            </Button>
          </Tooltip>
        </CardAction>
      </CardHeader>

      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Icon name="search" size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              data-repair-search
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('rp.search')}
              className="pl-8 text-[12.5px]"
            />
          </div>
          <Tooltip content={t('rp.bulk.tip')}>
            <span className="inline-flex">
              <Button size="sm" variant="surface" data-repair-bulk disabled={bulkBusy || !safeCount} onClick={runBulk}>
                <Icon name={bulkBusy ? 'loader' : 'sparkles'} size={14} />
                {bulkBusy ? t('rp.bulk.running') : t('rp.bulk', { count: safeCount })}
              </Button>
            </span>
          </Tooltip>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {[{ id: 'all', label: t('rp.group.all') }, ...groups].map((entry) => (
            <button
              key={entry.id}
              type="button"
              data-repair-group={entry.id}
              data-repair-group-active={group === entry.id ? '1' : '0'}
              onClick={() => setGroup(entry.id)}
              className={cn(
                'rounded-full px-2.5 py-1 text-[11.5px] ring-1 transition-colors',
                group === entry.id ? 'bg-primary/15 text-primary ring-primary/40' : 'bg-muted/30 text-muted-foreground ring-border/50 hover:bg-muted/60',
              )}
            >
              {entry.label}
            </button>
          ))}
        </div>

        {catalogue?.harness ? <p className="text-[11px] text-warning/90">{t('rp.harnessNote')}</p> : null}
        {catalogue && !catalogue.elevated ? <p className="text-[11px] text-muted-foreground/90">{t('rp.elevOff')}</p> : null}

        {loading && !catalogue ? (
          <>
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </>
        ) : visible.length ? (
          <div className="grid gap-1.5" data-repair-rows>
            {visible.map((row) => {
              const status = statusOf(row);
              const last = report?.id === row.id ? report : row.last;
              return (
                <div
                  key={row.id}
                  data-repair-row={row.id}
                  data-repair-risk={row.risk}
                  data-repair-status={status}
                  data-repair-admin={row.admin ? '1' : '0'}
                  data-repair-blocked-row={row.blocked || 'none'}
                  data-repair-kind={row.kind}
                  className={cn(
                    'flex min-w-0 items-start gap-2.5 rounded-xl px-3 py-2.5 ring-1 transition-colors',
                    status === 'running' ? 'bg-primary/10 ring-primary/35' : 'bg-muted/25 ring-border/45',
                  )}
                >
                  <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
                    <Icon name={row.kind === 'inspect' ? 'search-check' : row.risk === 'high' ? 'alert' : 'wrench'} size={13} />
                  </span>
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13px]" data-repair-title={row.id}>{row.title}</span>
                      <Badge variant={row.risk === 'high' ? 'destructive' : row.risk === 'medium' ? 'warning' : 'muted'}>{t(`rp.risk.${row.risk}`)}</Badge>
                      {row.kind === 'inspect' ? <Badge variant="info">{t('rp.readonly')}</Badge> : null}
                      {/* Blocked rows stay clickable: the dialog is where the person reads why it will refuse. */}
                      {row.blocked === 'admin' ? <Badge variant="warning" data-repair-blocked={row.id}>{t('rp.needsAdmin')}</Badge> : row.admin ? <Badge variant="outline">{t('rp.admin')}</Badge> : null}
                      {row.reboot ? <Badge variant="muted">{t('rp.reboot')}</Badge> : null}
                      {status !== 'idle' && status !== 'running' ? (
                        <Badge variant={STATUS_TONE[status] ?? 'muted'} data-repair-badge={row.id}>{t(`rp.status.${status}`)}</Badge>
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-[11.5px] leading-4 text-muted-foreground" title={row.desc}>{row.desc}</div>
                    {last ? (
                      <div className="mt-1 truncate text-[11px] text-muted-foreground/80" data-repair-last={row.id} data-repair-last-status={last.status}>
                        {t('rp.lastRun', { time: fmtClock(last.at), status: t(`rp.status.${last.status}`) })}
                        {last.freed ? ` · ${fmtBytes(last.freed)}` : ''}
                      </div>
                    ) : null}
                  </div>
                  <Button
                    size="sm"
                    variant={row.risk === 'high' ? 'surface' : 'brand'}
                    data-repair-run={row.id}
                    disabled={Boolean(busyId)}
                    onClick={() => openAsk(row)}
                  >
                    {status === 'running' ? <Icon name="loader" size={13} className="animate-spin" /> : null}
                    {status === 'running' ? t('rp.running') : t('rp.run')}
                  </Button>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="py-6 text-center text-[12.5px] text-muted-foreground" data-repair-empty>{t('rp.empty')}</p>
        )}

        {report ? <ReportPanel report={report} /> : null}

        <div className="grid gap-1 border-t border-border/60 pt-3" data-repair-log>
          <div className="flex items-center gap-2">
            <span className="text-[12px] font-medium">{t('rp.log.title')}</span>
            <Badge variant="muted">{log.length}</Badge>
            {log.length ? (
              <Button size="sm" variant="ghost" className="ml-auto" data-repair-clear onClick={clearLog}>
                <Icon name="trash" size={13} />
                {t('rp.log.clear')}
              </Button>
            ) : null}
          </div>
          {log.length ? (
            log.slice(0, 8).map((entry) => (
              <div
                key={`${entry.id}-${entry.at}`}
                data-repair-log-row={entry.id}
                data-repair-log-status={entry.status}
                className="flex items-center gap-2 text-[11.5px] text-muted-foreground"
              >
                <Badge variant={STATUS_TONE[entry.status] ?? 'muted'}>{t(`rp.status.${entry.status}`)}</Badge>
                <span className="min-w-0 flex-1 truncate">{entry.title || entry.id}</span>
                {entry.freed ? <span className="shrink-0">{fmtBytes(entry.freed)}</span> : null}
                {entry.checkpoint ? (
                  <span
                    className={entry.checkpoint.ok ? 'shrink-0 text-success' : 'shrink-0 text-warning'}
                    data-repair-log-checkpoint={entry.checkpoint.ok ? 'ok' : 'failed'}
                    title={
                      entry.checkpoint.ok
                        ? t('rp.report.checkpointOk', { name: entry.checkpoint.description })
                        : t('rp.report.checkpointFailed', { reason: entry.checkpoint.error || t(`rp.checkpoint.${entry.checkpoint.reason ?? 'failed'}`) })
                    }
                  >
                    <Icon name="history" size={12} />
                  </span>
                ) : null}
                <span className="shrink-0">{fmtClock(entry.at)}</span>
              </div>
            ))
          ) : (
            <p className="text-[11.5px] text-muted-foreground/80" data-repair-log-empty>{t('rp.log.empty')}</p>
          )}
        </div>
      </CardContent>

      <Dialog open={Boolean(ask)} onOpenChange={(next) => { if (!busyId) setAsk(next ? ask : null); }}>
        {ask ? (
          <DialogContent data-repair-dialog data-repair-risk={ask.risk} width="max-w-xl" title={t('rp.dialog.title', { title: ask.title })} description={ask.desc}>
            <DialogBody className="grid gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant={ask.risk === 'high' ? 'destructive' : ask.risk === 'medium' ? 'warning' : 'success'} data-repair-dialog-risk>{t(`rp.risk.${ask.risk}`)}</Badge>
                {ask.admin ? <Badge variant="outline">{t('rp.admin')}</Badge> : null}
                {ask.reboot ? <Badge variant="warning">{t('rp.reboot')}</Badge> : null}
                <span className="text-[11.5px] text-muted-foreground">{ask.groupLabel}</span>
              </div>
              <div className="rounded-xl bg-muted/30 px-3 py-2.5 text-[12px] ring-1 ring-border/50">
                <div className="text-[11px] text-muted-foreground">{t('rp.dialog.undoLabel')}</div>
                <div className="mt-0.5 leading-5">{ask.undo}</div>
              </div>
              {ask.admin ? <p className="text-[11.5px] leading-5 text-warning/90">{t('rp.dialog.adminNote')}</p> : null}
              {ask.reboot ? <p className="text-[11.5px] leading-5 text-muted-foreground">{t('rp.dialog.rebootNote')}</p> : null}
              {ask.risk === 'high' ? (
                <label className="flex items-start gap-2.5 rounded-xl bg-muted/30 px-3 py-2.5 text-[12px] ring-1 ring-border/50">
                  <Checkbox data-repair-dialog-checkpoint checked={wantCheckpoint} onCheckedChange={(value) => setWantCheckpoint(value === true)} />
                  <span className="grid gap-0.5">
                    <span>{t('rp.dialog.checkpoint')}</span>
                    <span className="text-[11px] leading-4 text-muted-foreground">{t('rp.dialog.checkpointNote')}</span>
                  </span>
                </label>
              ) : null}
              {ask.risk === 'high' ? (
                <label className="flex items-start gap-2.5 rounded-xl bg-destructive/10 px-3 py-2.5 text-[12px] ring-1 ring-destructive/30">
                  <Checkbox data-repair-dialog-ack checked={ack} onCheckedChange={(value) => setAck(value === true)} />
                  <span>{t('rp.dialog.ackWord')}</span>
                </label>
              ) : null}
            </DialogBody>
            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border/70 bg-muted/20 px-4 py-2.5">
              <Button variant="ghost" data-repair-dialog-cancel onClick={() => setAsk(null)} disabled={busyId === ask.id}>{t('rp.cancel')}</Button>
              <motion.span whileTap={{ scale: 0.97 }}>
                <Button
                  variant="brand"
                  data-repair-dialog-run
                  disabled={busyId === ask.id || (ask.risk === 'high' && !ack)}
                  onClick={() => apply(ask)}
                >
                  {busyId === ask.id ? <Icon name="loader" size={14} className="animate-spin" /> : null}
                  {busyId === ask.id ? t('rp.running') : t('rp.dialog.run')}
                </Button>
              </motion.span>
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </Card>
  );
}

/** The outcome of the last run: what it said, what it found, and whether a restart is owed. */
function ReportPanel({ report }) {
  const t = useT();
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className="grid gap-2 rounded-xl bg-card px-3 py-3 ring-1 ring-border"
      data-repair-report
      data-repair-report-status={report.status}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] font-medium">{t('rp.report.title')}</span>
        <Badge variant={STATUS_TONE[report.status] ?? 'muted'} data-repair-report-status-badge>{t(`rp.status.${report.status}`)}</Badge>
        <span className="truncate text-[11.5px] text-muted-foreground">{report.title || report.id}</span>
        <span className="ml-auto flex items-center gap-2 text-[11px] text-muted-foreground">
          {report.freed ? <span data-repair-report-freed={report.freed}>{fmtBytes(report.freed)}</span> : null}
          <span data-repair-report-time={report.durationMs}>{fmtDuration(Math.round((report.durationMs ?? 0) / 1000))}</span>
          <span data-repair-report-exit={String(report.exitCode ?? '–')}>{`exit ${report.exitCode ?? '–'}`}</span>
        </span>
      </div>
      {report.reboot ? <p className="text-[11.5px] text-warning/90" data-repair-report-reboot>{t('rp.report.reboot')}</p> : null}
      {report.checkpoint ? (
        <p
          className={report.checkpoint.ok ? 'text-[11.5px] text-success' : 'text-[11.5px] text-warning/90'}
          data-repair-report-checkpoint={report.checkpoint.ok ? 'ok' : 'failed'}
          data-repair-report-checkpoint-reason={report.checkpoint.reason ?? ''}
        >
          {report.checkpoint.ok
            ? t('rp.report.checkpointOk', { name: report.checkpoint.description })
            : t('rp.report.checkpointFailed', { reason: report.checkpoint.error || t(`rp.checkpoint.${report.checkpoint.reason ?? 'failed'}`) })}
        </p>
      ) : null}
      {report.findings?.length ? (
        <div className="grid gap-0.5">
          {report.findings.slice(0, 12).map((row, index) => (
            <div key={`${row.label}-${index}`} data-repair-report-finding={row.label} className="flex min-w-0 items-baseline gap-2 text-[11.5px]">
              <span className="shrink-0 text-muted-foreground">{row.label}</span>
              <span
                className={cn(
                  'min-w-0 flex-1 truncate font-mono text-[11px]',
                  row.tone === 'destructive' ? 'text-destructive' : row.tone === 'warning' ? 'text-warning' : row.tone === 'success' ? 'text-success' : 'text-foreground/85',
                )}
                title={String(row.value)}
              >
                {String(row.value)}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {report.lines?.length ? (
        <pre className="scrollbar-thin max-h-40 overflow-auto rounded-lg bg-muted/40 p-2.5 text-[11px] leading-5 text-muted-foreground" data-repair-report-output>
          {report.lines.map((line, index) => (
            <div key={`${line}-${index}`} data-repair-report-line>{line}</div>
          ))}
        </pre>
      ) : null}
    </motion.div>
  );
}
