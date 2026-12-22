import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useNovus } from '../lib/store';
import { useRoute } from '../lib/router';
import { useT } from '../lib/i18n';
import { fmtBytes, fmtCount, fmtDecimal, localeTag, pct } from '../lib/format';
import { cn } from '../lib/cn';
import { Icon } from '../components/icons';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Skeleton } from '../components/ui/misc';
import DiskMap from '../components/disk/DiskMap';
import HealthCard from '../components/disk/HealthCard';
import { Duplicates, EmptyFolders, LargestFiles, RecentFiles, TypeBreakdown } from '../components/disk/Analyses';
import { ExportRow, SnapshotDiff, SystemEaters, UserTotals } from '../components/disk/SystemCards';

const LIST_LIMIT = 12;

/** Map look and scan depth, remembered in the profile (src/main/store.js). */
const MODES = ['treemap', 'rings', 'bars'];
const COLORS = ['index', 'cat', 'age'];
const SORTS = ['size', 'name', 'age', 'type'];
const BUDGETS = [
  { ms: 4000, key: 'disk.budgetFast' },
  { ms: 9000, key: 'disk.budgetNormal' },
  { ms: 20000, key: 'disk.budgetDeep' },
];

/**
 * Disk alanı haritası (redesigned in 1.1.0, madde 10).
 *
 * Pick a drive, watch the map fill in tile by tile while the walk is still running, then read the same
 * scan five ways: rectangles, rings or bars, coloured by rank, by file type or by age. Under the map the
 * ten analyses live — type breakdown, biggest single files, duplicate copies, empty folders, recent
 * writes, the known Windows space eaters (each one linked to the Onar repair that shrinks it), per-user
 * totals, the snapshot diff of the last visit, and a CSV/JSON export of whatever is on screen.
 *
 * Everything here is read-only. src/main/disk.js measures folders and never touches them; the only file
 * this page can create is the report you explicitly save.
 */
