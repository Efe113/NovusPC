import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { useT } from '../../lib/i18n';
import { fmtClock, fmtDuration } from '../../lib/format';
import { Icon } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Progress, Tooltip } from '../ui/controls';
import { Textarea } from '../ui/input';
import { Skeleton } from '../ui/misc';

/* The four answer colours of a scan report. `info` is deliberately muted: a probe that could not
   answer is not a finding, it is the scanner being honest about the machine. */
const SEV_TONE = { high: 'destructive', medium: 'warning', low: 'info', info: 'muted' };
const SEV_ORDER = ['high', 'medium', 'low', 'info'];
const STATE_TONE = { running: 'info', done: 'success', partial: 'warning', failed: 'destructive', idle: 'muted' };
const VERDICT_ICON = { clean: 'shield', caution: 'shield-half', risk: 'shield-alert', severe: 'shield-x' };
const FILTERS = ['all', 'high', 'medium', 'low'];

/**
 * Güvenlik Taraması (1.1.0, item 8) — the layered scan that sits under the repair catalogue.
 *
 * The renderer sends layer ids and nothing else. `src/main/security.js` owns every path it looks at,
 * and the answers come back as display text: this component can show a finding and can ask Explorer
 * to reveal it, but it cannot name a file to the scanner. Six layers run in order, each one streaming
 * its own progress event, and the whole pass is read-only — a scan never removes, kills or edits.
 *
 * 1.3.0: the Defender quick-scan block under the layer controls calls `defender.quickScan`. That
 * scan belongs to Windows Defender's own engine; its row shares the history list as `kind: 'defender'`.
 */
