import { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { useNovus } from '../lib/store';
import { useT } from '../lib/i18n';
import { fmtBytes, fmtClock, fmtDay, fmtDuration } from '../lib/format';
import { api } from '../lib/api';
import { cn } from '../lib/cn';
import { Card } from '../components/ui/card';
import { Icon } from '../components/icons';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Tooltip } from '../components/ui/controls';
import { Skeleton } from '../components/ui/misc';
import GpuDrivers from '../components/boost/GpuDrivers';
import NetDiag from '../components/boost/NetDiag';
import PortsList from '../components/boost/PortsList';

/**
 * Performans (1.1.0, item 7): a pure information panel.
 *
 * Everything that used to *do* something here moved to the Onar page — the junk cleaner, the startup
 * manager, the game toggles, the process table, the weekly job and the game profiles. What is left is
 * measurement only: system, CPU, RAM, storage, network and GPU, read through `boost:panel` (one
 * round trip, five independent sources) plus the live `stats` tick the shell already keeps polling.
 * GpuDrivers and NetDiag stay because they only ever query: a driver version read and a ping.
 * 1.3.0 adds the ports and connections viewer (src/main/ports.js) beside NetDiag; it only lists
 * sockets, and ending a process goes through the same confirmed procs.kill gate as the task list.
 */
