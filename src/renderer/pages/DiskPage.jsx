import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useT } from '../lib/i18n';
import { fmtBytes, fmtDecimal, localeTag, pct } from '../lib/format';
import { squarify } from '../lib/treemap';
import { cn } from '../lib/cn';
import { Icon } from '../components/icons';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Skeleton } from '../components/ui/misc';

const MAP_LIMIT = 36;
const LIST_LIMIT = 10;

/**
 * Disk alanı haritası (0.6.0): pick a drive or a folder, see a treemap of its
 * largest children and a ranked list; click any folder to drill in. Every scan is
 * read-only and budgeted (src/main/disk.js), so a huge drive answers "where is the
 * space going?" in seconds and flags what it could not finish (`partial`).
 */
export default function DiskPage() {
  const t = useT();
  const [drives, setDrives] = useState(null);
  const [scan, setScan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestRef = useRef(0);

  const loadDrives = useCallback(async () => {
    const rows = await api.disk.drives().catch(() => []);
    setDrives(Array.isArray(rows) ? rows : []);
  }, []);

  useEffect(() => {
    loadDrives();
  }, [loadDrives]);

  const scanPath = useCallback(async (target) => {
    if (!target) return;
    const ticket = (requestRef.current += 1);
    setBusy(true);
    setError('');
    const res = await api.disk.scan(target).catch((err) => ({ error: String(err?.message ?? err) }));
    if (ticket !== requestRef.current) return;
    setBusy(false);
    if (res?.error) {
      setError(res.error);
      toast.error(res.error);
      return;
    }
    setScan(res);
  }, []);

  const pickFolder = async () => {
    const picked = await api.disk.pick().catch(() => null);
    if (picked) scanPath(picked);
  };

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

  const children = scan?.children ?? [];
  const topRow = children[0];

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
                const active = Boolean(scan?.path?.toUpperCase().startsWith(drive.letter));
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

      <HealthCard />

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

      {scan ? (
        <>
          <Card data-disk-result>
            <CardHeader>
              <div className="flex min-w-0 items-center gap-1.5">
                <Icon name="folder" size={15} className="shrink-0 text-primary" />
                <nav className="flex min-w-0 flex-wrap items-center gap-1 text-[12.5px]" aria-label={t('disk.pathAria')}>
                  {crumbParts.map((crumb, index) => (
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
                  ))}
                </nav>
              </div>
              <CardAction className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" variant="ghost" onClick={() => scan.parent && scanPath(scan.parent)} disabled={busy || !scan.parent} data-disk-up>
                  <Icon name="arrow-up" size={14} />
                  {t('disk.up')}
                </Button>
                <Button size="sm" variant="surface" onClick={() => api.sys.revealPath(scan.path)} title={t('disk.reveal')}>
                  <Icon name="external" size={14} />
                  {t('disk.showFolder')}
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-3">
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
                <Badge variant="default" data-disk-total>{fmtBytes(scan.total)}</Badge>
                <span data-disk-count>{t('disk.itemsFiles', { items: scan.children.length, files: scan.files.toLocaleString(localeTag()) })}</span>
                <span className="opacity-50">·</span>
                <span>{fmtDecimal(scan.durationMs / 1000)} {t('time.unitSecond')}</span>
                {scan.truncated ? (
                  <Badge variant="warning" data-disk-partial title={t('disk.partialTip')}>
                    <Icon name="triangle-alert" size={12} />
                    {t('disk.partial')}
                  </Badge>
                ) : null}
                {busy ? (
                  <span className="ml-auto inline-flex items-center gap-1.5 text-primary" data-disk-scanning>
                    <Icon name="loader" size={13} className="animate-spin" />
                    {t('disk.scanning')}
                  </span>
                ) : null}
              </div>
              <div className={cn('relative transition-opacity', busy && 'pointer-events-none opacity-50')}>
                <DiskTreemap items={children} onDrill={(item) => item.isDir && scanPath(item.path)} />
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <Card data-disk-list>
              <CardHeader>
                <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
                  <Icon name="flame" size={15} />
                </span>
                <div className="min-w-0">
                  <CardTitle>{t('disk.largest')}</CardTitle>
                  <CardDescription>{t('disk.largestDesc')}</CardDescription>
                </div>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-1.5">
                {!children.length ? (
                  <p className="text-[12.5px] text-muted-foreground">{t('disk.emptyFolder')}</p>
                ) : (
                  children.slice(0, LIST_LIMIT).map((item, index) => {
                    const share = pct(item.size, scan.total);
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
                              style={{ width: `${Math.max(2, pct(item.size, topRow?.size || scan.total))}%` }}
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
                  })
                )}
              </CardContent>
            </Card>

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
                <p>
                  {t('disk.howP1')}
                </p>
                <p>
                  <span className="text-foreground">“{t('disk.restTileShort')}”</span> {t('disk.howP2A')} {MAP_LIMIT} {t('disk.howP2B')}
                  <span className="text-warning"> ~ </span> {t('disk.howP2C')}
                </p>
                <p>
                  {t('disk.howP3A')}
                  <span className="font-mono text-[11px]"> Application Data </span> {t('disk.howP3B')}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Badge variant="default"><span className="size-2 rounded-sm bg-primary" /> {t('disk.dir')}</Badge>
                  <Badge variant="info"><span className="size-2 rounded-sm bg-info" /> {t('disk.file')}</Badge>
                  <Badge variant="warning">~ {t('disk.partialShort')}</Badge>
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}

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

const TONE_BADGE = { success: 'success', warning: 'warning', destructive: 'default', muted: 'muted', info: 'info' };

/**
 * Donanım sağlığı (0.7.0): battery wear (design vs full-charge capacity), per-disk
 * status/media type and the TRIM (DisableDeleteNotify) flag. Read-only CIM queries in
 * src/main/health.js; a desktop without a battery simply shows the disk + TRIM section.
 */
function HealthCard() {
  const t = useT();
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await api.disk.health().catch((err) => ({ error: String(err?.message ?? err) }));
    setHealth(res);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const disks = health?.disks ?? [];
  return (
    <Card data-health-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="activity" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('health.title')}</CardTitle>
          <CardDescription>{t('health.desc')}</CardDescription>
        </div>
        <CardAction>
          <Button size="icon-sm" variant="ghost" onClick={load} disabled={loading} aria-label={t('health.refreshAria')} data-health-refresh>
            <Icon name={loading ? 'loader' : 'refresh'} size={14} className={loading ? 'animate-spin' : ''} />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-2">
        {!health ? (
          <Skeleton className="h-20" />
        ) : health.error ? (
          <p className="text-[12.5px] text-muted-foreground">{health.error}</p>
        ) : (
          <>
            {health.hasBattery ? (
              <div className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2.5 ring-1 ring-border/45">
                <Icon name={health.charging ? 'battery-charging' : 'battery'} size={18} className="text-muted-foreground" />
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="flex items-center gap-1.5 text-[12.5px]">
                    <span className="font-medium">{t('health.battery')}</span>
                    <span className="text-muted-foreground">{t('health.percentOf', { percent: health.percent })} · {health.statusLabel}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-background/70 ring-1 ring-border/40">
                    <div className={cn('h-full rounded-full', health.tone === 'destructive' ? 'bg-destructive' : health.tone === 'warning' ? 'bg-warning' : 'bg-primary')} style={{ width: `${Math.max(3, 100 - (health.wear ?? 0))}%` }} />
                  </div>
                </div>
                <Badge variant={TONE_BADGE[health.tone] ?? 'muted'} data-health-wear>{t('health.wear', { percent: health.wear, grade: health.grade })}</Badge>
              </div>
            ) : null}
            <div className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2.5 ring-1 ring-border/45">
              <Icon name="zap" size={18} className="text-muted-foreground" />
              <div className="min-w-0 flex-1 leading-tight">
                <div className="text-[12.5px] font-medium">{t('health.trimTitle')}</div>
                <div className="text-[11.5px] text-muted-foreground">{health.trim ? t('health.trimOn') : t('health.trimOff')}</div>
              </div>
              <Badge variant={health.trim ? 'success' : 'warning'} data-health-trim>{health.trim ? t('health.on') : t('health.off')}</Badge>
            </div>
            {disks.length ? (
              <div className="grid gap-1.5">
                {disks.map((disk, index) => (
                  <div key={`${disk.model}-${index}`} className="flex items-center gap-3 rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/45">
                    <Icon name="disk" size={16} className="text-muted-foreground" />
                    <div className="min-w-0 flex-1 leading-tight">
                      <span className="block truncate text-[12.5px]" title={disk.model}>{disk.model || t('health.disk')}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">{disk.media} · {fmtBytes(disk.size)}</span>
                    </div>
                    <Badge variant={TONE_BADGE[disk.tone] ?? 'muted'} data-health-disk>{disk.health}</Badge>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The treemap itself: top items plus one aggregated “Diğer” tile. Layout runs in a
 * virtual 1000×340 box and tiles are placed in % so the map scales with the card
 * (a scrollbar appearing or a window resize can never push tiles out of bounds).
 */
const MAP_W = 1000;
const MAP_H = 340;

function DiskTreemap({ items, onDrill }) {
  const t = useT();
  const tiles = useMemo(() => {
    const sized = items.filter((item) => item.size > 0);
    if (!sized.length) return [];
    const head = sized.slice(0, MAP_LIMIT);
    const rest = sized.slice(MAP_LIMIT);
    const entries = head.map((item) => ({ key: item.path, name: item.name, value: item.size, isDir: item.isDir, partial: item.partial, path: item.path }));
    if (rest.length) {
      entries.push({
        key: '__rest__',
        name: `${t('disk.restTile')} (${rest.length})`,
        value: rest.reduce((sum, item) => sum + item.size, 0),
        isDir: false,
        partial: rest.some((item) => item.partial),
        path: '',
        rest: true,
      });
    }
    return squarify(entries, MAP_W, MAP_H);
  }, [items, t]);

  return (
    <div className="relative h-[340px] w-full overflow-hidden rounded-xl bg-background/50 ring-1 ring-border/50" data-disk-map>
      {!tiles.length ? (
        <div className="grid h-full place-items-center text-[12.5px] text-muted-foreground">{t('disk.mapEmpty')}</div>
      ) : (
        tiles.map((tile, index) => {
          const hue = (index * 53 + 205) % 360;
          const showSize = tile.w >= 86 && tile.h >= 38;
          const showName = tile.h >= 20 && tile.w >= 30;
          const style = {
            left: `${(tile.x / MAP_W) * 100}%`,
            top: `${(tile.y / MAP_H) * 100}%`,
            // max(0.5px, …): a negative calc() width is invalid CSS and would fall back
            // to auto (shrink-to-fit content), pushing tiny tiles out of the map.
            width: `max(0.5px, calc(${(tile.w / MAP_W) * 100}% - 1.5px))`,
            height: `max(0.5px, calc(${(tile.h / MAP_H) * 100}% - 1.5px))`,
            backgroundColor: `hsl(${hue} 52% 40% / 0.62)`,
            borderColor: `hsl(${hue} 68% 66% / 0.38)`,
          };
          const label = (
            <>
              {showName ? <span className="block truncate text-[11.5px] font-medium leading-tight text-white/95">{tile.rest ? tile.name : `${tile.partial ? '~' : ''}${tile.name}`}</span> : null}
              {showSize ? <span className="mt-0.5 block truncate text-[10.5px] tabular-nums leading-tight text-white/70">{fmtBytes(tile.value)}</span> : null}
            </>
          );
          // Padding and border only on labelled tiles: a border-box box can never be
          // thinner than its own padding + border, which would inflate slivers.
          const surface = cn('absolute overflow-hidden rounded-md', showName ? 'border px-1.5 py-1' : 'border-0 p-0');
          return tile.isDir ? (
            <button
              key={tile.key}
              type="button"
              data-disk-tile={tile.name}
              data-disk-tile-value={tile.value}
              title={`${tile.name} · ${fmtBytes(tile.value)}${tile.partial ? ` (${t('disk.partialShort')})` : ''}${tile.isDir ? ` — ${t('disk.drillInto')}` : ''}`}
              onClick={() => onDrill?.(tile)}
              style={style}
              className={cn(surface, 'text-left transition-[filter] hover:z-10 hover:brightness-125 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70')}
            >
              {label}
            </button>
          ) : (
            <div
              key={tile.key}
              data-disk-tile={tile.name}
              data-disk-tile-value={tile.value}
              title={`${tile.name} · ${fmtBytes(tile.value)}${tile.partial ? ` (${t('disk.partialShort')})` : ''}`}
              style={style}
              className={surface}
            >
              {label}
            </div>
          );
        })
      )}
    </div>
  );
}
