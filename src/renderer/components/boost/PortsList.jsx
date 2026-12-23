import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useNovus } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { fmtCount, localeTag } from '../../lib/format';
import { Icon } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Tooltip } from '../ui/controls';
import { Dialog, DialogBody, DialogContent } from '../ui/dialog';
import { Select } from '../ui/select';
import { EmptyState, Skeleton } from '../ui/misc';

const PAGE = 14;
const FILTERS = ['all', 'listen', 'established'];

/**
 * Ports and open connections viewer (1.3.0).
 *
 * Rows are read-only snapshots from src/main/ports.js: listening and established TCP endpoints
 * plus UDP listeners, each with the owning process. Closing a row sends only the PID and
 * `confirm: true` to the same `procs.kill` gate the process manager uses, so critical Windows
 * processes, system PIDs and Novus itself stay protected in one place. Every row is re-read
 * after a kill because one process can hold several sockets.
 */
export default function PortsList() {
  const t = useT();
  const { refreshStats } = useNovus();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [limit, setLimit] = useState(PAGE);
  const [confirmRow, setConfirmRow] = useState(null);
  const [killing, setKilling] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const next = await api.ports.list().catch(() => null);
    if (next) setData(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filterOptions = useMemo(() => [
    { value: 'all', label: t('ports.filterAll') },
    { value: 'listen', label: t('ports.filterListen') },
    { value: 'established', label: t('ports.filterEstablished') },
  ], [t]);

  const rows = data?.rows ?? [];
  const filtered = useMemo(() => {
    const tag = localeTag();
    const needle = query.trim().toLocaleLowerCase(tag);
    return rows.filter((row) => {
      if (filter !== 'all' && row.state !== filter) return false;
      if (!needle) return true;
      const hay = `${row.proto} ${row.local} ${row.port} ${row.remote} ${row.rport} ${row.name} ${row.pid}`.toLocaleLowerCase(tag);
      return hay.includes(needle);
    });
  }, [rows, query, filter]);
  const shown = filtered.slice(0, limit);

  const critical = useMemo(() => new Set((data?.critical ?? []).map((name) => String(name).toLowerCase())), [data]);
  const procName = (row) => row.name || t('ports.unknownProcess');
  const canKill = (row) => row.pid > 4 && row.pid !== data?.ownPid && !(row.name && critical.has(row.name.toLowerCase()));

  const kill = async () => {
    if (!confirmRow || killing) return;
    setKilling(true);
    const target = confirmRow;
    const res = await api.procs.kill(target.pid, true).catch((err) => ({ error: String(err?.message ?? err) }));
    setKilling(false);
    setConfirmRow(null);
    if (res?.error) {
      toast.error(res.error);
    } else {
      toast.success(t('ports.killedToast', { name: res.name || procName(target) }));
      refreshStats?.();
    }
    load();
  };

  return (
    <Card data-ports-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="plug" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('ports.title')}</CardTitle>
          <CardDescription>{t('ports.desc')}</CardDescription>
        </div>
        <CardAction className="flex items-center gap-2">
          <Input
            data-ports-search
            value={query}
            onChange={(event) => { setQuery(event.target.value); setLimit(PAGE); }}
            placeholder={t('ports.searchPlaceholder')}
            className="h-8 w-36 text-[12.5px] sm:w-44"
          />
          <Button size="sm" variant="surface" onClick={load} disabled={loading} data-ports-refresh>
            <Icon name={loading ? 'loader' : 'refresh'} size={14} className={loading ? 'animate-spin' : ''} />
            {t('ports.refresh')}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-2">
        {!data ? (
          <div className="grid gap-1.5">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : data.error && !rows.length ? (
          <p className="text-[12.5px] text-destructive" data-ports-error>{data.error}</p>
        ) : shown.length ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                marker="ports-filter"
                ariaLabel={t('ports.filterAria')}
                triggerTitle={t('ports.filterAria')}
                triggerIcon="plug"
                value={filter}
                onChange={(value) => { setFilter(FILTERS.includes(value) ? value : 'all'); setLimit(PAGE); }}
                options={filterOptions}
                width="trigger"
                className="h-8 min-w-[160px] px-2 text-[12px]"
              />
              <Badge variant="muted" data-ports-count className="tabular-nums">
                {t('ports.count', { count: fmtCount(filtered.length) })}
              </Badge>
            </div>
            <div className="grid grid-cols-1 gap-1.5">
              {shown.map((row, index) => {
                const killable = canKill(row);
                const name = procName(row);
                const local = `${row.local}:${row.port}`;
                const remote = row.state === 'established' ? `${row.remote}:${row.rport}` : '';
                return (
                  <div
                    key={`${row.id}:${index}`}
                    data-ports-row={`${row.proto}-${row.port}-${row.pid}`}
                    data-ports-pid={row.pid}
                    data-ports-port={row.port}
                    data-ports-state={row.state}
                    className="flex min-w-0 items-center gap-2.5 rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/40"
                  >
                    <Badge variant={row.proto === 'udp' ? 'outline' : 'muted'} className="w-[44px] justify-center font-mono text-[10.5px] uppercase">
                      {row.proto}
                    </Badge>
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="flex min-w-0 items-center gap-1.5 font-mono text-[12.5px]">
                        <span className="truncate" title={local}>{local}</span>
                        {remote ? (
                          <>
                            <Icon name="arrow-up-right" size={11} className="shrink-0 text-muted-foreground/70" />
                            <span className="truncate text-muted-foreground" title={remote}>{remote}</span>
                          </>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span className="truncate" title={name}>{name}</span>
                        <span className="shrink-0 tabular-nums">PID {row.pid}</span>
                      </div>
                    </div>
                    <Badge variant={row.state === 'listen' ? 'info' : 'success'} className="shrink-0">
                      {row.state === 'listen' ? t('ports.state.listen') : t('ports.state.established')}
                    </Badge>
                    <Tooltip content={killable ? t('proc.killTip', { name }) : row.pid === data.ownPid ? t('proc.killSelf') : t('proc.killCritical')}>
                      <span className="inline-flex">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          data-ports-kill={row.pid}
                          disabled={!killable || killing}
                          onClick={() => setConfirmRow(row)}
                          aria-label={t('proc.killTip', { name })}
                          className="hover:bg-destructive/20 hover:text-destructive"
                        >
                          <Icon name="trash" size={14} />
                        </Button>
                      </span>
                    </Tooltip>
                  </div>
                );
              })}
            </div>
            {filtered.length > shown.length ? (
              <Button size="sm" variant="ghost" className="w-full" onClick={() => setLimit((value) => value + PAGE)} data-ports-more>
                <Icon name="list" size={14} />
                {t('ports.more', { count: filtered.length - shown.length })}
              </Button>
            ) : null}
            <p className="text-[11px] leading-4 text-muted-foreground/80" data-ports-note>
              {t('ports.listedNote', { shown: filtered.length, total: data.total })}
            </p>
          </>
        ) : (
          <EmptyState
            icon="plug"
            title={query || filter !== 'all' ? t('ports.noMatch') : t('ports.empty')}
            hint={query || filter !== 'all' ? t('ports.noMatchHint') : t('ports.emptyHint')}
          />
        )}
      </CardContent>

      <Dialog open={Boolean(confirmRow)} onOpenChange={(open) => { if (!open && !killing) setConfirmRow(null); }}>
        <DialogContent
          title={t('proc.killDialogTitle')}
          description={t('proc.killDialogDesc')}
          width="max-w-md"
          data-ports-dialog
          footer={(
            <>
              <Button size="sm" variant="ghost" onClick={() => setConfirmRow(null)} disabled={killing}>{t('common.cancel')}</Button>
              <Button size="sm" variant="destructive" onClick={kill} disabled={killing} data-ports-confirm>
                <Icon name={killing ? 'loader' : 'trash'} size={14} className={killing ? 'animate-spin' : ''} />
                {t('proc.kill')}
              </Button>
            </>
          )}
        >
          <DialogBody className="grid gap-2 text-[13px]">
            {confirmRow ? (
              <>
                <div className="flex items-center gap-2.5 rounded-lg bg-muted/40 px-3 py-2 ring-1 ring-border/50">
                  <Icon name="plug" size={16} className="text-destructive" />
                  <div className="min-w-0 leading-tight">
                    <div className="truncate font-medium">{procName(confirmRow)}</div>
                    <div className="truncate font-mono text-[11.5px] text-muted-foreground">
                      PID {confirmRow.pid} · {confirmRow.proto} {confirmRow.local}:{confirmRow.port}
                      {confirmRow.state === 'established' ? ` → ${confirmRow.remote}:${confirmRow.rport}` : ''}
                    </div>
                  </div>
                  <Badge variant="destructive" className="ml-auto">{t('proc.willKill')}</Badge>
                </div>
                <p className="text-[12.5px] text-muted-foreground">{t('ports.dialogNote')}</p>
              </>
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
