import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useNovus } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { localeTag } from '../../lib/format';
import { Icon } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Meter, Tooltip } from '../ui/controls';
import { Dialog, DialogBody, DialogContent } from '../ui/dialog';
import { Select } from '../ui/select';
import { EmptyState, Skeleton } from '../ui/misc';

/* Only these three ids are sent to the main process; the words live in `proc.level.*`. */
const LEVEL_VALUES = ['normal', 'abovenormal', 'high'];
const PAGE = 12;

/**
 * RAM / process manager (0.5.0). Listing and priority changes are reversible; killing
 * asks for confirmation in a dialog AND the main process re-checks the confirm flag,
 * refuses PIDs <= 4, Novus's own process and a critical Windows process list.
 */
export default function ProcessList() {
  const t = useT();
  const { refreshStats } = useNovus();
  const [list, setList] = useState(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [busyKey, setBusyKey] = useState(null);
  const [confirmProc, setConfirmProc] = useState(null);
  const [killing, setKilling] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const next = await api.procs.list().catch(() => null);
    if (next) setList(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const levels = useMemo(() => LEVEL_VALUES.map((value) => ({ value, label: t(`proc.level.${value}`) })), [t]);
  const levelLabel = (value) => t(`proc.level.${value}`) ?? value;
  const processes = list?.processes ?? [];
  const critical = useMemo(() => new Set((list?.critical ?? []).map((name) => name.toLowerCase())), [list]);
  const maxMb = useMemo(() => Math.max(1, ...processes.map((proc) => proc.mb)), [processes]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(localeTag());
    if (!needle) return processes;
    return processes.filter((proc) => `${proc.name} ${proc.pid}`.toLocaleLowerCase(localeTag()).includes(needle));
  }, [processes, query]);
  const shown = filtered.slice(0, limit);

  const canKill = (proc) => proc.pid > 4 && proc.pid !== list?.ownPid && !critical.has(proc.name.toLowerCase());
  const canPrioritize = (proc) => proc.pid > 4 && proc.pid !== list?.ownPid;

  const changePriority = async (proc, level) => {
    if (busyKey || proc.level === level) return;
    setBusyKey(`priority:${proc.pid}`);
    const res = await api.procs.priority(proc.pid, level).catch((err) => ({ error: String(err?.message ?? err) }));
    if (res?.error) {
      toast.error(res.error);
    } else {
      setList((prev) => (prev ? {
        ...prev,
        processes: prev.processes.map((item) => (item.pid === proc.pid
          ? { ...item, level, priorityLabel: levelLabel(level) }
          : item)),
      } : prev));
      toast.success(t('proc.priorityToast', { name: proc.name, level: levelLabel(level) }));
    }
    setBusyKey(null);
  };

  const kill = async () => {
    if (!confirmProc || killing) return;
    setKilling(true);
    const target = confirmProc;
    const res = await api.procs.kill(target.pid, true).catch((err) => ({ error: String(err?.message ?? err) }));
    setKilling(false);
    setConfirmProc(null);
    if (res?.error) {
      toast.error(res.error);
    } else {
      toast.success(t('proc.killedToast', { name: target.name, mb: target.mb }));
      setList((prev) => (prev ? { ...prev, processes: prev.processes.filter((item) => item.pid !== target.pid) } : prev));
      refreshStats?.();
    }
    load();
  };

  return (
    <Card data-proc-list>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="activity" size={15} />
        </span>
        <div>
          <CardTitle>{t('proc.title')}</CardTitle>
          <CardDescription>{t('proc.desc')}</CardDescription>
        </div>
        <CardAction className="flex items-center gap-2">
          <Input
            data-proc-search
            value={query}
            onChange={(event) => { setQuery(event.target.value); setLimit(PAGE); }}
            placeholder={t('proc.searchPlaceholder')}
            className="h-8 w-36 text-[12.5px] sm:w-44"
          />
          <Button size="sm" variant="surface" onClick={load} disabled={loading}>
            <Icon name={loading ? 'loader' : 'refresh'} size={14} className={loading ? 'animate-spin' : ''} />
            {t('proc.refresh')}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-1.5">
        {!list ? (
          <div className="grid gap-1.5 md:grid-cols-2">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : shown.length ? (
          <>
            <div className="grid grid-cols-1 gap-1.5 xl:grid-cols-2">
              {shown.map((proc) => {
                const killable = canKill(proc);
                return (
                  <div
                    key={proc.pid}
                    data-proc-row={proc.pid}
                    data-proc-name={proc.name}
                    className="flex min-w-0 items-center gap-2.5 rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/40"
                  >
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13px]">{proc.name}</span>
                        {proc.own || proc.pid === list.ownPid ? <Badge variant="info">novus</Badge> : null}
                        {critical.has(proc.name.toLowerCase()) ? <Badge variant="muted">{t('proc.criticalBadge')}</Badge> : null}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {t('proc.pidCpu', { pid: proc.pid, cpu: proc.cpu })}
                      </div>
                    </div>
                    <Meter value={Math.min(100, Math.round((proc.mb / maxMb) * 100))} tone={proc.mb > 1500 ? 'danger' : proc.mb > 600 ? 'warn' : 'brand'} className="w-16" />
                    <Badge variant={proc.priority === 'High' ? 'warning' : proc.priority === 'AboveNormal' ? 'info' : 'muted'} className="w-[74px] justify-center tabular-nums">
                      {proc.mb} MB
                    </Badge>
                    {canPrioritize(proc) ? (
                      <Select
                        ariaLabel={t('proc.priorityAria', { name: proc.name })}
                        triggerTitle={t('proc.priorityTrigger')}
                        value={LEVEL_VALUES.includes(proc.level) ? proc.level : 'normal'}
                        onChange={(level) => changePriority(proc, level)}
                        options={levels.map((item) => ({ ...item, hint: item.value === proc.level ? t('proc.currentHint') : undefined }))}
                        align="end"
                        width="trigger"
                        className="h-7 min-w-[104px] px-2 text-[11.5px] [&>span]:truncate"
                      />
                    ) : (
                      <Badge variant="muted" className="min-w-[104px] justify-center">{proc.priorityLabel}</Badge>
                    )}
                    <Tooltip content={killable ? t('proc.killTip', { name: proc.name }) : proc.pid === list.ownPid ? t('proc.killSelf') : t('proc.killCritical')}>
                      <span className="inline-flex">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          data-proc-kill={proc.pid}
                          disabled={!killable || busyKey === `kill:${proc.pid}`}
                          onClick={() => setConfirmProc(proc)}
                          aria-label={t('proc.killTip', { name: proc.name })}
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
              <Button size="sm" variant="ghost" className="w-full" onClick={() => setLimit((value) => value + 24)} data-proc-more>
                <Icon name="list" size={14} />
                {t('proc.more', { count: filtered.length - shown.length })}
              </Button>
            ) : null}
            <p className="text-[11px] leading-4 text-muted-foreground/80">
              {t('proc.listedNote', { shown: filtered.length, total: list.total })}
            </p>
          </>
        ) : (
          <EmptyState icon="activity" title={t('proc.noMatch')} hint={query ? t('proc.noMatchHint') : t('proc.empty')} />
        )}
      </CardContent>

      <Dialog open={Boolean(confirmProc)} onOpenChange={(open) => { if (!open && !killing) setConfirmProc(null); }}>
        <DialogContent
          title={t('proc.killDialogTitle')}
          description={t('proc.killDialogDesc')}
          width="max-w-md"
          data-proc-dialog
          footer={(
            <>
              <Button size="sm" variant="ghost" onClick={() => setConfirmProc(null)} disabled={killing}>{t('common.cancel')}</Button>
              <Button size="sm" variant="destructive" onClick={kill} disabled={killing} data-proc-kill-confirm>
                <Icon name={killing ? 'loader' : 'trash'} size={14} className={killing ? 'animate-spin' : ''} />
                {t('proc.kill')}
              </Button>
            </>
          )}
        >
          <DialogBody className="grid gap-2 text-[13px]">
            {confirmProc ? (
              <>
                <div className="flex items-center gap-2.5 rounded-lg bg-muted/40 px-3 py-2 ring-1 ring-border/50">
                  <Icon name="activity" size={16} className="text-destructive" />
                  <div className="min-w-0 leading-tight">
                    <div className="truncate font-medium">{confirmProc.name}</div>
                    <div className="text-[11.5px] text-muted-foreground">{t('proc.pidMb', { pid: confirmProc.pid, mb: confirmProc.mb })}</div>
                  </div>
                  <Badge variant="destructive" className="ml-auto">{t('proc.willKill')}</Badge>
                </div>
                <p className="text-[12.5px] text-muted-foreground">
                  {t('proc.killNote')}
                </p>
              </>
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
