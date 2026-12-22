import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { useRoute } from '../../lib/router';
import { fmtBytes, fmtCount, fmtDecimal, fmtWhen } from '../../lib/format';
import { cn } from '../../lib/cn';
import { Icon } from '../icons';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Skeleton } from '../ui/misc';

/**
 * The three whole-machine views of the redesigned map (1.1.0, madde 10) plus the export.
 *
 * None of them talk about the folder you are standing in — they talk about the machine: which Windows
 * places are quietly holding gigabytes, which person on this account owns them, and what grew here since
 * the last visit. The eaters list is also the bridge to the Onar page: every row carries the repair id
 * that knows how to shrink it, so "WinSxS is 8 GB" is one click away from "DISM knows what to do".
 */

/* ---------------------------------------------------------------- system eaters */

/** Row state → badge tone + the word the user needs; `skipped` must never look like "empty". */
const HOG_STATE = {
  ok: { variant: 'muted', key: 'disk.hogOk' },
  partial: { variant: 'warning', key: 'disk.hogPartial' },
  locked: { variant: 'destructive', key: 'disk.hogLocked' },
  missing: { variant: 'muted', key: 'disk.hogMissing' },
  skipped: { variant: 'warning', key: 'disk.hogSkipped' },
};

export function SystemEaters({ budget }) {
  const t = useT();
  const { navigate } = useRoute();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ticket = useRef(0);
  /* Read through a ref so a toolbar change never re-fires the mount pass, but the pass that runs always
     uses the budget the user picked. */
  const budgetRef = useRef(budget);
  budgetRef.current = budget;

  const run = useCallback(async () => {
    const mine = (ticket.current += 1);
    setBusy(true);
    setError('');
    const res = await api.disk.hogs({ budgetMs: budgetRef.current || 14000 }).catch((err) => ({ error: String(err?.message ?? err) }));
    if (mine !== ticket.current) return;
    setBusy(false);
    if (res?.error) {
      setError(res.error);
      return;
    }
    setState(res);
  }, []);

  useEffect(() => { run(); }, [run]);

  const rows = state?.rows ?? [];
  const shown = rows.filter((row) => row.state !== 'missing' || row.bytes > 0);
  return (
    <Card data-disk-eaters>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="zap" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('disk.eatersTitle')}</CardTitle>
          <CardDescription>{t('disk.eatersDesc')}</CardDescription>
        </div>
        <CardAction>
          <Button size="sm" variant="surface" onClick={run} disabled={busy} data-disk-eaters-run>
            <Icon name={busy ? 'loader' : 'refresh'} size={14} className={busy ? 'animate-spin' : ''} />
            {busy ? t('disk.running') : t('disk.eatersRun')}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-2">
        {!state && !busy ? <Skeleton className="h-24" /> : null}
        {error ? <p className="text-[12px] text-destructive">{error}</p> : null}
        {state ? (
          <>
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
              <Badge variant="default" data-disk-eaters-total>{fmtBytes(state.total)}</Badge>
              <span>{t('disk.eatersPresent', { count: state.present })}</span>
              {state.skipped ? <Badge variant="warning">{t('disk.eatersSkipped', { count: state.skipped })}</Badge> : null}
              <span className="ml-auto">{fmtDecimal(state.durationMs / 1000)} {t('time.unitSecond')}</span>
            </div>
            <ul className="grid gap-1.5" data-disk-eater-list>
              {shown.map((row) => {
                const chip = HOG_STATE[row.state] ?? HOG_STATE.skipped;
                return (
                  <li key={row.key} className="flex min-w-0 items-center gap-2 rounded-lg bg-muted/25 px-2.5 py-1.5 text-[12.5px] ring-1 ring-border/45" data-disk-eater={row.key} data-disk-eater-state={row.state}>
                    <Icon name={row.kind === 'file' ? 'file-text' : 'folder'} size={13} className={cn('shrink-0', row.bytes > 0 ? 'text-warning' : 'text-muted-foreground/70')} />
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate font-medium">{t(`disk.eater.${row.key}`)}</span>
                      <span className="block truncate text-[11px] text-muted-foreground" title={row.path}>{row.path}</span>
                    </span>
                    {row.admin ? (
                      <Badge variant="muted" title={t('disk.eatersAdminTip')}><Icon name="lock" size={11} />{t('disk.eatersAdmin')}</Badge>
                    ) : null}
                    <Badge variant={chip.variant} title={t('disk.hogStateTip')}>{t(chip.key)}</Badge>
                    <span className="w-[80px] shrink-0 text-right tabular-nums" title={t('disk.eatersShare', { percent: state.total ? Math.round((row.bytes / state.total) * 1000) / 10 : 0 })}>
                      {row.bytes > 0 ? fmtBytes(row.bytes) : '—'}
                    </span>
                    {row.repairId ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => { navigate('repair'); toast.info(t('disk.eatersRepairToast', { name: t(`disk.eater.${row.key}`) })); }}
                        title={t('disk.eatersRepair')}
                        data-disk-eater-repair={row.repairId}
                      >
                        <Icon name="wrench" size={13} />
                        <span className="hidden lg:inline">{t('disk.eatersRepairShort')}</span>
                      </Button>
                    ) : null}
                    <Button size="icon-sm" variant="ghost" onClick={() => api.sys.revealPath(row.path)} title={t('disk.reveal')} aria-label={t('disk.revealFileAria', { name: row.path })}>
                      <Icon name="external" size={12} />
                    </Button>
                  </li>
                );
              })}
            </ul>
            <p className="text-[11.5px] leading-relaxed text-muted-foreground">{t('disk.eatersNote')}</p>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

/* ---------------------------------------------------------------- per-user totals */

export function UserTotals({ budget }) {
  const t = useT();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = useCallback(async () => {
    setBusy(true);
    setError('');
    const res = await api.disk.users({ budgetMs: budget || 12000 }).catch((err) => ({ error: String(err?.message ?? err) }));
    setBusy(false);
    if (res?.error) {
      setError(res.error);
      return;
    }
    setState(res);
  }, [budget]);

  const rows = state?.rows ?? [];
  const top = rows[0]?.bytes || 1;
  return (
    <Card data-disk-users>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="users" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('disk.usersTitle')}</CardTitle>
          <CardDescription>{t('disk.usersDesc')}</CardDescription>
        </div>
        <CardAction>
          <Button size="icon-sm" variant="ghost" onClick={run} disabled={busy} aria-label={t('disk.usersRun')} data-disk-users-run>
            <Icon name={busy ? 'loader' : 'refresh'} size={14} className={busy ? 'animate-spin' : ''} />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-2">
        {!state && !busy ? <Skeleton className="h-16" /> : null}
        {error ? <p className="text-[12px] text-destructive">{error}</p> : null}
        {state ? (
          rows.length ? (
            <ul className="grid gap-1.5">
              {rows.map((row) => (
                <li key={row.path} className="grid gap-1 rounded-lg bg-muted/25 px-2.5 py-2 ring-1 ring-border/45" data-disk-user={row.name}>
                  <span className="flex min-w-0 items-center gap-2 text-[12.5px]">
                    <Icon name="user-round" size={13} className="shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate" title={row.path}>{row.name}</span>
                    {row.partial ? <Badge variant="warning" title={t('disk.partialTip')}>~</Badge> : null}
                    <span className="shrink-0 tabular-nums text-muted-foreground">{fmtCount(row.files)}</span>
                    <span className="w-[80px] shrink-0 text-right tabular-nums">{fmtBytes(row.bytes)}</span>
                  </span>
                  <span className="block h-1.5 overflow-hidden rounded-full bg-background/70 ring-1 ring-border/40">
                    <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (row.bytes / top) * 100)}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="text-[12.5px] text-muted-foreground">{t('disk.usersNone')}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

/* ---------------------------------------------------------------- snapshot diff */

/**
 * "What grew here?" — the question a single scan can never answer. src/main/disk.js keeps the last eight
 * top-level layouts per root, so this card only needs the current scan to name what changed.
 */
export function SnapshotDiff({ scan }) {
  const t = useT();
  const [diff, setDiff] = useState(null);
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadHistory = useCallback(async () => {
    const rows = await api.disk.snapshots().catch(() => []);
    setHistory(Array.isArray(rows) ? rows : []);
  }, []);

  /* Re-read after every finished scan: src/main/disk.js records the snapshot as part of the scan reply,
     so the history only exists from that moment on. */
  useEffect(() => { loadHistory(); }, [loadHistory, scan?.scannedAt]);

  const run = useCallback(async () => {
    if (!scan) return;
    setBusy(true);
    setError('');
    const res = await api.disk.diff(scan).catch((err) => ({ error: String(err?.message ?? err) }));
    setBusy(false);
    if (res?.error) {
      setError(res.error);
      return;
    }
    setDiff(res);
  }, [scan]);

  const clear = async () => {
    await api.disk.clearSnapshots().catch(() => null);
    setDiff(null);
    loadHistory();
    toast.success(t('disk.diffCleared'));
  };

  const rows = diff?.rows ?? [];
  return (
    <Card data-disk-diff>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="history" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('disk.diffTitle')}</CardTitle>
          <CardDescription>{t('disk.diffDesc')}</CardDescription>
        </div>
        <CardAction className="flex items-center gap-1.5">
          <Button size="sm" variant="surface" onClick={run} disabled={busy || !scan} data-disk-diff-run>
            <Icon name={busy ? 'loader' : 'trending-up'} size={14} className={busy ? 'animate-spin' : ''} />
            {t('disk.diffRun')}
          </Button>
          {history.length ? (
            <Button size="icon-sm" variant="ghost" onClick={clear} title={t('disk.diffClear')} aria-label={t('disk.diffClear')} data-disk-diff-clear>
              <Icon name="eraser" size={14} />
            </Button>
          ) : null}
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted-foreground" data-disk-snapshot-list>
          {!history.length ? <span>{t('disk.diffEmpty')}</span> : history.map((row) => (
            <Badge key={`${row.root}-${row.at}`} variant="muted" title={`${row.root} · ${fmtBytes(row.total)}`}>
              <Icon name="database" size={11} />
              {row.root.split(/[\\/]+/).filter(Boolean).pop() ?? row.root} · {fmtWhen(row.at)}
            </Badge>
          ))}
        </div>
        {error ? <p className="text-[12px] text-destructive">{error}</p> : null}
        {diff?.first ? <p className="text-[12.5px] text-muted-foreground">{t('disk.diffFirst')}</p> : null}
        {diff && !diff.first ? (
          <>
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <Badge variant={diff.delta > 0 ? 'warning' : diff.delta < 0 ? 'success' : 'muted'} data-disk-delta>
                <Icon name={diff.delta > 0 ? 'trending-up' : 'trending-down'} size={11} />
                {`${diff.delta > 0 ? '+' : '−'}${fmtBytes(Math.abs(diff.delta))}`}
              </Badge>
              <span className="text-muted-foreground">
                {fmtBytes(diff.totalBefore)} → {fmtBytes(diff.totalAfter)} · {t('disk.diffSince', { when: fmtWhen(diff.baseline?.at ?? 0) })}
              </span>
            </div>
            {rows.length ? (
              <ul className="grid max-h-[240px] gap-1 overflow-y-auto">
                {rows.slice(0, 40).map((row) => (
                  <li key={row.name} className="flex min-w-0 items-center gap-2 text-[12px]" data-disk-diff-row={row.name}>
                    <Icon name={row.delta > 0 ? 'arrow-up' : 'arrow-right'} size={12} className={cn('shrink-0', row.delta > 0 ? 'text-warning' : 'text-success')} />
                    <span className="min-w-0 flex-1 truncate" title={`${row.before} → ${row.after}`}>{row.name}</span>
                    {row.fresh ? <Badge variant="info">{t('disk.diffFresh')}</Badge> : null}
                    {row.gone ? <Badge variant="muted">{t('disk.diffGone')}</Badge> : null}
                    <span className="shrink-0 text-muted-foreground">{fmtBytes(row.before)} → {fmtBytes(row.after)}</span>
                    <span className={cn('w-[80px] shrink-0 text-right tabular-nums', row.delta > 0 ? 'text-warning' : 'text-success')}>
                      {`${row.delta > 0 ? '+' : '−'}${fmtBytes(Math.abs(row.delta))}`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-[12.5px] text-muted-foreground">{t('disk.diffSame')}</p>}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

/* ---------------------------------------------------------------- export */

/**
 * The map as a file. A treemap is a good way to *find* the folder; a CSV is the way to send it to
 * somebody else, and the JSON is the whole scan, which is what a bug report needs.
 */
export function ExportRow({ scan }) {
  const t = useT();
  const [busy, setBusy] = useState('');

  const save = async (format) => {
    setBusy(format);
    const res = await api.disk.export(scan, format).catch((err) => ({ error: String(err?.message ?? err) }));
    setBusy('');
    if (res?.error) {
      toast.error(res.error);
      return;
    }
    if (res?.canceled) return;
    toast.success(t('disk.exportSaved', { name: res.name ?? '' }));
  };

  return (
    <div className="flex items-center gap-1.5" data-disk-export>
      <Button size="sm" variant="ghost" onClick={() => save('csv')} disabled={!scan || Boolean(busy)} data-disk-export-csv>
        <Icon name={busy === 'csv' ? 'loader' : 'download'} size={14} className={busy === 'csv' ? 'animate-spin' : ''} />
        {t('disk.exportCsv')}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => save('json')} disabled={!scan || Boolean(busy)} data-disk-export-json>
        <Icon name={busy === 'json' ? 'loader' : 'save'} size={14} className={busy === 'json' ? 'animate-spin' : ''} />
        {t('disk.exportJson')}
      </Button>
    </div>
  );
}