export default function BoostPage() {
  const t = useT();
  const { stats, busy } = useNovus();
  const [panel, setPanel] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const next = await api.boost.panel().catch(() => null);
    if (next) setPanel(next);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const mem = stats?.memory ?? panel?.stats?.memory ?? {};
  const cpu = stats?.cpu ?? panel?.stats?.cpu ?? {};
  const live = panel?.stats ?? stats ?? {};
  const drives = panel?.drives ?? [];
  const busiest = drives.reduce((worst, drive) => (drive.percent > (worst?.percent ?? 0) ? drive : worst), null);
  const gpus = panel?.gpus ?? [];

  return (
    <div className="grid gap-4" data-info-panel data-info-state={loading && !panel ? 'loading' : 'ready'}>
      <div className="flex flex-wrap items-center gap-2.5 rounded-2xl bg-card px-4 py-3 ring-1 ring-border">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="gauge" size={15} />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[14px] font-semibold">{t('info.title')}</div>
          <div className="truncate text-[11.5px] text-muted-foreground">{t('info.desc')}</div>
        </div>
        <Badge variant="muted" data-info-readonly>{t('info.readonly')}</Badge>
        <span className="text-[11px] text-muted-foreground/80" data-info-updated>
          {t('info.updated', { time: fmtClock(panel?.takenAt ?? live.takenAt) })}
        </span>
        <Tooltip content={t('info.refreshTip')}>
          <Button size="sm" variant="surface" onClick={load} disabled={loading} data-info-refresh>
            <Icon name="refresh" size={14} className={loading ? 'animate-spin' : ''} />
            {t('info.refresh')}
          </Button>
        </Tooltip>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon="cpu"
          card="cpu"
          label={t('boost.cpu')}
          value={typeof cpu.percent === 'number' ? `%${cpu.percent}` : '–'}
          meter={cpu.percent ?? 0}
          hint={busy.stats ? t('boost.measuring') : t('boost.live')}
          rows={[
            [t('info.cores'), cpu.cores ? t('boost.cores', { count: cpu.cores }) : '–'],
            [t('boost.cpu'), cpu.model || '–'],
          ]}
        />
        <StatCard
          icon="ram"
          card="memory"
          label="RAM"
          value={`${fmtBytes(mem.used)} / ${fmtBytes(mem.total)}`}
          meter={mem.percent ?? 0}
          hint={t('info.memHint', { free: fmtBytes(mem.free ?? 0) })}
          rows={[[t('info.used'), `%${mem.percent ?? 0}`]]}
        />
        <StatCard
          icon="disk"
          card="storage"
          label={t('info.storage')}
          value={busiest ? `%${busiest.percent}` : '–'}
          meter={busiest?.percent ?? 0}
          hint={busiest ? `${busiest.letter} · ${fmtBytes(busiest.free)} ${t('info.free')}` : t('info.noDrives')}
          rows={drives.slice(0, 3).map((drive) => [drive.letter, `${fmtBytes(drive.used)} / ${fmtBytes(drive.total)}`])}
        />
        <StatCard
          icon="timer"
          card="system"
          label={t('boost.uptime')}
          value={live.uptimeSeconds ? fmtDuration(live.uptimeSeconds) : '–'}
          hint={`${t('boost.lastSample')}: ${fmtClock(live.takenAt)}`}
          rows={[
            [t('info.os'), live.platform || '–'],
            [t('info.powerPlan'), live.powerPlan || '–'],
          ]}
        />
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <InfoCard icon="network" card="network" title={t('info.network')} empty={t('info.noAdapters')} rows={[]}>
          {(panel?.network?.adapters ?? []).length ? (
            <div className="grid gap-1.5">
              {panel.network.adapters.map((adapter) => (
                <div key={adapter.name} data-info-adapter={adapter.name} className="rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/45">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px]">{adapter.name}</span>
                    <Badge variant={/connected|internet/i.test(String(adapter.state)) ? 'success' : 'muted'} data-info-adapter-state={adapter.name}>
                      {adapter.state || '–'}
                    </Badge>
                  </div>
                  <dl className="mt-1 grid gap-0.5 text-[11.5px] text-muted-foreground">
                    <Line label="IPv4" value={adapter.ipv4} />
                    <Line label={t('info.gateway')} value={adapter.gateway} />
                    <Line label="DNS" value={adapter.dns} />
                  </dl>
                </div>
              ))}
            </div>
          ) : loading ? (
            <Skeleton className="h-20" />
          ) : (
            <p className="py-2 text-[12.5px] text-muted-foreground">{t('info.noAdapters')}</p>
          )}
        </InfoCard>

        <InfoCard icon="disk" card="disks" title={t('info.physical')} rows={[]}>
          {(panel?.disks ?? []).length || panel?.battery ? (
            <div className="grid gap-1.5">
              {(panel?.disks ?? []).map((disk, index) => (
                <div key={`${disk.model}-${index}`} data-info-disk={disk.model} className="flex items-center gap-2.5 rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/45">
                  <span className="min-w-0 flex-1 truncate text-[13px]">{disk.model}</span>
                  <Badge variant="outline">{disk.media}</Badge>
                  <span className="text-[11.5px] text-muted-foreground">{fmtBytes(disk.size)}</span>
                  <Badge variant={disk.tone === 'success' ? 'success' : disk.tone === 'warning' ? 'warning' : disk.tone === 'destructive' ? 'destructive' : 'muted'} data-info-disk-health={disk.model}>
                    {disk.health}
                  </Badge>
                </div>
              ))}
              {panel?.battery ? (
                <div data-info-battery={panel.battery.hasBattery ? 'true' : 'false'} className="flex items-center gap-2.5 rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/45">
                  <Icon name="zap" size={14} className="text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-[13px]">{t('info.battery')}</span>
                  <span className="text-[11.5px] text-muted-foreground">{panel.battery.statusLabel}</span>
                  {typeof panel.battery.wear === 'number' ? <Badge variant={panel.battery.tone === 'success' ? 'success' : 'warning'}>{t('info.wear', { value: panel.battery.wear })}</Badge> : null}
                </div>
              ) : null}
              {panel?.trim !== null && panel?.trim !== undefined ? (
                <div data-info-trim={panel.trim ? 'on' : 'off'} className="flex items-center gap-2.5 rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/45">
                  <span className="min-w-0 flex-1 text-[13px]">TRIM / DeleteNotify</span>
                  <Badge variant={panel.trim ? 'success' : 'warning'}>{panel.trim ? t('info.trimOn') : t('info.trimOff')}</Badge>
                </div>
              ) : null}
            </div>
          ) : loading ? (
            <Skeleton className="h-20" />
          ) : (
            <p className="py-2 text-[12.5px] text-muted-foreground">{t('info.noDisks')}</p>
          )}
        </InfoCard>
      </div>

      <InfoCard icon="ram" card="gpu" title={t('info.gpu')} rows={[]}>
        {gpus.length ? (
          <div className="grid gap-1.5 sm:grid-cols-2">
            {gpus.map((gpu, index) => (
              <div key={`${gpu.name}-${index}`} data-info-gpu={gpu.name} className="rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/45">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[13px]">{gpu.name}</span>
                  <Badge variant="outline">{gpu.vendor}</Badge>
                </div>
                <dl className="mt-1 grid gap-0.5 text-[11.5px] text-muted-foreground">
                  <Line label={t('info.driver')} value={gpu.driverLabel} />
                  <Line label={t('info.driverDate')} value={gpu.driverDate ? fmtDay(gpu.driverDate) : ''} />
                  <Line label={t('info.driverAge')} value={gpu.ageDays === null ? '' : t('info.days', { count: gpu.ageDays })} />
                  <Line label={t('info.status')} value={gpu.statusLabel} />
                </dl>
              </div>
            ))}
          </div>
        ) : loading ? (
          <Skeleton className="h-16" />
        ) : (
          <p className="py-2 text-[12.5px] text-muted-foreground">{t('info.noGpu')}</p>
        )}
      </InfoCard>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <div className="grid content-start gap-4">
          <NetDiag />
          <GpuDrivers />
        </div>
        <PortsList />
      </div>

      <p className="text-[11.5px] leading-4 text-muted-foreground/80" data-info-footnote>
        <Icon name="wrench" size={12} className="mr-1 inline-block align-[-1px]" />
        {t('info.moved')}
      </p>
    </div>
  );
}

