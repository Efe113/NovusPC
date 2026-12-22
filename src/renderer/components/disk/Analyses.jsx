import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { fmtBytes, fmtCount, fmtDecimal, fmtWhen } from '../../lib/format';
import { cn } from '../../lib/cn';
import { Icon } from '../icons';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Skeleton } from '../ui/misc';
import { CAT_HUE } from './DiskMap';

/**
 * The five tree analyses added with the redesign (1.1.0, madde 10): what kind of data it is, which single
 * files are heaviest, which ones are copies, which folders are only clutter, and what was written last.
 *
 * Each card owns its own request, so nothing runs until it is asked for — on a 4 TB drive the difference
 * between "one folder listing" and "five full walks" is minutes. Every one of them is read-only and
 * budgeted in src/main/disk.js, and every one reports `truncated` instead of pretending it finished.
 */

/** One request at a time, latest answer wins, errors stay inside the card that made them. */
function useAnalysis(run) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ticket = useRef(0);

  const start = useCallback(async (arg) => {
    const mine = (ticket.current += 1);
    setBusy(true);
    setError('');
    const res = await Promise.resolve(run(arg)).catch((err) => ({ error: String(err?.message ?? err) }));
    if (mine !== ticket.current) return;
    setBusy(false);
    if (res?.error) {
      setError(res.error);
      return;
    }
    setState(res);
  }, [run]);

  /* A new folder makes the previous answer meaningless: it talked about a different tree. */
  const reset = useCallback(() => {
    ticket.current += 1;
    setState(null);
    setError('');
    setBusy(false);
  }, []);

  return { state, busy, error, start, reset };
}

function CardShell({ id, icon, title, desc, busy, disabled, onRun, runLabel, children, footer }) {
  const t = useT();
  return (
    <Card data-disk-analysis={id}>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name={icon} size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{title}</CardTitle>
          <CardDescription>{desc}</CardDescription>
        </div>
        <CardAction>
          <Button size="sm" variant="surface" onClick={onRun} disabled={busy || disabled} data-disk-run={id}>
            <Icon name={busy ? 'loader' : 'play'} size={14} className={busy ? 'animate-spin' : ''} />
            {busy ? t('disk.running') : runLabel}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-2">
        {children}
        {footer}
      </CardContent>
    </Card>
  );
}

const Empty = ({ text }) => <p className="text-[12.5px] text-muted-foreground">{text}</p>;

function ErrorLine({ error }) {
  return error ? <p className="text-[12px] text-destructive" data-disk-analysis-error>{error}</p> : null;
}

function Truncated({ value }) {
  const t = useT();
  if (!value) return null;
  return (
    <Badge variant="warning" title={t('disk.partialTip')}>
      <Icon name="triangle-alert" size={12} />
      {t('disk.partial')}
    </Badge>
  );
}

/** Path + size + a reveal button: the row every one of these lists is made of. */
function PathRow({ item, index, right, onClick }) {
  const t = useT();
  const label = item.name || item.path;
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg bg-muted/25 px-2.5 py-1.5 ring-1 ring-border/45" data-disk-find-row={label}>
      {typeof index === 'number' ? <span className="w-4 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground/70">{index + 1}</span> : null}
      <button
        type="button"
        onClick={onClick}
        disabled={!onClick}
        className={cn('min-w-0 flex-1 truncate text-left text-[12.5px]', onClick && 'transition-colors hover:text-primary disabled:opacity-60')}
        title={item.path}
      >
        {label}
      </button>
      {right}
      <Button
        size="icon-sm"
        variant="ghost"
        onClick={() => api.sys.revealPath(item.path)}
        title={t('disk.reveal')}
        aria-label={`${t('disk.revealFileAria', { name: label })}`}
      >
        <Icon name="external" size={13} />
      </Button>
    </div>
  );
}

/* ---------------------------------------------------------------- 1. types */

