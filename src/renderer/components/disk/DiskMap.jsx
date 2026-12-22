import { useMemo } from 'react';
import { squarify } from '../../lib/treemap';
import { fmtBytes, fmtDecimal, localeTag, pct } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { cn } from '../../lib/cn';
import { Icon } from '../icons';

/**
 * The disk map, drawn three ways from one scan (1.1.0, madde 10).
 *
 * `treemap` keeps the squarified rectangles: fastest way to see "one box owns the drive".
 * `rings` answers the other question — how small is the biggest folder next to the rest — which a
 * rectangle can hide because its area grows quadratically. `bars` gives exact, comparable lengths for
 * people who want to read numbers instead of shapes.
 *
 * All three run in a fixed 1000×340 virtual box and are placed in percentages, so a scrollbar or a
 * window resize can never push a tile outside the card. Colour is a separate axis (`index` | `cat` |
 * `age`) so the same picture can be read by rank, by file type, or by how stale something is.
 */
const MAP_W = 1000;
const MAP_H = 340;
const MAP_LIMIT = 36;

/** One fixed hue per category, so "video is this purple" means the same thing in every folder. */
export const CAT_HUE = {
  video: 268, audio: 168, image: 42, archive: 18, program: 212,
  document: 196, code: 96, font: 322, log: 8, other: 246, dir: 205,
};

/** Fresh → stale: 30 days is green, a year ago is already orange. */
export function ageHue(mtimeMs) {
  const days = mtimeMs ? (Date.now() - Number(mtimeMs)) / 86_400_000 : 9999;
  if (days <= 7) return 140;
  if (days <= 30) return 105;
  if (days <= 120) return 66;
  if (days <= 365) return 36;
  return 12;
}

export function tileHue(item, colorBy, index) {
  if (colorBy === 'cat') return CAT_HUE[item.isDir ? 'dir' : (item.cat || 'other')] ?? 205;
  if (colorBy === 'age') return ageHue(item.mtimeMs);
  return (index * 53 + 205) % 360;
}

const tone = (hue) => ({
  backgroundColor: `hsl(${hue} 52% 40% / 0.62)`,
  borderColor: `hsl(${hue} 68% 66% / 0.38)`,
});

/** Rank / size / age / type ordering. `size` is what the old page always showed. */
export function sortChildren(rows, sortBy) {
  const list = [...rows];
  if (sortBy === 'name') return list.sort((a, b) => a.name.localeCompare(b.name, localeTag()));
  if (sortBy === 'age') return list.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));
  if (sortBy === 'type') {
    const rank = (item) => Object.keys(CAT_HUE).indexOf(item.isDir ? 'dir' : (item.cat || 'other'));
    return list.sort((a, b) => rank(a) - rank(b) || b.size - a.size);
  }
  return list.sort((a, b) => b.size - a.size);
}

export default function DiskMap({ items, total, mode = 'treemap', colorBy = 'index', sortBy = 'size', minPercent = 0, onDrill }) {
  const t = useT();
  const sized = useMemo(() => {
    const measured = (items ?? []).filter((item) => Number(item.size) > 0);
    const floor = (Number(minPercent) || 0) / 100 * (Number(total) || 0);
    const kept = floor > 0 ? measured.filter((item) => item.size >= floor) : measured;
    return sortChildren(kept, sortBy);
  }, [items, total, minPercent, sortBy]);

  if (!sized.length) {
    return (
      <div className="grid h-[340px] w-full place-items-center rounded-xl bg-background/50 px-6 text-center text-[12.5px] text-muted-foreground ring-1 ring-border/50" data-disk-map data-disk-map-mode={mode}>
        {t('disk.mapEmpty')}
      </div>
    );
  }

  if (mode === 'rings') return <DiskRings rows={sized} total={total} colorBy={colorBy} onDrill={onDrill} />;
  if (mode === 'bars') return <DiskBars rows={sized} total={total} colorBy={colorBy} onDrill={onDrill} />;
  return <DiskTreemap rows={sized} total={total} colorBy={colorBy} onDrill={onDrill} />;
}

