import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { cn } from '../../lib/cn';
import { useT } from '../../lib/i18n';
import { localeTag } from '../../lib/format';
import { Icon } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Switch, Tooltip } from '../ui/controls';
import { Skeleton } from '../ui/misc';

const VISIBLE = 6;

/**
 * Başlangıç yöneticisi (0.5.0). Toggling never deletes a Run value: it flips the
 * 12-byte StartupApproved entry after writing a .reg + JSON backup (src/main/startup.js).
 */
export default function StartupManager() {
  const t = useT();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [expanded, setExpanded] = useState(false);

  const load = useCallback(async () => {
    const next = await api.startup.list().catch(() => null);
    if (next) setData(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const entries = data?.entries ?? [];
  const shown = useMemo(() => (expanded ? entries : entries.slice(0, VISIBLE)), [entries, expanded]);

  const toggle = async (entry, next) => {
    if (busyId) return;
    setBusyId(entry.id);
    // Optimistic: flip locally so the switch reacts instantly, then reconcile with the scan.
    setData((prev) => {
      if (!prev) return prev;
      const updated = prev.entries.map((item) => (item.id === entry.id ? { ...item, enabled: next } : item));
      updated.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name, localeTag()));
      return { ...prev, entries: updated, disabled: updated.filter((item) => !item.enabled).length };
    });
    const res = await api.startup.toggle(entry.id, next).catch((err) => ({ error: String(err?.message ?? err) }));
    if (res?.error) {
      toast.error(res.error);
    } else if (res?.changed === false) {
      toast.info(t('start.alreadyToast', { name: entry.name, state: next ? t('start.on') : t('start.off') }));
    } else {
      toast.success(next ? t('start.reopened', { name: entry.name }) : t('start.removedFromStart', { name: entry.name }), {
        description: res?.backup ? t('start.backupHint', { file: String(res.backup).split(/[\\/]/).pop() }) : undefined,
      });
    }
    await load();
    setBusyId(null);
  };

  const reasonFor = (entry) => {
    if (entry.needsAdmin) return t('start.hklmAdmin');
    if (!entry.toggleable) return t('start.runOnceFixed');
    return entry.enabled ? t('start.turnOffTip') : t('start.turnOnTip');
  };

  return (
    <Card data-startup-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="power" size={15} />
        </span>
        <div>
          <CardTitle>{t('start.title')}</CardTitle>
          <CardDescription>{t('start.desc')}</CardDescription>
        </div>
        <CardAction className="flex items-center gap-1.5">
          {data ? (
            <Badge variant="muted" data-startup-count>
              {t('start.count', { total: data.total, disabled: data.disabled })}
            </Badge>
          ) : null}
          <Tooltip content={t('start.rescan')}>
            <Button size="icon-sm" variant="ghost" onClick={load} aria-label={t('start.rescanAria')}>
              <Icon name="refresh" size={14} />
            </Button>
          </Tooltip>
        </CardAction>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-1.5">
        {loading && !data ? (
          <>
            <Skeleton className="h-11" />
            <Skeleton className="h-11" />
            <Skeleton className="h-11" />
          </>
        ) : shown.length ? (
          shown.map((entry) => {
            const disabled = entry.needsAdmin || !entry.toggleable || busyId === entry.id;
            return (
              <div
                key={entry.id}
                data-startup-row={entry.name}
                data-startup-enabled={entry.enabled ? 'true' : 'false'}
                className={cn(
                  'flex min-w-0 items-center gap-2.5 rounded-lg px-3 py-2 ring-1 transition-colors',
                  entry.enabled ? 'bg-muted/35 ring-border/50' : 'bg-muted/15 ring-border/35',
                )}
              >
                <div className="min-w-0 flex-1 leading-tight">
                  <div className={cn('truncate text-[13px]', !entry.enabled && 'text-muted-foreground line-through decoration-border')}>
                    {entry.name}
                  </div>
                  <div className="truncate text-[11px] text-muted-foreground" title={entry.command}>{entry.command}</div>
                </div>
                <Badge variant="outline">{entry.hive}</Badge>
                {entry.slot !== 'Run' ? <Badge variant="muted">{entry.slot === 'StartupFolder' ? t('start.folder') : entry.slot}</Badge> : null}
                {entry.needsAdmin ? <Badge variant="warning">{t('start.adminBadge')}</Badge> : null}
                <Tooltip content={t('start.copyTip')}>
                  <Button size="icon-sm" variant="ghost" onClick={() => { navigator.clipboard.writeText(entry.command); toast.success(t('start.copied')); }} aria-label={t('start.copyTip')}>
                    <Icon name="copy" size={14} />
                  </Button>
                </Tooltip>
                <Tooltip content={reasonFor(entry)}>
                  <span className="inline-flex">
                    <Switch
                      data-startup-toggle
                      checked={entry.enabled}
                      disabled={disabled}
                      onCheckedChange={(next) => toggle(entry, next)}
                      aria-label={t('start.switchAria', { name: entry.name, state: entry.enabled ? t('start.turnOffWord') : t('start.turnOnWord') })}
                    />
                  </span>
                </Tooltip>
              </div>
            );
          })
        ) : (
          <p className="py-4 text-center text-[12.5px] text-muted-foreground">{t('start.empty')}</p>
        )}

        {entries.length > VISIBLE ? (
          <Button size="sm" variant="ghost" className="mt-1 w-full" onClick={() => setExpanded((value) => !value)} data-startup-more>
            <Icon name={expanded ? 'chevron-down' : 'list'} size={14} className={expanded ? 'rotate-180 transition-transform' : ''} />
            {expanded ? t('start.collapse') : t('start.showAll', { count: entries.length })}
          </Button>
        ) : null}

        <p className="text-[11px] leading-4 text-muted-foreground/80">
          {t('start.footnoteA')} <span className="font-mono">backups/startup</span> {t('start.footnoteB')}
        </p>
      </CardContent>
    </Card>
  );
}
