import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useT } from '../lib/i18n';
import { localeTag } from '../lib/format';
import { cn } from '../lib/cn';
import { Icon } from './icons';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Input } from './ui/input';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { EmptyState, Skeleton } from './ui/misc';

/**
 * Games library (0.7.0): the Start Menu + registry + Steam scan (src/main/apps.js)
 * filtered down to titles that look like games, so launching a game and opening its
 * profile are one click apart. Read-only scan; launching reuses the same id contract as
 * the app launcher. A "Profil" button jumps to Boost → GameProfiles for that title.
 */
export default function GamesLibrary({ onMakeProfile }) {
  const t = useT();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const res = await api.apps.games().catch((err) => ({ error: String(err?.message ?? err) }));
    if (res?.error) toast.error(res.error);
    setData(res);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const games = useMemo(() => {
    const rows = data?.games ?? [];
    const fold = (value) => String(value).toLocaleLowerCase(localeTag());
    const needle = fold(query.trim());
    if (!needle) return rows;
    return rows.filter((game) => fold(`${game.name} ${game.group ?? ''}`).includes(needle));
  }, [data, query]);

  const open = async (game) => {
    const res = await api.apps.open(game.id).catch((err) => ({ error: String(err?.message ?? err) }));
    if (res?.error) toast.error(res.error);
    else toast.success(t('games.starting', { name: game.name }));
  };

  return (
    <Card data-games-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="gamepad" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('games.title')}</CardTitle>
          <CardDescription>
            {data ? `${t('games.detected', { count: data.total })}${data.steamFound ? ` ${t('games.withSteam')}` : ''}` : t('games.scanning')}
          </CardDescription>
        </div>
        <CardAction className="flex items-center gap-1.5">
          <div className="relative w-[150px]">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">
              <Icon name="search" size={13} />
            </span>
            <Input data-games-search value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('games.searchPlaceholder')} className="h-8 pl-8 text-[12.5px]" />
          </div>
          <Button size="icon-sm" variant="ghost" onClick={load} disabled={loading} aria-label={t('games.refreshAria')} data-games-refresh>
            <Icon name={loading ? 'loader' : 'refresh'} size={14} className={loading ? 'animate-spin' : ''} />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-1.5">
        {loading && !data ? (
          <Skeleton className="h-24" />
        ) : !games.length ? (
          <EmptyState icon="gamepad" title={query ? t('games.noMatch') : t('games.none')} hint={query ? t('games.noMatchHint') : t('games.noneHint')} />
        ) : (
          <div className="scrollbar-thin max-h-[320px] overflow-y-auto">
            {games.slice(0, 120).map((game) => (
              <div
                key={game.id}
                data-game-row={game.id}
                className="flex min-w-0 items-center gap-2.5 rounded-lg bg-muted/25 px-2.5 py-2 ring-1 ring-border/45"
              >
                <span className={cn('grid size-7 shrink-0 place-items-center rounded-lg ring-1 ring-border/50', game.source === 'steam' ? 'bg-primary/12 text-primary' : 'bg-background/60 text-muted-foreground')}>
                  <Icon name={game.source === 'steam' ? 'disc' : 'gamepad'} size={14} />
                </span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-[12.5px]" title={game.name}>{game.name}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{game.group || (game.source === 'steam' ? 'Steam' : t('games.installedApp'))}</span>
                </span>
                <Button size="sm" variant="ghost" onClick={() => onMakeProfile?.(game)} data-game-profile={game.id}>
                  <Icon name="shield" size={13} />
                  {t('games.profile')}
                </Button>
                <Button size="sm" variant="surface" onClick={() => open(game)} data-game-open={game.id}>
                  <Icon name="play" size={13} />
                  {t('games.launch')}
                </Button>
              </div>
            ))}
          </div>
        )}
        {!loading && games.length > 120 ? <Badge variant="muted">{t('games.limited', { shown: 120, total: games.length })}</Badge> : null}
      </CardContent>
    </Card>
  );
}
