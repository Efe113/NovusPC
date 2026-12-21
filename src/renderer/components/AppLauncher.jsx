import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useNovus } from '../lib/store';
import { useT } from '../lib/i18n';
import { localeTag } from '../lib/format';
import { cn } from '../lib/cn';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Input } from './ui/input';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Tooltip } from './ui/controls';
import { EmptyState, Skeleton } from './ui/misc';
import { BrandLogo, Icon, Monogram } from './icons';

const PAGE = 12;

/**
 * Uygulama & oyun başlatıcı (0.5.0). Lists Start Menu shortcuts and Steam titles
 * found by src/main/apps.js; the renderer only sends ids, never paths. Favourites
 * live in settings.launchFavorites so they survive restarts.
 */
export default function AppLauncher() {
  const t = useT();
  const { settings, setSettings } = useNovus();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const scan = useCallback(async (force = false) => {
    setLoading(true);
    const next = await api.apps.scan(force).catch(() => null);
    if (next) setData(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    scan(false);
  }, [scan]);

  const favorites = useMemo(() => settings.launchFavorites ?? [], [settings.launchFavorites]);
  const apps = useMemo(() => data?.apps ?? [], [data]);

  const filtered = useMemo(() => {
    const fold = (value) => String(value).toLocaleLowerCase(localeTag());
    const needle = fold(query.trim());
    const base = needle
      ? apps.filter((app) => fold(`${app.name} ${app.group} ${app.source}`).includes(needle))
      : apps;
    if (needle) return base;
    // Favourites first (in the order they were starred), then the alphabetical scan order.
    return [...base].sort((a, b) => {
      const fa = favorites.indexOf(a.id);
      const fb = favorites.indexOf(b.id);
      if (fa !== -1 || fb !== -1) return (fa === -1 ? 9999 : fa) - (fb === -1 ? 9999 : fb);
      return 0;
    });
  }, [apps, query, favorites]);

  const shown = query.trim() || expanded ? filtered.slice(0, 120) : filtered.slice(0, PAGE);

  const open = async (app) => {
    if (busyId) return;
    setBusyId(app.id);
    const res = await api.apps.open(app.id).catch((err) => ({ error: String(err?.message ?? err) }));
    if (res?.error) toast.error(res.error);
    else toast.success(t('apps.started', { name: app.name }));
    setBusyId(null);
  };

  const toggleFavorite = (app) => {
    const next = favorites.includes(app.id) ? favorites.filter((id) => id !== app.id) : [app.id, ...favorites];
    setSettings({ launchFavorites: next });
  };

  return (
    <Card data-app-launcher>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/25">
          <Icon name="blocks" size={16} />
        </span>
        <div>
          <CardTitle>{t('apps.title')}</CardTitle>
          <CardDescription>{t('apps.desc')}</CardDescription>
        </div>
        <CardAction className="flex items-center gap-2">
          {data ? (
            <Badge variant="muted" data-app-count>
              {t('apps.count', { count: data.total })}{data.steamCount ? ` ${t('apps.steamCount', { count: data.steamCount })}` : ''}
            </Badge>
          ) : null}
          <Input
            data-app-search
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('apps.search')}
            className="h-8 w-36 text-[12.5px] sm:w-48"
          />
          <Button size="sm" variant="surface" onClick={() => scan(true)} disabled={loading} data-app-rescan>
            <Icon name={loading ? 'loader' : 'scan'} size={14} className={loading ? 'animate-spin' : ''} />
            {t('apps.rescan')}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-3">
        {loading && !data ? (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {[0, 1, 2, 3, 4, 5].map((index) => <Skeleton key={index} className="h-[58px]" />)}
          </div>
        ) : shown.length ? (
          <>
            <motion.div
              initial="hidden"
              animate="shown"
              variants={{ shown: { transition: { staggerChildren: 0.015 } } }}
              className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
              data-app-grid
            >
              {shown.map((app) => {
                const fav = favorites.includes(app.id);
                return (
                  <motion.div
                    key={app.id}
                    variants={{ hidden: { opacity: 0, y: 6 }, shown: { opacity: 1, y: 0 } }}
                    className="group relative flex min-w-0 items-center gap-2 rounded-xl bg-muted/30 p-2 pr-1 ring-1 ring-border/50 transition-colors hover:bg-muted/50 hover:ring-border"
                  >
                    <button
                      type="button"
                      data-app-id={app.id}
                      data-app-name={app.name}
                      onClick={() => open(app)}
                      disabled={busyId === app.id}
                      title={`${app.name}\n${app.source === 'steam' ? t('apps.steamGame') : app.group}`}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                    >
                      {app.source === 'steam' ? <BrandLogo slug="steam" size={32} /> : <Monogram text={app.name} seed={app.id} size={32} />}
                      <span className="min-w-0 leading-tight">
                        <span className="block truncate text-[12.5px] font-medium">{app.name}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
                          <span className={cn('rounded px-1 py-px ring-1', app.source === 'steam' ? 'bg-info/15 text-info ring-info/25' : 'bg-muted/60 ring-border/60')}>
                            {app.source === 'steam' ? 'Steam' : t('apps.sourceStart')}
                          </span>
                          <span className="truncate">{app.group}</span>
                        </span>
                      </span>
                      <Icon name={busyId === app.id ? 'loader' : 'play'} size={13} className={cn('ml-auto shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-80', busyId === app.id && 'animate-spin opacity-80')} />
                    </button>
                    <Tooltip content={fav ? t('apps.favRemove') : t('apps.favAdd')}>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        data-app-fav={app.id}
                        aria-pressed={fav}
                        aria-label={fav ? t('apps.favAriaRemove', { name: app.name }) : t('apps.favAriaAdd', { name: app.name })}
                        onClick={() => toggleFavorite(app)}
                        className={cn('shrink-0', fav && 'text-warning hover:text-warning')}
                      >
                        <Icon name="star" size={14} className={fav ? 'fill-current' : ''} />
                      </Button>
                    </Tooltip>
                  </motion.div>
                );
              })}
            </motion.div>
            {!query.trim() && filtered.length > shown.length ? (
              <Button size="sm" variant="ghost" className="w-full" onClick={() => setExpanded((value) => !value)} data-app-more>
                <Icon name={expanded ? 'chevron-down' : 'list'} size={14} className={expanded ? 'rotate-180 transition-transform' : ''} />
                {expanded ? t('apps.collapse') : t('apps.showAll', { count: filtered.length })}
              </Button>
            ) : null}
          </>
        ) : (
          <EmptyState
            icon="blocks"
            title={query.trim() ? t('apps.noMatch') : t('apps.none')}
            hint={query.trim() ? t('apps.noMatchHint') : t('apps.noneHint')}
            action={<Button size="sm" variant="soft" onClick={() => scan(true)}><Icon name="scan" size={14} /> {t('apps.rescan')}</Button>}
          />
        )}
        <p className="text-[11px] leading-4 text-muted-foreground/80">
          {data?.steamFound === false ? `${t('apps.noSteam')} ` : ''}
          {t('apps.footer', { count: favorites.length })}
        </p>
      </CardContent>
    </Card>
  );
}
