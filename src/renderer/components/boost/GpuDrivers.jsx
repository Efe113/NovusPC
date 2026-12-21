import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useT, tNow } from '../../lib/i18n';
import { fmtDay } from '../../lib/format';
import { Icon, BrandLogo } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Tooltip } from '../ui/controls';
import { Skeleton } from '../ui/misc';

const TONE = { success: 'success', info: 'info', warning: 'warning', muted: 'muted' };

/** Runs outside the component, so it reads the dictionary directly instead of `useT`. */
const fmtDate = (ms) => (ms ? fmtDay(ms) : tNow('gpu.unknownDate'));

/**
 * Grafik sürücüsü algılama (0.6.0): adapters, driver version and a freshness verdict
 * from the driver date (src/main/gpu.js). The verdict is a heuristic; the vendor
 * page button is the authoritative check.
 */
export default function GpuDrivers() {
  const t = useT();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  /* 0.7.0: online vendor check, keyed per adapter. Values are the onlineCheck result
     (or {error}) and are cleared whenever the local detection is refreshed. */
  const [online, setOnline] = useState({});
  const [checking, setChecking] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const next = await api.gpu.detect().catch(() => null);
    if (next) { setData(next); setOnline({}); }
    setLoading(false);
  }, []);

  const check = useCallback(async (gpu) => {
    const key = `${gpu.name}-${gpu.pnp}`;
    setChecking(key);
    const res = await api.gpu.online(gpu).catch((err) => ({ error: String(err?.message ?? err) }));
    setOnline((prev) => ({ ...prev, [key]: res }));
    setChecking(null);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const gpus = data?.gpus ?? [];

  return (
    <Card data-gpu-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="monitor" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('gpu.title')}</CardTitle>
          <CardDescription>{t('gpu.desc')}</CardDescription>
        </div>
        <CardAction>
          <Tooltip content={t('gpu.refreshTip')}>
            <Button size="icon-sm" variant="ghost" onClick={load} disabled={loading} aria-label={t('gpu.refreshAria')} data-gpu-refresh>
              <Icon name={loading ? 'loader' : 'refresh'} size={14} className={loading ? 'animate-spin' : ''} />
            </Button>
          </Tooltip>
        </CardAction>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-1.5">
        {!data ? (
          <Skeleton className="h-20" />
        ) : !gpus.length ? (
          <p className="text-[12.5px] text-muted-foreground">{t('gpu.none')}</p>
        ) : (
          gpus.map((gpu) => {
            const key = `${gpu.name}-${gpu.pnp}`;
            const res = online[key];
            return (
            <div
              key={key}
              data-gpu-row={gpu.vendor}
              data-gpu-status={gpu.status}
              className="flex min-w-0 items-center gap-3 rounded-lg bg-muted/30 px-3 py-2.5 ring-1 ring-border/45"
            >
              {gpu.logo ? (
                <BrandLogo slug={gpu.logo} size={34} />
              ) : (
                <span className="grid size-[34px] shrink-0 place-items-center rounded-lg bg-background/60 text-muted-foreground ring-1 ring-border/60">
                  <Icon name="monitor" size={16} />
                </span>
              )}
              <div className="min-w-0 flex-1 leading-tight">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-[13px] font-medium" title={gpu.name}>{gpu.name}</span>
                  <Badge variant="muted" className="shrink-0">{gpu.vendorName}</Badge>
                </div>
                <div className="mt-0.5 truncate text-[11.5px] text-muted-foreground" title={t('gpu.driverVersionTip', { version: gpu.driverVersion || '–' })}>
                  {t('gpu.driver')} {gpu.driverLabel} · {fmtDate(gpu.driverDate)}
                  {gpu.ageDays !== null ? ` · ${t('gpu.ageDays', { count: gpu.ageDays })}` : ''}
                </div>
                {res?.checked ? (
                  <div className="mt-1 flex items-center gap-1.5 text-[11.5px]">
                    <Badge variant={res.upToDate ? 'success' : res.newer ? 'warning' : 'muted'} data-gpu-online>
                      {res.upToDate ? t('gpu.upToDate') : res.newer ? t('gpu.newer', { version: res.latest }) : t('gpu.verified')}
                    </Badge>
                    <span className="truncate text-muted-foreground" title={res.note}>{res.note}</span>
                  </div>
                ) : res?.url ? (
                  <button
                    type="button"
                    data-gpu-link={gpu.vendor}
                    onClick={() => api.sys.openExternal(res.url)}
                    className="mt-1 inline-flex items-center gap-1 text-[11.5px] text-primary transition-colors hover:underline"
                    title={res.reason || res.url}
                  >
                    {res.reason || t('gpu.openVendor')}
                    <Icon name="external" size={11} />
                  </button>
                ) : res ? (
                  <div className="mt-1 text-[11.5px] text-muted-foreground" title={res.error || res.reason}>
                    {res.error || res.reason || t('gpu.onlineFailed')}
                  </div>
                ) : null}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Badge variant={TONE[gpu.tone] ?? 'muted'} data-gpu-badge>{gpu.statusLabel}</Badge>
                <button
                  type="button"
                  data-gpu-online-btn={gpu.vendor}
                  disabled={checking === key}
                  onClick={() => check(gpu)}
                  className="inline-flex items-center gap-1 text-[11px] text-primary transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-60"
                  title={t('gpu.checkTip')}
                >
                  {checking === key ? t('gpu.checking') : t('gpu.checkOnline')}
                  <Icon name={checking === key ? 'loader' : 'external'} size={11} className={checking === key ? 'animate-spin' : ''} />
                </button>
              </div>
            </div>
            );
          })
        )}
        <p className="text-[11px] leading-4 text-muted-foreground/80">
          {t('gpu.note1')}
          {' '}{t('gpu.note2')}
        </p>
      </CardContent>
    </Card>
  );
}