export default function SecurityScan() {
  const t = useT();
  const [layers, setLayers] = useState([]);
  const [status, setStatus] = useState(null);
  const [picked, setPicked] = useState([]);
  const [log, setLog] = useState([]);
  const [loading, setLoading] = useState(true);
  const [deep, setDeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(null);
  const [report, setReport] = useState(null);
  const [filter, setFilter] = useState('all');
  const [hashText, setHashText] = useState('');
  const [hashBusy, setHashBusy] = useState(false);
  const [defBusy, setDefBusy] = useState(false);
  const alive = useRef(true);

  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async () => {
    const [list, state, history] = await Promise.all([
      api.security.layers().catch(() => null),
      api.security.status().catch(() => null),
      api.security.history().catch(() => null),
    ]);
    if (!alive.current) return;
    if (Array.isArray(list) && list.length) {
      setLayers(list);
      setPicked((prev) => (prev.length ? prev.filter((id) => list.some((row) => row.id === id)) : list.map((row) => row.id)));
    }
    if (state) setStatus(state);
    if (history?.log) setLog(history.log);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    return api.security.onProgress?.((next) => { if (alive.current) setStep(next); }) ?? (() => {});
  }, [load]);

  const catalogue = status?.catalogue ?? {};
  const counts = report?.counts ?? {};
  const shown = useMemo(() => {
    const rows = report?.findings ?? [];
    return filter === 'all' ? rows : rows.filter((row) => (filter === 'low' ? row.severity === 'low' || row.severity === 'info' : row.severity === filter));
  }, [report, filter]);
  /* 1.2.0: the diff belongs to the report on screen. A reload leaves `report` null, so a status
     diff about two other scans can never paint a "new" badge onto the wrong findings. */
  const diff = report && status?.diff?.comparable && status.diff.latestId === report.id ? status.diff : null;
  const newKeys = useMemo(() => new Set(diff?.newKeys ?? []), [diff]);

  const toggleLayer = (id) => setPicked((prev) => (prev.includes(id) ? prev.filter((row) => row !== id) : [...prev, id]));

  const runScan = async () => {
    if (busy || !picked.length) return;
    setBusy(true);
    setStep({ step: 0, total: picked.length, status: 'running' });
    const res = await api.security
      .scan({ ids: picked, deep })
      .catch((err) => ({ error: String(err?.message ?? err) }));
    if (!alive.current) return;
    if (res?.report) {
      /* `joined` comes from the bridge, not from the report: it says the request attached to a scan
         that was already walking the disk instead of starting a second one. */
      const next = res.joined ? { ...res.report, joined: true } : res.report;
      setReport(next);
      setFilter('all');
      if (res.status) setStatus(res.status);
      setLog((prev) => [res.stored ?? res.report, ...prev].slice(0, 10));
      if (res.error) toast.warning(res.error);
      else toast.success(t(`sec.verdict.${next.verdict}`), { description: t('sec.toast.done', { total: next.total ?? 0 }) });
    } else {
      toast.error(res?.error ?? t('sec.toast.failed'));
    }
    setStep(null);
    setBusy(false);
  };

  /* Defender'ın kendi hızlı taraması (1.3.0): katmanlı tarama sürerken başlatılmaz, sonuç aynı
     geçmiş kuyruğuna `kind: 'defender'` satırı olarak düşer ve tostta süre/bulgu sayısı verilir. */
  const runDefender = async () => {
    if (defBusy || busy) return;
    setDefBusy(true);
    const res = await api.defender.quickScan(true).catch((err) => ({ error: String(err?.message ?? err) }));
    if (!alive.current) return;
    setDefBusy(false);
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    if (res.entry) setLog((prev) => [res.entry, ...prev].slice(0, 10));
    const time = fmtDuration(Math.round((res.durationMs ?? 0) / 1000));
    if (res.verdict === 'risk') {
      const count = typeof res.threats === 'number' && res.threats > 0 ? res.threats : 0;
      toast.error(count > 1 ? t('def.threatMany', { count }) : t('def.threatOne'), { description: t('def.threatHint', { time }) });
    } else if (res.verdict === 'caution') {
      toast.warning(t('def.cautionToast'), { description: t('def.cautionHint', { time }) });
    } else {
      toast.success(t('def.cleanToast'), { description: t('def.cleanHint', { time }) });
    }
  };

  const hideFinding = async (row) => {
    /* The engine stamps the identity onto every finding, so the card only echoes it back. */
    const res = await api.security.ignore(row.key ?? `${row.layer}|${row.sig}|${String(row.path ?? '').toLowerCase()}`).catch(() => null);
    if (!res || res.error) {
      toast.error(res?.error ?? t('sec.hide.failed'));
      return;
    }
    setReport((prev) => (prev ? { ...prev, findings: prev.findings.filter((f) => f !== row), ignored: (prev.ignored ?? 0) + 1 } : prev));
    if (res.status) setStatus(res.status);
    toast.success(t('sec.hide.done'));
  };

  const reveal = (target) => {
    if (!target) return;
    api.sys.revealPath(target).catch(() => toast.error(t('sec.reveal.failed')));
  };

  const importHashes = async () => {
    if (hashBusy || !hashText.trim()) return;
    setHashBusy(true);
    const res = await api.security.importHashes(hashText).catch((err) => ({ error: String(err?.message ?? err) }));
    if (res?.error) toast.error(res.error);
    else {
      toast.success(t('sec.hash.added', { count: res.added ?? 0 }));
      setHashText('');
      if (res.status) setStatus(res.status);
    }
    setHashBusy(false);
  };

  const dropHashes = async () => {
    const res = await api.security.clearHashes().catch(() => null);
    if (res?.status) setStatus(res.status);
    toast.success(t('sec.hash.cleared'));
  };

  const clearLog = async () => {
    const res = await api.security.clearHistory().catch(() => null);
    if (!res?.ok) return toast.error(t('sec.log.failed'));
    setLog([]);
    setReport(null);
    if (res.status) setStatus(res.status);
    toast.success(t('sec.log.cleared'));
  };

  /* The bar follows the layer that is running, so it never shows 100 % while a step is still open. */
  const total = step?.total || 1;
  const percent = Math.max(4, Math.min(96, Math.round((((step?.step ?? 0) - 0.5) / total) * 100)));

  return (
    <Card data-security-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name={busy ? 'radar' : verdictIconOf(report)} size={15} />
        </span>
        <div>
          <CardTitle>{t('sec.title')}</CardTitle>
          <CardDescription>{t('sec.desc')}</CardDescription>
        </div>
        <CardAction className="flex items-center gap-1.5">
          <Badge variant="muted" data-security-signature>
            {t('sec.signature', { version: catalogue.version ?? '—', names: catalogue.names ?? 0 })}
          </Badge>
          <Tooltip content={t('sec.reloadTip')}>
            <Button size="icon-sm" variant="ghost" onClick={load} aria-label={t('sec.reloadAria')} data-security-reload>
              <Icon name="refresh" size={14} />
            </Button>
          </Tooltip>
        </CardAction>
      </CardHeader>

      <CardContent className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {loading && !layers.length
            ? <Skeleton className="h-7 flex-1" />
            : layers.map((row) => (
              <button
                key={row.id}
                type="button"
                data-security-layer={row.id}
                data-security-layer-active={picked.includes(row.id) ? '1' : '0'}
                onClick={() => toggleLayer(row.id)}
                title={row.desc}
                className={cn(
                  'rounded-full px-2.5 py-1 text-[11.5px] ring-1 transition-colors',
                  picked.includes(row.id) ? 'bg-primary/15 text-primary ring-primary/40' : 'bg-muted/30 text-muted-foreground ring-border/50 hover:bg-muted/60',
                )}
              >
                {row.label}
              </button>
            ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
            <input type="checkbox" data-security-deep checked={deep} onChange={(event) => setDeep(event.target.checked === true)} />
            {t('sec.deep')}
          </label>
          <Tooltip content={t('sec.deep.tip')}>
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground/80">
              <Icon name="info" size={12} />
              {t('sec.deep.hint')}
            </span>
          </Tooltip>
          <Button size="sm" variant="brand" className="ml-auto" data-security-scan disabled={busy || !picked.length} onClick={runScan}>
            <Icon name={busy ? 'loader' : 'scan-eye'} size={14} className={busy ? 'animate-spin' : undefined} />
            {busy ? t('sec.scanning') : t('sec.scan', { count: picked.length })}
          </Button>
        </div>

        <p className="flex items-start gap-1.5 text-[11px] leading-4 text-muted-foreground/85">
          <Icon name="lock" size={12} className="mt-0.5 shrink-0" />
          {t('sec.readonly')}
        </p>

        <div
          className="flex flex-wrap items-center gap-2.5 rounded-xl bg-muted/20 px-3 py-2.5 ring-1 ring-border/50"
          data-security-defender
          data-security-defender-state={defBusy ? 'running' : 'idle'}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-card ring-1 ring-border/60">
            <Icon name="shield" size={15} />
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-[12.5px] font-medium">{t('def.title')}</div>
            <div className="text-[11px] leading-4 text-muted-foreground">{defBusy ? t('def.runningHint') : t('def.desc')}</div>
          </div>
          <Tooltip content={t('def.note')}>
            <Button size="sm" variant="surface" data-security-defender-scan disabled={defBusy || busy} onClick={runDefender}>
              <Icon name={defBusy ? 'loader' : 'shield'} size={13} className={defBusy ? 'animate-spin' : undefined} />
              {defBusy ? t('def.scanning') : t('def.scan')}
            </Button>
          </Tooltip>
        </div>

        {busy && step ? (
          <div className="grid gap-1.5 rounded-xl bg-muted/25 px-3 py-2.5 ring-1 ring-border/50" data-security-progress data-security-percent={percent}>
            <div className="flex items-center gap-2 text-[11.5px]">
              <span data-security-step>{step.label ? `${step.step}/${step.total} · ${step.label}` : t('sec.progress', { step: step.step, total: step.total })}</span>
              <Badge variant="info" className="ml-auto">{`${Math.max(0, Math.min(100, percent))}%`}</Badge>
            </div>
            <Progress value={percent} />
          </div>
        ) : null}

        {report ? (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="grid gap-2.5 rounded-xl bg-muted/20 px-3 py-3 ring-1 ring-border/50"
            data-security-verdict={report.verdict}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-card ring-1 ring-border/60">
                <Icon name={VERDICT_ICON[report.verdict] ?? 'shield'} size={17} />
              </span>
              <div className="min-w-0 leading-tight">
                <div className="text-[13px] font-medium">{t(`sec.verdict.${report.verdict}`)}</div>
                <div className="text-[11px] text-muted-foreground" data-security-duration={report.durationMs}>
                  {t('sec.duration', { time: fmtDuration(Math.round((report.durationMs ?? 0) / 1000)) })}
                  {report.deep ? ` · ${t('sec.deep')}` : ''}
                  {report.joined ? ` · ${t('sec.joined')}` : ''}
                </div>
              </div>
              <div className="ml-auto flex items-center gap-1.5">
                {SEV_ORDER.map((key) => (
                  <Badge key={key} variant={SEV_TONE[key]} data-security-count={key}>
                    {`${t(`sec.sev.${key}`)} ${counts[key] ?? 0}`}
                  </Badge>
                ))}
              </div>
            </div>
            <div className="grid gap-1">
              <div className="flex items-baseline justify-between text-[11.5px] text-muted-foreground">
                <span>{t('sec.score.label')}</span>
                <span className="font-medium text-foreground/85 tabular-nums" data-security-score={report.score}>{report.score}</span>
              </div>
              <Progress value={report.score ?? 0} indicatorClassName={report.score >= 80 ? 'bg-success' : report.score >= 50 ? 'bg-warning' : 'bg-destructive'} />
            </div>
            {report.partial ? <p className="text-[11px] text-warning/90" data-security-partial>{t('sec.partial')}</p> : null}
            {report.ignored ? <p className="text-[11px] text-muted-foreground/85" data-security-ignored>{t('sec.ignored', { count: report.ignored })}</p> : null}
            {diff ? (
              <div
                className="flex flex-wrap items-center gap-1.5 text-[11px]"
                data-security-diff
                data-security-diff-new={diff.added}
                data-security-diff-resolved={diff.resolved}
              >
                <Icon name="history" size={12} className="text-muted-foreground" />
                {diff.added > 0 ? <Badge variant="warning" data-security-diff-added>{t('sec.diff.new', { count: diff.added })}</Badge> : null}
                {diff.resolved > 0 ? <Badge variant="success" data-security-diff-resolved-count>{t('sec.diff.resolved', { count: diff.resolved })}</Badge> : null}
                {!diff.added && !diff.resolved ? <span className="text-muted-foreground" data-security-diff-same>{t('sec.diff.same')}</span> : null}
                <span className="text-muted-foreground/75">{t('sec.diff.since', { time: fmtClock(diff.since) })}</span>
              </div>
            ) : null}

            <div className="grid gap-1 border-t border-border/50 pt-2" data-security-layers>
              {(report.layers ?? []).map((row) => (
                <div key={row.id} className="flex min-w-0 items-center gap-2 text-[11.5px]" data-security-layer-row={row.id} data-security-layer-state={row.status}>
                  <Icon name={stateIconOf(row.status)} size={12} className={cn('shrink-0', row.status === 'failed' ? 'text-destructive' : row.status === 'partial' ? 'text-warning' : 'text-muted-foreground')} />
                  <span className="shrink-0">{layers.find((entry) => entry.id === row.id)?.label ?? row.id}</span>
                  <Badge variant={STATE_TONE[row.status] ?? 'muted'}>{t(`sec.state.${row.status}`)}</Badge>
                  <span className="shrink-0 text-muted-foreground/80">{row.count}</span>
                  <span className="min-w-0 flex-1 truncate text-right text-muted-foreground/70">{row.error ?? fmtDuration(Math.round((row.ms ?? 0) / 1000))}</span>
                </div>
              ))}
            </div>
          </motion.div>
        ) : null}

        {report ? (
          <div className="grid gap-1.5" data-security-findings>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12px] font-medium">{t('sec.findings')}</span>
              {FILTERS.map((id) => (
                <button
                  key={id}
                  type="button"
                  data-security-filter={id}
                  data-security-filter-active={filter === id ? '1' : '0'}
                  onClick={() => setFilter(id)}
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[11px] ring-1 transition-colors',
                    filter === id ? 'bg-primary/15 text-primary ring-primary/40' : 'bg-muted/30 text-muted-foreground ring-border/50 hover:bg-muted/60',
                  )}
                >
                  {id === 'all' ? t('sec.filter.all') : t(`sec.sev.${id}`)}
                </button>
              ))}
            </div>
            {shown.length ? shown.slice(0, 60).map((row, index) => {
              const isNew = newKeys.has(row.key ?? `${row.layer}|${row.sig}|${String(row.path ?? '').toLowerCase().slice(0, 180)}`);
              return (
              <div
                key={`${row.layer}-${row.sig}-${index}`}
                data-security-finding={row.sig}
                data-security-severity={row.severity}
                data-security-from={row.layer}
                data-security-new={isNew ? '1' : '0'}
                className="flex min-w-0 items-start gap-2.5 rounded-xl bg-muted/25 px-3 py-2.5 ring-1 ring-border/45"
              >
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
                  <Icon name={severityIconOf(row.severity)} size={13} />
                </span>
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate text-[12.5px]" title={row.title}>{row.title}</span>
                    <Badge variant={SEV_TONE[row.severity] ?? 'muted'}>{t(`sec.sev.${row.severity}`)}</Badge>
                    {isNew ? <Badge variant="info" data-security-new-badge>{t('sec.diff.badge')}</Badge> : null}
                    <Badge variant="outline">{layers.find((entry) => entry.id === row.layer)?.label ?? row.layer}</Badge>
                  </div>
                  {row.detail ? <div className="mt-0.5 text-[11.5px] leading-4 text-muted-foreground" title={row.detail}>{row.detail}</div> : null}
                  {row.path ? (
                    <div className="mt-1 truncate font-mono text-[10.5px] text-muted-foreground/80" title={row.path} data-security-path={row.layer}>{row.path}</div>
                  ) : null}
                  {row.evidence?.length ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {row.evidence.slice(0, 4).map((line, i) => (
                        <span key={`${line}-${i}`} className="max-w-[220px] truncate rounded-md bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground" title={line}>{line}</span>
                      ))}
                    </div>
                  ) : null}
                  {row.hint ? <div className="mt-1 text-[11px] text-primary/85">{row.hint}</div> : null}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {row.path ? (
                    <Tooltip content={t('sec.reveal')}>
                      <Button size="icon-sm" variant="ghost" aria-label={t('sec.revealAria')} data-security-reveal={row.sig} onClick={() => reveal(row.path)}>
                        <Icon name="folder-search" size={13} />
                      </Button>
                    </Tooltip>
                  ) : null}
                  <Tooltip content={t('sec.hide')}>
                    <Button size="icon-sm" variant="ghost" aria-label={t('sec.hideAria')} data-security-hide={row.sig} onClick={() => hideFinding(row)}>
                      <Icon name="eye-off" size={13} />
                    </Button>
                  </Tooltip>
                </div>
              </div>
              );
            }) : (
              <p className="py-4 text-center text-[12px] text-muted-foreground" data-security-empty>
                {shown.length ? t('sec.empty.filter') : t('sec.empty.clean')}
              </p>
            )}
          </div>
        ) : (
          <p className="py-4 text-center text-[12px] text-muted-foreground" data-security-empty>{t('sec.empty.idle')}</p>
        )}

        <div className="grid gap-1.5 border-t border-border/60 pt-3" data-security-hashes>
          <div className="flex items-center gap-2">
            <Icon name="fingerprint" size={13} className="text-muted-foreground" />
            <span className="text-[12px] font-medium">{t('sec.hash.title')}</span>
            <Badge variant="muted" data-security-hash-count>{t('sec.hash.count', { count: status?.rules?.hashes ?? 0 })}</Badge>
            {status?.rules?.hashes ? (
              <Button size="sm" variant="ghost" className="ml-auto" data-security-hash-clear onClick={dropHashes}>
                <Icon name="eraser" size={13} />
                {t('sec.hash.clear')}
              </Button>
            ) : null}
          </div>
          <p className="text-[11px] leading-4 text-muted-foreground/85">{t('sec.hash.desc')}</p>
          <div className="flex items-start gap-2">
            <Textarea
              data-security-hash-box
              rows={2}
              value={hashText}
              onChange={(event) => setHashText(event.target.value)}
              placeholder={t('sec.hash.placeholder')}
              className="min-h-[52px] flex-1 font-mono text-[11px]"
            />
            <Button size="sm" variant="surface" data-security-import disabled={hashBusy || !hashText.trim()} onClick={importHashes}>
              <Icon name={hashBusy ? 'loader' : 'download'} size={13} className={hashBusy ? 'animate-spin' : undefined} />
              {t('sec.hash.import')}
            </Button>
          </div>
        </div>

        <div className="grid gap-1 border-t border-border/60 pt-3" data-security-log>
          <div className="flex items-center gap-2">
            <Icon name="history" size={13} className="text-muted-foreground" />
            <span className="text-[12px] font-medium">{t('sec.log.title')}</span>
            <Badge variant="muted">{log.length}</Badge>
            {log.length ? (
              <Button size="sm" variant="ghost" className="ml-auto" data-security-clear onClick={clearLog}>
                <Icon name="trash" size={13} />
                {t('sec.log.clear')}
              </Button>
            ) : null}
          </div>
          {log.length ? log.slice(0, 6).map((entry) => {
            if (entry.kind === 'defender') {
              const tone = entry.verdict === 'risk' ? 'destructive' : entry.verdict === 'caution' ? 'warning' : 'success';
              const label = entry.verdict === 'risk' ? t('def.logRisk') : entry.verdict === 'caution' ? t('def.logCaution') : t('def.logClean');
              return (
                <div
                  key={`${entry.id}-${entry.at}`}
                  data-security-log-row={entry.id}
                  data-security-log-verdict={entry.verdict}
                  data-security-log-defender
                  className="flex min-w-0 items-center gap-2 text-[11.5px] text-muted-foreground"
                >
                  <Badge variant="outline">{t('def.badge')}</Badge>
                  <Badge variant={tone}>{label}</Badge>
                  {typeof entry.threats === 'number' && entry.threats > 0 ? <span className="shrink-0">{entry.threats}</span> : null}
                  <span className="min-w-0 flex-1 truncate">
                    {t('def.logDetail', { via: entry.via === 'mpcmdrun' ? 'MpCmdRun' : 'Start-MpScan', time: fmtDuration(Math.round((entry.durationMs ?? 0) / 1000)) })}
                  </span>
                  <span className="shrink-0">{fmtClock(entry.at)}</span>
                </div>
              );
            }
            return (
              <div
                key={`${entry.id}-${entry.at}`}
                data-security-log-row={entry.id}
                data-security-log-verdict={entry.verdict}
                className="flex min-w-0 items-center gap-2 text-[11.5px] text-muted-foreground"
              >
                <Badge variant={SEV_TONE[entry.verdict === 'severe' ? 'high' : entry.verdict === 'risk' ? 'medium' : entry.verdict === 'caution' ? 'low' : 'info']}>
                  {t(`sec.verdict.${entry.verdict}`)}
                </Badge>
                <span className="shrink-0">{entry.counts?.total ?? 0}</span>
                {entry.deep ? <Badge variant="outline">{t('sec.deep')}</Badge> : null}
                {entry.partial ? <Badge variant="warning">{t('sec.partial')}</Badge> : null}
                <span className="min-w-0 flex-1 truncate">{(entry.layers ?? []).filter((row) => row.count).map((row) => row.id).join(', ') || t('sec.log.nothing')}</span>
                <span className="shrink-0">{fmtClock(entry.at)}</span>
              </div>
            );
          }) : <p className="text-[11.5px] text-muted-foreground/80" data-security-log-empty>{t('sec.log.empty')}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

/* The icon of the current answer, and of one layer line. Both stay inside the frozen 500-key pack. */
function verdictIconOf(report) {
  if (!report) return 'shield';
  return VERDICT_ICON[report.verdict] ?? 'shield';
}

function stateIconOf(state) {
  return state === 'failed' ? 'circle-x' : state === 'partial' ? 'circle-alert' : state === 'running' ? 'loader' : 'circle-check';
}

function severityIconOf(severity) {
  return severity === 'high' ? 'siren' : severity === 'medium' ? 'shield-alert' : severity === 'low' ? 'alert' : 'info';
}