export default function DiskPage() {
  const t = useT();
  const { query } = useRoute();
  const { settings, setSettings } = useNovus();
  const [drives, setDrives] = useState(null);
  const [scan, setScan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [live, setLive] = useState([]);
  const [progress, setProgress] = useState(null);
  const requestRef = useRef(0);
  const targetRef = useRef('');

  const mode = MODES.includes(settings.diskMapMode) ? settings.diskMapMode : 'treemap';
  const colorBy = COLORS.includes(settings.diskColorBy) ? settings.diskColorBy : 'index';
  const sortBy = SORTS.includes(settings.diskSortBy) ? settings.diskSortBy : 'size';
  const minPercent = Math.min(50, Math.max(0, Number(settings.diskMinPercent) || 0));
  const showFiles = settings.diskShowFiles !== false;
  const budgetMs = BUDGETS.some((row) => row.ms === Number(settings.diskBudgetMs)) ? Number(settings.diskBudgetMs) : 9000;
  const view = { mode, colorBy, sortBy, minPercent, showFiles, budgetMs };
  const setView = useCallback((patch) => setSettings(patch), [setSettings]);

  const loadDrives = useCallback(async () => {
    const rows = await api.disk.drives().catch(() => []);
    setDrives(Array.isArray(rows) ? rows : []);
  }, []);

  useEffect(() => { loadDrives(); }, [loadDrives]);

  /* Streaming scan: every finished folder arrives on disk:progress, so the map grows instead of
     freezing. Steps for a folder the user has already left are dropped by the path guard. */
  useEffect(() => {
    const off = api.disk.onProgress?.((step) => {
      if (!step || step.path !== targetRef.current) return;
      setProgress(step);
      if (step.item) setLive((prev) => [...prev, step.item]);
    });
    return () => off?.();
  }, []);

  const scanPath = useCallback(async (target) => {
    if (!target) return;
    const ticket = (requestRef.current += 1);
    targetRef.current = target;
    setBusy(true);
    setError('');
    setLive([]);
    setProgress(null);
    const res = await api.disk.scan(target, { budgetMs }).catch((err) => ({ error: String(err?.message ?? err) }));
    if (ticket !== requestRef.current) return;
    setBusy(false);
    setProgress(null);
    setLive([]);
    if (res?.error) {
      setError(res.error);
      toast.error(res.error);
      return;
    }
    setScan(res);
  }, [budgetMs]);

  const pickFolder = async () => {
    const picked = await api.disk.pick().catch(() => null);
    if (picked) scanPath(picked);
  };

  /* `#/disk?path=C:\\Users\\someone\\Downloads` opens straight into that folder, so any other page (or a
     saved link) can hand the map a starting point. Read once, so a re-render never restarts a walk. */
  const bootRef = useRef(false);
  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;
    const wanted = new URLSearchParams(query || '').get('path');
    if (wanted) scanPath(wanted);
  }, [query, scanPath]);

  const crumbParts = useMemo(() => {
    if (!scan?.path) return [];
    const parts = scan.path.split(/[\\/]+/).filter(Boolean);
    const out = [];
    parts.forEach((part, index) => {
      if (index === 0 && /^[A-Za-z]:$/.test(part)) out.push({ label: `${part}\\`, path: `${part}\\` });
      else out.push({ label: part, path: out.length ? `${out[out.length - 1].path}${out[out.length - 1].path.endsWith('\\') ? '' : '\\'}${part}` : part });
    });
    return out;
  }, [scan]);

  const rows = useMemo(() => {
    const source = busy ? live : (scan?.children ?? []);
    return showFiles ? source : source.filter((item) => item.isDir);
  }, [busy, live, scan, showFiles]);
  const runningTotal = busy ? (progress?.bytes ?? live.reduce((sum, item) => sum + item.size, 0)) : (scan?.total ?? 0);
  const done = Boolean(progress?.total);
  const ratio = done ? Math.min(100, Math.round((progress.measured / progress.total) * 100)) : 0;
  const topRow = rows[0];
  const activeDrive = scan?.path?.toUpperCase().slice(0, 2);

  return (
    <div className="grid gap-4" data-disk-page>
      <Card data-disk-drives>
        <CardHeader>
          <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
            <Icon name="disk" size={15} />
          </span>
          <div className="min-w-0">
            <CardTitle>{t('disk.title')}</CardTitle>
            <CardDescription>{t('disk.desc')}</CardDescription>
          </div>
          <CardAction className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="surface" onClick={pickFolder} disabled={busy} data-disk-pick>
              <Icon name="folder" size={14} />
              {t('disk.pickFolder')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => (scan ? scanPath(scan.path) : loadDrives())} disabled={busy} data-disk-refresh>
              <Icon name="refresh" size={14} />
              {t('disk.refresh')}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-2">
          {!drives ? (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2].map((i) => <Skeleton key={i} className="h-[72px]" />)}
            </div>
          ) : !drives.length ? (
            <p className="text-[12.5px] text-muted-foreground">{t('disk.noDrives')}</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {drives.map((drive) => {
                const active = activeDrive === drive.letter.slice(0, 2);
                const tone = drive.percent >= 90 ? 'bg-destructive' : drive.percent >= 75 ? 'bg-warning' : 'bg-primary';
                return (
                  <button
                    key={drive.letter}
                    type="button"
                    data-disk-drive={drive.letter}
                    data-disk-active={active ? '1' : '0'}
                    onClick={() => scanPath(`${drive.letter}\\`)}
                    disabled={busy}
                    title={t('disk.scanDriveAria', { letter: drive.letter })}
                    className={cn(
                      'group flex min-w-0 flex-col gap-1.5 rounded-xl p-3 text-left ring-1 transition-all disabled:opacity-60',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70',
                      active ? 'bg-primary/10 ring-primary/50' : 'bg-muted/25 ring-border/50 hover:bg-muted/45 hover:ring-border',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-background/60 text-[13px] font-semibold ring-1 ring-border/60">{drive.letter}</span>
                      <span className="min-w-0 flex-1 leading-tight">
                        <span className="block truncate text-[12.5px] font-medium">{drive.label || t('disk.localDisk')}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">{drive.fs || t('disk.noFs')} · {t('disk.percentFull', { percent: drive.percent })}</span>
                      </span>
                      <Icon name="arrow-right" size={14} className="shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                    </span>
                    <span className="block h-1.5 overflow-hidden rounded-full bg-background/70 ring-1 ring-border/40">
                      <span className={cn('block h-full rounded-full', tone)} style={{ width: `${Math.max(2, Math.min(100, drive.percent))}%` }} />
                    </span>
                    <span className="flex items-baseline justify-between gap-2 text-[11px] tabular-nums text-muted-foreground">
                      <span className="truncate">{fmtBytes(drive.used)} / {fmtBytes(drive.total)}</span>
                      <span className="shrink-0">{t('disk.free', { size: fmtBytes(drive.free) })}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {error ? <p className="text-[12px] text-destructive" data-disk-error>{error}</p> : null}
        </CardContent>
      </Card>

      {!scan && !busy ? (
        <Card>
          <CardContent className="grid gap-2 py-6 text-center">
            <div className="mx-auto grid size-10 place-items-center rounded-xl bg-muted/40 ring-1 ring-border/60">
              <Icon name="scan" size={18} className="text-muted-foreground" />
            </div>
            <p className="text-[13px] font-medium">{t('disk.pickHint')}</p>
            <p className="mx-auto max-w-[520px] text-[12px] leading-relaxed text-muted-foreground">
              {t('disk.emptyNoteA')} <span className="text-warning">{t('disk.partialWord')}</span> {t('disk.emptyNoteB')}
            </p>
          </CardContent>
        </Card>
      ) : null}

      {scan || busy ? (
        <Card data-disk-result data-disk-busy={busy ? '1' : '0'}>
          <CardHeader>
            <div className="flex min-w-0 items-center gap-1.5">
              <Icon name="folder" size={15} className="shrink-0 text-primary" />
              <nav className="flex min-w-0 flex-wrap items-center gap-1 text-[12.5px]" aria-label={t('disk.pathAria')}>
                {crumbParts.length ? crumbParts.map((crumb, index) => (
                  <span key={crumb.path} className="flex min-w-0 items-center gap-1">
                    {index > 0 ? <Icon name="chevron-right" size={11} className="shrink-0 text-muted-foreground/60" /> : null}
                    <button
                      type="button"
                      data-disk-crumb={index}
                      onClick={() => index < crumbParts.length - 1 && !busy && scanPath(crumb.path)}
                      className={cn(
                        'max-w-[180px] truncate rounded px-1 py-0.5 transition-colors',
                        index === crumbParts.length - 1 ? 'font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                      )}
                      title={crumb.path}
                    >
                      {crumb.label}
                    </button>
                  </span>
                )) : <span className="truncate text-muted-foreground">{t('disk.measuring')}</span>}
              </nav>
            </div>
            <CardAction className="flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="ghost" onClick={() => scan.parent && scanPath(scan.parent)} disabled={busy || !scan?.parent} data-disk-up>
                <Icon name="arrow-up" size={14} />
                {t('disk.up')}
              </Button>
              <Button size="sm" variant="surface" onClick={() => api.sys.revealPath(scan.path)} disabled={!scan} title={t('disk.reveal')}>
                <Icon name="external" size={14} />
                {t('disk.showFolder')}
              </Button>
              <ExportRow scan={scan} />
            </CardAction>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3">
            {busy && done ? (
              <div className="grid gap-1.5" data-disk-progress>
                <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-primary">
                    <Icon name="loader" size={13} className="animate-spin" />
                    <span className="truncate">{t('disk.liveScan', { name: progress.name || '…' })}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">{fmtCount(progress.measured)}/{fmtCount(progress.total)} · {fmtBytes(progress.bytes)}</span>
                </div>
                <span className="block h-1.5 overflow-hidden rounded-full bg-muted/70 ring-1 ring-inset ring-border/60">
                  <span className="block h-full rounded-full brand-gradient transition-[width] duration-300" style={{ width: `${Math.max(2, ratio)}%` }} data-disk-progress-bar />
                </span>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
              <Badge variant="default" data-disk-total>{fmtBytes(runningTotal)}</Badge>
              <span data-disk-count>{t('disk.itemsFiles', { items: rows.length, files: (scan?.files ?? 0).toLocaleString(localeTag()) })}</span>
              <span className="opacity-50">·</span>
              <span>{busy ? t('disk.scanning') : `${fmtDecimal((scan?.durationMs ?? 0) / 1000)} ${t('time.unitSecond')}`}</span>
              {scan?.truncated && !busy ? (
                <Badge variant="warning" data-disk-partial title={t('disk.partialTip')}>
                  <Icon name="triangle-alert" size={12} />
                  {t('disk.partial')}
                </Badge>
              ) : null}
            </div>

            <DiskToolbar view={view} setView={setView} rows={rows.length} />

            <DiskMap
              items={rows}
              total={runningTotal || 1}
              mode={mode}
              colorBy={colorBy}
              sortBy={sortBy}
              minPercent={minPercent}
              onDrill={(item) => item.isDir && !busy && scanPath(item.path)}
            />
          </CardContent>
        </Card>
      ) : null}

      {scan ? (
        <Card data-disk-list>
          <CardHeader>
            <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
              <Icon name="list-ordered" size={15} />
            </span>
            <div className="min-w-0">
              <CardTitle>{t('disk.largest')}</CardTitle>
              <CardDescription>{t('disk.largestDesc')}</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-1.5">
            {!rows.length ? (
              <p className="text-[12.5px] text-muted-foreground">{t('disk.emptyFolder')}</p>
            ) : rows.slice(0, LIST_LIMIT).map((item, index) => {
              const share = pct(item.size, runningTotal || scan.total);
              return (
                <div
                  key={item.path}
                  data-disk-row={item.name}
                  data-disk-row-kind={item.isDir ? 'dir' : 'file'}
                  className="flex min-w-0 items-center gap-2.5 rounded-lg bg-muted/25 px-2.5 py-2 ring-1 ring-border/45"
                >
                  <span className="w-4 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground/70">{index + 1}</span>
                  <Icon name={item.isDir ? 'folder' : 'file-text'} size={14} className={cn('shrink-0', item.isDir ? 'text-primary' : 'text-muted-foreground')} />
                  {item.isDir ? (
                    <button
                      type="button"
                      onClick={() => scanPath(item.path)}
                      disabled={busy}
                      className="min-w-0 flex-1 truncate text-left text-[12.5px] transition-colors hover:text-primary disabled:opacity-60"
                      title={item.path}
                    >
                      {item.name}
                    </button>
                  ) : (
                    <span className="min-w-0 flex-1 truncate text-[12.5px]" title={item.path}>{item.name}</span>
                  )}
                  {item.partial ? <Badge variant="warning" title={t('disk.partialMeasure')}>~</Badge> : null}
                  <span className="hidden w-24 shrink-0 sm:block">
                    <span className="block h-1.5 overflow-hidden rounded-full bg-background/70 ring-1 ring-border/40">
                      <span
                        className={cn('block h-full rounded-full', item.isDir ? 'bg-primary' : 'bg-info')}
                        style={{ width: `${Math.max(2, pct(item.size, topRow?.size || runningTotal))}%` }}
                      />
                    </span>
                  </span>
                  <span className="w-[92px] shrink-0 text-right text-[12px] tabular-nums" title={t('disk.rowTitle', { size: fmtBytes(item.size), share })}>
                    {item.partial ? '~' : ''}{fmtBytes(item.size)}
                  </span>
                  {item.isDir ? (
                    <Icon name="chevron-right" size={13} className="shrink-0 text-muted-foreground/60" />
                  ) : (
                    <Button size="icon-sm" variant="ghost" onClick={() => api.sys.revealPath(item.path)} title={t('disk.reveal')} aria-label={t('disk.revealFileAria', { name: item.name })}>
                      <Icon name="external" size={13} />
                    </Button>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <TypeBreakdown path={scan?.path} budget={budgetMs} />
        <LargestFiles path={scan?.path} onDrill={(parent) => scanPath(parent)} budget={budgetMs} />
        <Duplicates path={scan?.path} budget={budgetMs} />
        <EmptyFolders path={scan?.path} budget={budgetMs} />
        <RecentFiles path={scan?.path} budget={budgetMs} />
        <SnapshotDiff scan={scan} />
      </div>

      <SystemEaters budget={budgetMs} />
      <UserTotals budget={budgetMs} />
      <HealthCard />
      <HowToRead />

      {busy && !scan ? (
        <Card>
          <CardContent className="grid gap-3">
            <div className="flex items-center gap-2 text-[12.5px] text-primary">
              <Icon name="loader" size={14} className="animate-spin" />
              {t('disk.measuring')}
            </div>
            <Skeleton className="h-[300px]" />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

/**
 * Six switches that change only how the scan is drawn (plus how long a pass may take). They are saved to
 * the profile, so the map opens the way you left it.
 */
function DiskToolbar({ view, setView, rows }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-muted/25 px-3 py-2 text-[12px] ring-1 ring-border/45" data-disk-toolbar>
      <Choice
        label={t('disk.vMode')}
        all={[...MODES]}
        value={view.mode}
        onPick={(mode) => setView({ diskMapMode: mode })}
        text={(mode) => t(`disk.mode_${mode}`)}
        data="mode"
      />
      <Choice
        label={t('disk.vColor')}
        all={[...COLORS]}
        value={view.colorBy}
        onPick={(colorBy) => setView({ diskColorBy: colorBy })}
        text={(color) => t(`disk.color_${color}`)}
        data="color"
      />
      <Choice
        label={t('disk.vSort')}
        all={[...SORTS]}
        value={view.sortBy}
        onPick={(sortBy) => setView({ diskSortBy: sortBy })}
        text={(sort) => t(`disk.sort_${sort}`)}
        data="sort"
      />
      <label className="flex items-center gap-2" data-disk-view-showfiles>
        <span className="text-muted-foreground">{t('disk.vFiles')}</span>
        <input
          type="checkbox"
          checked={view.showFiles}
          onChange={(event) => setView({ diskShowFiles: event.target.checked })}
          className="size-3.5 accent-[hsl(var(--primary))]"
        />
      </label>
      <label className="flex items-center gap-2" data-disk-view-min>
        <span className="text-muted-foreground">{t('disk.vMin')}</span>
        <input
          type="range"
          min={0}
          max={10}
          step={1}
          value={Math.min(10, view.minPercent)}
          onChange={(event) => setView({ diskMinPercent: Number(event.target.value) })}
          className="w-24"
          title={t('disk.vMinTip')}
        />
        <span className="w-8 tabular-nums">{view.minPercent}%</span>
      </label>
      <label className="flex items-center gap-2" data-disk-view-budget>
        <span className="text-muted-foreground">{t('disk.vBudget')}</span>
        <select
          value={view.budgetMs}
          onChange={(event) => setView({ diskBudgetMs: Number(event.target.value) })}
          className="rounded-md bg-background/70 px-1.5 py-1 text-[12px] ring-1 ring-border/60 outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          {BUDGETS.map((row) => <option key={row.ms} value={row.ms}>{t(row.key)}</option>)}
        </select>
      </label>
      <span className="ml-auto text-muted-foreground" data-disk-view-count>{t('disk.vShown', { count: rows })}</span>
    </div>
  );
}

function Choice({ label, all, value, onPick, text, data }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex items-center gap-0.5 rounded-lg bg-background/60 p-0.5 ring-1 ring-border/50" data-disk-view={data}>
        {all.map((option) => (
          <button
            key={option}
            type="button"
            data-disk-view-option={option}
            onClick={() => onPick(option)}
            className={cn(
              'rounded-md px-2 py-0.5 text-[11.5px] transition-colors',
              value === option ? 'bg-primary/15 text-primary font-medium' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )}
          >
            {text(option)}
          </button>
        ))}
      </span>
    </span>
  );
}

/** What the three modes are good at, and what “~” and “Diğer” actually promise. */
function HowToRead() {
  const t = useT();
  return (
    <Card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="info" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('disk.howTitle')}</CardTitle>
          <CardDescription>{t('disk.howDesc')}</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-2 text-[12px] leading-relaxed text-muted-foreground">
        <p>{t('disk.howP1')}</p>
        <p>
          {t('disk.howP3A')}
          <span className="font-mono text-[11px]"> Application Data </span> {t('disk.howP3B')}
        </p>
        <ul className="grid gap-1">
          <li><span className="font-medium text-foreground">{t('disk.mode_treemap')}</span> — {t('disk.howModeTreemap')}</li>
          <li><span className="font-medium text-foreground">{t('disk.mode_rings')}</span> — {t('disk.howModeRings')}</li>
          <li><span className="font-medium text-foreground">{t('disk.mode_bars')}</span> — {t('disk.howModeBars')}</li>
          <li><span className="font-medium text-foreground">{t('disk.color_cat')}</span> — {t('disk.howColorCat')}</li>
          <li><span className="font-medium text-foreground">{t('disk.color_age')}</span> — {t('disk.howColorAge')}</li>
        </ul>
        <p>
          {t('disk.howRestA')} <span className="text-warning">“{t('disk.restTileShort')}”</span> {t('disk.howRestB')} <span className="text-warning">~</span> {t('disk.howRestC')}
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Badge variant="default"><span className="size-2 rounded-sm bg-primary" /> {t('disk.dir')}</Badge>
          <Badge variant="info"><span className="size-2 rounded-sm bg-info" /> {t('disk.file')}</Badge>
          <Badge variant="warning">~ {t('disk.partialShort')}</Badge>
          <Badge variant="destructive"><Icon name="lock" size={11} /> {t('disk.hogLocked')}</Badge>
        </div>
      </CardContent>
    </Card>
  );
}