/** Squarified rectangles + one aggregated “Diğer” tile, exactly as the map has always been drawn. */
function DiskTreemap({ rows, total, colorBy, onDrill }) {
  const t = useT();
  const tiles = useMemo(() => {
    const head = rows.slice(0, MAP_LIMIT);
    const rest = rows.slice(MAP_LIMIT);
    const entries = head.map((item) => ({
      key: item.path, name: item.name, value: item.size, isDir: item.isDir, partial: item.partial,
      cat: item.cat, mtimeMs: item.mtimeMs, path: item.path,
    }));
    if (rest.length) {
      entries.push({
        key: '__rest__',
        name: `${t('disk.restTile')} (${rest.length})`,
        value: rest.reduce((sum, item) => sum + item.size, 0),
        isDir: false,
        partial: rest.some((item) => item.partial),
        cat: 'other',
        mtimeMs: 0,
        path: '',
        rest: true,
      });
    }
    return squarify(entries, MAP_W, MAP_H);
  }, [rows, t]);

  return (
    <div className="relative h-[340px] w-full overflow-hidden rounded-xl bg-background/50 ring-1 ring-border/50" data-disk-map data-disk-map-mode="treemap">
      {tiles.map((tile, index) => {
        const showSize = tile.w >= 86 && tile.h >= 38;
        const showName = tile.h >= 20 && tile.w >= 30;
        const style = {
          left: `${(tile.x / MAP_W) * 100}%`,
          top: `${(tile.y / MAP_H) * 100}%`,
          // max(0.5px, …): a negative calc() width is invalid CSS and would fall back
          // to auto (shrink-to-fit content), pushing tiny tiles out of the map.
          width: `max(0.5px, calc(${(tile.w / MAP_W) * 100}% - 1.5px))`,
          height: `max(0.5px, calc(${(tile.h / MAP_H) * 100}% - 1.5px))`,
          ...tone(tileHue(tile, colorBy, index)),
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
        const title = `${tile.name} · ${fmtBytes(tile.value)} · %{pct(tile.value, total)}${tile.partial ? ` (${t('disk.partialShort')})` : ''}${tile.isDir ? ` — ${t('disk.drillInto')}` : ''}`;
        return tile.isDir ? (
          <button
            key={tile.key}
            type="button"
            data-disk-tile={tile.name}
            data-disk-tile-value={tile.value}
            title={title}
            onClick={() => onDrill?.(tile)}
            style={style}
            className={cn(surface, 'text-left transition-[filter] hover:z-10 hover:brightness-125 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70')}
          >
            {label}
          </button>
        ) : (
          <div key={tile.key} data-disk-tile={tile.name} data-disk-tile-value={tile.value} title={title} style={style} className={surface}>
            {label}
          </div>
        );
      })}
    </div>
  );
}

/**
 * One ring, one segment per folder. A slice that is 2 % of the disk looks like 2 % of the circle here,
 * which the rectangle view cannot say honestly — that is the whole reason this mode exists.
 */
function DiskRings({ rows, total, colorBy, onDrill }) {
  const t = useT();
  const C = 170;
  const segs = useMemo(() => {
    const sum = rows.reduce((acc, item) => acc + item.size, 0) || 1;
    /* Under ~3 px of outer arc the two endpoints land on the same pixel, so the path is a dot:
       invisible, unhoverable and a hole in the donut. Those bytes belong in the “Diğer” tile, which
       still states their share in the legend, instead of pretending to be a readable slice. */
    const thin = (bytes) => (bytes / sum) * Math.PI * 2 * 150 < 3;
    const kept = [];
    let restBytes = 0;
    let folded = 0;
    for (const item of rows) {
      if (kept.length < MAP_LIMIT && !thin(item.size)) kept.push(item);
      else {
        restBytes += item.size;
        folded += 1;
      }
    }
    const list = folded > 0 && !thin(restBytes)
      ? [...kept, { key: '__rest__', name: `${t('disk.restTile')} (${folded})`, size: restBytes, isDir: false, partial: true, path: '', rest: true }]
      : kept;
    const drawn = list.reduce((acc, item) => acc + item.size, 0) || 1;
    let angle = -Math.PI / 2;
    return list.map((item, index) => {
      const sweep = (item.size / drawn) * Math.PI * 2;
      const seg = { ...item, a0: angle, a1: angle + sweep, index };
      angle += sweep;
      return seg;
    });
  }, [rows, t]);

  const point = (r, a) => `${C + r * Math.cos(a)} ${C + r * Math.sin(a)}`;
  const d = (a0, a1) => {
    const large = a1 - a0 > Math.PI ? 1 : 0;
    /* A single folder that is 100 % of the ring would make the arc endpoints identical, which draws
       nothing; a hair of slack keeps the donut closed instead of empty. */
    const end = a1 - a0 >= Math.PI * 2 - 0.0001 ? a0 + Math.PI * 2 - 0.001 : a1;
    return `M${point(150, a0)}A150 150 0 ${large} 1 ${point(150, end)}L${point(96, end)}A96 96 0 ${large} 0 ${point(96, a0)}Z`;
  };

  return (
    <div className="relative grid h-[340px] w-full grid-cols-[minmax(0,1fr)_minmax(0,190px)] items-center gap-2 overflow-hidden rounded-xl bg-background/50 px-2 ring-1 ring-border/50" data-disk-map data-disk-map-mode="rings">
      <svg viewBox="0 0 340 340" className="h-[326px] w-full" role="img" aria-label={t('disk.modeRings')}>
        {segs.map((seg) => (
          <path
            key={seg.path || seg.name}
            data-disk-tile={seg.name}
            data-disk-tile-value={seg.size}
            d={d(seg.a0, seg.a1)}
            fill={`hsl(${tileHue(seg, colorBy, seg.index)} 56% 46% / 0.8)`}
            stroke="hsl(var(--card))"
            strokeWidth="1.5"
            onClick={() => seg.isDir && onDrill?.(seg)}
            className={cn(seg.isDir ? 'cursor-pointer transition-opacity hover:opacity-80' : 'cursor-default')}
          >
            <title>{`${seg.name} · ${fmtBytes(seg.size)} · %{pct(seg.size, total)}`}</title>
          </path>
        ))}
        <text x={C} y={C - 8} textAnchor="middle" className="fill-foreground text-[26px] font-semibold tabular-nums">{fmtBytes(total)}</text>
        <text x={C} y={C + 16} textAnchor="middle" className="fill-muted-foreground text-[13px]">{t('disk.ringsCenter')}</text>
      </svg>
      <ul className="grid max-h-[320px] min-w-0 gap-1 overflow-hidden text-[11.5px]">
        {segs.slice(0, 9).map((seg) => (
          <li key={`lg-${seg.path || seg.name}`} className="flex min-w-0 items-center gap-1.5">
            <span className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: `hsl(${tileHue(seg, colorBy, seg.index)} 56% 46%)` }} />
            <span className="min-w-0 flex-1 truncate" title={`${seg.name} · ${fmtBytes(seg.size)}`}>{seg.name}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{pct(seg.size, total)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Exact lengths, no area maths: the row a folder is worth, scaled against the biggest one. */
function DiskBars({ rows, total, colorBy, onDrill }) {
  const t = useT();
  const head = rows.slice(0, 24);
  const top = head[0]?.size || 1;
  return (
    <div className="grid h-[340px] w-full content-start gap-1.5 overflow-y-auto rounded-xl bg-background/50 p-2 ring-1 ring-border/50" data-disk-map data-disk-map-mode="bars">
      {head.map((item, index) => {
        const hue = tileHue(item, colorBy, index);
        const row = (
          <>
            <span className="w-4 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground/70">{index + 1}</span>
            <Icon name={item.isDir ? 'folder' : 'file-text'} size={13} className={cn('shrink-0', item.isDir ? 'text-primary' : 'text-muted-foreground')} />
            <span className="w-[min(38%,160px)] shrink-0 truncate text-[12px]" title={item.path}>{item.partial ? '~' : ''}{item.name}</span>
            <span className="min-w-0 flex-1">
              <span className="block h-3 overflow-hidden rounded-md bg-background/70 ring-1 ring-border/40">
                <span className="block h-full rounded-md" style={{ width: `${Math.max(1.5, (item.size / top) * 100)}%`, ...tone(hue) }} />
              </span>
            </span>
            <span className="w-[76px] shrink-0 text-right text-[11.5px] tabular-nums">{fmtBytes(item.size)}</span>
            <span className="hidden w-11 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground sm:block">{fmtDecimal(pct(item.size, total))}%</span>
          </>
        );
        return item.isDir ? (
          <button key={item.path} type="button" data-disk-tile={item.name} data-disk-tile-value={item.size} onClick={() => onDrill?.(item)} title={`${item.name} — ${t('disk.drillInto')}`} className="flex min-w-0 items-center gap-2 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
            {row}
          </button>
        ) : (
          <div key={item.path} data-disk-tile={item.name} data-disk-tile-value={item.size} className="flex min-w-0 items-center gap-2 px-1 py-0.5">
            {row}
          </div>
        );
      })}
    </div>
  );
}
