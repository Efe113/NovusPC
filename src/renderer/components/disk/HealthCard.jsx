import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { fmtBytes } from '../../lib/format';
import { cn } from '../../lib/cn';
import { Icon } from '../icons';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Skeleton } from '../ui/misc';

const TONE_BADGE = { success: 'success', warning: 'warning', destructive: 'default', muted: 'muted', info: 'info' };

/**
 * Donanım sağlığı (0.7.0): battery wear (design vs full-charge capacity), per-disk
 * status/media type and the TRIM (DisableDeleteNotify) flag. Read-only CIM queries in
 * src/main/health.js; a desktop without a battery simply shows the disk + TRIM section.
 *
 * It lives on the disk page because that is where the question is asked — "is the drive itself tired,
 * or is it just full?" The map answers the second half, this card answers the first.
 */
export default function HealthCard() {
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