export function TypeBreakdown({ path, budget }) {
  const t = useT();
  const { state, busy, error, start, reset } = useAnalysis((target) => api.disk.types({ path: target, budgetMs: budget || 14000 }));
  /* Opening a bucket names the files behind it: "video is 120 GB" is only actionable once you can see
     which four of them are the bulk of that number. */
  const [open, setOpen] = useState('');
  useEffect(() => { reset(); setOpen(''); }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = state?.rows ?? [];
  return (
    <CardShell
      id="types"
      icon="chart-pie"
      title={t('disk.typesTitle')}
      desc={t('disk.typesDesc')}
      busy={busy}
      disabled={!path}
      onRun={() => start(path)}
      runLabel={t('disk.typesRun')}
      footer={<ErrorLine error={error} />}
    >
      {!state && !busy ? <Empty text={t('disk.analysisHint')} /> : null}
      {busy && !state ? <Skeleton className="h-24" /> : null}
      {state ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
            <Badge variant="default">{fmtBytes(state.total)}</Badge>
            <span>{t('disk.typesFiles', { count: state.files })}</span>
            <Truncated value={state.truncated} />
            <span className="ml-auto">{fmtDecimal(state.durationMs / 1000)} {t('time.unitSecond')}</span>
          </div>
          <div className="flex h-3 w-full overflow-hidden rounded-full ring-1 ring-border/50" data-disk-type-strip>
            {rows.map((row) => (
              <span
                key={row.key}
                data-disk-type-bar={row.key}
                title={`${t(`disk.cat.${row.key}`)} · ${fmtBytes(row.bytes)} · ${fmtDecimal(row.share)}%`}
                onClick={() => setOpen(open === row.key ? '' : row.key)}
                className={cn('h-full cursor-pointer transition-opacity', open && open !== row.key ? 'opacity-30' : 'opacity-100')}
                style={{ width: `${Math.max(1, row.share)}%`, backgroundColor: `hsl(${CAT_HUE[row.key] ?? 246} 56% 46%)` }}
              />
            ))}
          </div>
          <ul className="grid gap-1">
            {rows.map((row) => (
              <li key={row.key} className="grid gap-1">
                <button
                  type="button"
                  data-disk-type={row.key}
                  data-disk-type-open={open === row.key ? '1' : '0'}
                  onClick={() => setOpen(open === row.key ? '' : row.key)}
                  className="flex min-w-0 items-center gap-2 rounded-md px-1 py-0.5 text-left text-[12px] transition-colors hover:bg-accent/50"
                >
                  <span className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: `hsl(${CAT_HUE[row.key] ?? 246} 56% 46%)` }} />
                  <span className={cn('min-w-0 flex-1 truncate', open === row.key ? 'font-medium text-primary' : '')}>{t(`disk.cat.${row.key}`)}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{fmtCount(row.files)}</span>
                  <span className="w-[78px] shrink-0 text-right tabular-nums">{fmtBytes(row.bytes)}</span>
                  <span className="w-11 shrink-0 text-right tabular-nums text-muted-foreground">{fmtDecimal(row.share)}%</span>
                  <Icon name="chevron-down" size={12} className={cn('shrink-0 text-muted-foreground transition-transform', open === row.key && 'rotate-180')} />
                </button>
                {open === row.key ? (
                  <ul className="grid gap-0.5 pl-5" data-disk-type-examples={row.key}>
                    {(row.examples ?? []).map((file) => (
                      <li key={file.path} className="flex min-w-0 items-center gap-2 text-[11.5px]">
                        <span className="min-w-0 flex-1 truncate text-muted-foreground" title={`${file.path} · ${fmtWhen(file.mtimeMs)}`}>{file.name}</span>
                        <span className="shrink-0 tabular-nums">{fmtBytes(file.size)}</span>
                        <Button size="icon-sm" variant="ghost" onClick={() => api.sys.revealPath(file.path)} title={t('disk.reveal')} aria-label={t('disk.revealFileAria', { name: file.name })}>
                          <Icon name="external" size={12} />
                        </Button>
                      </li>
                    ))}
                    {!(row.examples ?? []).length ? <li className="text-[11.5px] text-muted-foreground">{t('disk.typesNone')}</li> : null}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </CardShell>
  );
}

/* ---------------------------------------------------------------- 2. biggest files */

export function LargestFiles({ path, onDrill, budget }) {
  const t = useT();
  const { state, busy, error, start, reset } = useAnalysis((target) => api.disk.largest({ path: target, limit: 20, minBytes: 10 * 1024 * 1024, budgetMs: budget || 14000 }));
  useEffect(() => { reset(); }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <CardShell
      id="largest"
      icon="flame"
      title={t('disk.filesTitle')}
      desc={t('disk.filesDesc')}
      busy={busy}
      disabled={!path}
      onRun={() => start(path)}
      runLabel={t('disk.filesRun')}
      footer={<ErrorLine error={error} />}
    >
      {!state && !busy ? <Empty text={t('disk.analysisHint')} /> : null}
      {busy && !state ? <Skeleton className="h-24" /> : null}
      {state?.rows?.length ? (
        <div className="grid gap-1.5">
          {state.rows.map((row, index) => (
            <PathRow
              key={row.path}
              item={row}
              index={index}
              onClick={row.dir ? () => onDrill?.(row.dir) : undefined}
              right={(
                <>
                  <Badge variant="muted" title={t(`disk.cat.${row.cat}`)}>{t(`disk.cat.${row.cat}`)}</Badge>
                  <span className="hidden w-16 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground sm:block">{t('disk.ageDays', { days: row.days })}</span>
                  <span className="w-[78px] shrink-0 text-right text-[12px] tabular-nums">{fmtBytes(row.size)}</span>
                </>
              )}
            />
          ))}
        </div>
      ) : state ? <Empty text={t('disk.filesNone')} /> : null}
    </CardShell>
  );
}

/* ---------------------------------------------------------------- 3. duplicates */

export function Duplicates({ path, budget }) {
  const t = useT();
  const { state, busy, error, start, reset } = useAnalysis((target) => api.disk.duplicates({ path: target, minBytes: 8 * 1024 * 1024, limit: 12, budgetMs: budget || 16000 }));
  useEffect(() => { reset(); }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <CardShell
      id="duplicates"
      icon="copy"
      title={t('disk.dupTitle')}
      desc={t('disk.dupDesc')}
      busy={busy}
      disabled={!path}
      onRun={() => start(path)}
      runLabel={t('disk.dupRun')}
      footer={<ErrorLine error={error} />}
    >
      {!state && !busy ? <Empty text={t('disk.analysisHint')} /> : null}
      {busy && !state ? <Skeleton className="h-24" /> : null}
      {state ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
            <Badge variant={state.wasted > 0 ? 'warning' : 'success'} data-disk-wasted>{t('disk.dupWasted', { size: fmtBytes(state.wasted) })}</Badge>
            <span>{t('disk.dupGroups', { count: state.groups })}</span>
            <Truncated value={state.truncated} />
          </div>
          {state.rows?.length ? (
            <div className="grid gap-2">
              {state.rows.map((group) => (
                <div key={group.files[0]?.path} className="grid gap-1 rounded-xl bg-muted/25 p-2 ring-1 ring-border/45" data-disk-dup={group.size}>
                  <div className="flex items-center gap-2 text-[12px]">
                    <Badge variant={group.exact ? 'success' : 'muted'} title={group.exact ? t('disk.dupExactTip') : t('disk.dupProbableTip')}>
                      {group.exact ? t('disk.dupExact') : t('disk.dupProbable')}
                    </Badge>
                    <span className="text-muted-foreground">{t('disk.dupCount', { count: group.count })}</span>
                    <span className="ml-auto tabular-nums">{fmtBytes(group.size)} × {group.count}</span>
                  </div>
                  {group.files.map((file) => (
                    <div key={file.path} className="flex min-w-0 items-center gap-2 text-[11.5px]">
                      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={`${file.path} · ${fmtWhen(file.mtimeMs)}`}>{file.path}</span>
                      <Button size="icon-sm" variant="ghost" onClick={() => api.sys.revealPath(file.path)} title={t('disk.reveal')} aria-label={t('disk.revealFileAria', { name: file.name })}>
                        <Icon name="external" size={12} />
                      </Button>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : <Empty text={t('disk.dupNone')} />}
        </>
      ) : null}
    </CardShell>
  );
}

/* ---------------------------------------------------------------- 4. empty folders */

export function EmptyFolders({ path, budget }) {
  const t = useT();
  const { state, busy, error, start, reset } = useAnalysis((target) => api.disk.empty({ path: target, limit: 120, budgetMs: budget || 12000 }));
  useEffect(() => { reset(); }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <CardShell
      id="empty"
      icon="folder-minus"
      title={t('disk.emptyTitle')}
      desc={t('disk.emptyDesc')}
      busy={busy}
      disabled={!path}
      onRun={() => start(path)}
      runLabel={t('disk.emptyRun')}
      footer={<ErrorLine error={error} />}
    >
      {!state && !busy ? <Empty text={t('disk.analysisHint')} /> : null}
      {busy && !state ? <Skeleton className="h-24" /> : null}
      {state ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
            <Badge variant={state.count ? 'muted' : 'success'} data-disk-empty-count>{t('disk.emptyCount', { count: state.count })}</Badge>
            {state.extra ? <span>{t('disk.emptyExtra', { count: state.extra })}</span> : null}
            <Truncated value={state.truncated} />
          </div>
          {state.rows?.length ? (
            <ul className="grid max-h-[260px] gap-1 overflow-y-auto">
              {state.rows.map((row) => (
                <li key={row.path} data-disk-find-row={row.name} className="flex min-w-0 items-center gap-2 text-[12px]">
                  <Icon name="folder" size={13} className="shrink-0 text-muted-foreground/70" />
                  <span className="min-w-0 flex-1 truncate" title={row.path}>{row.name}</span>
                  <span className="hidden min-w-0 max-w-[42%] shrink truncate text-[11px] text-muted-foreground md:block" title={row.parent}>{row.parent}</span>
                  <Button size="icon-sm" variant="ghost" onClick={() => api.sys.revealPath(row.parent)} title={t('disk.reveal')} aria-label={t('disk.revealFileAria', { name: row.name })}>
                    <Icon name="external" size={12} />
                  </Button>
                </li>
              ))}
            </ul>
          ) : <Empty text={t('disk.emptyNone')} />}
        </>
      ) : null}
    </CardShell>
  );
}

/* ---------------------------------------------------------------- 5. recent writes */

const RECENT_WINDOWS = [7, 14, 30, 90];

export function RecentFiles({ path, budget }) {
  const t = useT();
  const [days, setDays] = useState(14);
  const { state, busy, error, start, reset } = useAnalysis((target) => api.disk.recent({ path: target, days, limit: 40, budgetMs: budget || 14000 }));
  useEffect(() => { reset(); }, [path, days]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <CardShell
      id="recent"
      icon="clock"
      title={t('disk.recentTitle')}
      desc={t('disk.recentDesc')}
      busy={busy}
      disabled={!path}
      onRun={() => start(path)}
      runLabel={t('disk.recentRun')}
      footer={<ErrorLine error={error} />}
    >
      <div className="flex flex-wrap items-center gap-1.5" data-disk-recent-window>
        {RECENT_WINDOWS.map((window) => (
          <button
            key={window}
            type="button"
            data-disk-recent-days={window}
            onClick={() => setDays(window)}
            className={cn(
              'rounded-full px-2.5 py-1 text-[11.5px] ring-1 transition-colors',
              days === window ? 'bg-primary/15 text-primary ring-primary/50' : 'bg-muted/25 text-muted-foreground ring-border/50 hover:bg-muted/50',
            )}
          >
            {t('disk.recentDays', { days: window })}
          </button>
        ))}
      </div>
      {!state && !busy ? <Empty text={t('disk.analysisHint')} /> : null}
      {busy && !state ? <Skeleton className="h-24" /> : null}
      {state ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
            <Badge variant="default" data-disk-recent-count>{t('disk.recentTouched', { count: state.touched })}</Badge>
            <span>{fmtBytes(state.total)}</span>
            <Truncated value={state.truncated} />
          </div>
          {state.rows?.length ? (
            <ul className="grid max-h-[260px] gap-1 overflow-y-auto">
              {state.rows.map((row) => (
                <li key={row.path} data-disk-find-row={row.name} className="flex min-w-0 items-center gap-2 text-[12px]">
                  <Icon name="file-text" size={13} className="shrink-0 text-muted-foreground/70" />
                  <span className="min-w-0 flex-1 truncate" title={row.path}>{row.name}</span>
                  <span className="hidden w-24 shrink-0 truncate text-right text-[11px] text-muted-foreground sm:block" title={fmtWhen(row.mtimeMs)}>{fmtWhen(row.mtimeMs)}</span>
                  <span className="w-[78px] shrink-0 text-right tabular-nums">{fmtBytes(row.size)}</span>
                  <Button size="icon-sm" variant="ghost" onClick={() => api.sys.revealPath(row.path)} title={t('disk.reveal')} aria-label={t('disk.revealFileAria', { name: row.name })}>
                    <Icon name="external" size={12} />
                  </Button>
                </li>
              ))}
            </ul>
          ) : <Empty text={t('disk.recentNone')} />}
        </>
      ) : null}
    </CardShell>
  );
}