function Line({ label, value }) {
  if (!value) return null;
  return (
    <div className="flex min-w-0 items-baseline gap-2">
      <dt className="shrink-0">{label}</dt>
      <dd className="truncate font-mono text-[11px] text-foreground/80" title={String(value)}>{value}</dd>
    </div>
  );
}

function StatCard({ icon, card, label, value, hint, meter, rows = [] }) {
  return (
    <Card className="gap-3 p-4" data-info-card={card}>
      <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
        <span className="grid size-7 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name={icon} size={14} />
        </span>
        {label}
      </div>
      <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="text-[16px] font-semibold tracking-[-0.01em]" data-info-value={card}>
        {value}
      </motion.div>
      {typeof meter === 'number' ? (
        <div className="h-1.5 overflow-hidden rounded-full bg-border/60" data-info-meter={card} data-info-percent={Math.round(meter)}>
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${meter}%` }}
            transition={{ type: 'spring', stiffness: 140, damping: 24 }}
            className={cn('h-full rounded-full', meter > 88 ? 'bg-destructive' : meter > 72 ? 'bg-warning' : 'brand-gradient')}
          />
        </div>
      ) : null}
      {rows.length ? (
        <dl className="grid gap-0.5">
          {rows.map(([key, val]) => (
            <div key={key} className="flex min-w-0 items-baseline gap-2 text-[11px] text-muted-foreground">
              <dt className="shrink-0">{key}</dt>
              <dd className="truncate text-foreground/80" title={String(val)}>{val}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {hint ? <div className="truncate text-[11px] text-muted-foreground/80" title={hint}>{hint}</div> : null}
    </Card>
  );
}

function InfoCard({ icon, card, title, rows, children }) {
  return (
    <Card className="gap-3 p-4" data-info-card={card}>
      <div className="flex items-center gap-2 text-[13px] font-medium">
        <span className="grid size-7 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name={icon} size={14} />
        </span>
        {title}
        {rows}
      </div>
      {children}
    </Card>
  );
}
