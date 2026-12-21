import { useEffect } from 'react';
import { motion } from 'framer-motion';
import { useNovus } from '../lib/store';
import { useT } from '../lib/i18n';
import { fmtBytes, fmtClock, fmtDuration } from '../lib/format';
import { cn } from '../lib/cn';
import { Card } from '../components/ui/card';
import { Icon } from '../components/icons';
import JunkCleaner from '../components/boost/JunkCleaner';
import StartupManager from '../components/boost/StartupManager';
import GameBoost from '../components/boost/GameBoost';
import ProcessList from '../components/boost/ProcessList';
import GpuDrivers from '../components/boost/GpuDrivers';
import ScheduledClean from '../components/boost/ScheduledClean';
import GameProfiles from '../components/boost/GameProfiles';
import NetDiag from '../components/boost/NetDiag';

/**
 * Performance page (0.6.0). The junk card deletes after confirmation (src/main/cleaner.js
 * guards the paths); startup toggles are backup-first (src/main/startup.js); process
 * kills and game toggles are guarded in src/main/procs.js; GPU detection lives in
 * gpu.js, game profiles in profiles.js and the weekly job in schedule.js.
 */
export default function BoostPage() {
  const t = useT();
  const { stats, refreshStats, busy } = useNovus();

  useEffect(() => {
    refreshStats();
  }, [refreshStats]);

  const mem = stats?.memory ?? {};

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon="ram"
          label="RAM"
          value={`${fmtBytes(mem.used)} / ${fmtBytes(mem.total)}`}
          meter={mem.percent ?? 0}
          hint={busy.stats ? t('boost.measuring') : t('boost.live')}
        />
        <StatCard
          icon="cpu"
          label={t('boost.cpu')}
          value={stats?.cpu?.cores ? t('boost.cores', { count: stats.cpu.cores }) : '–'}
          hint={stats?.cpu?.model || '–'}
        />
        <StatCard
          icon="flame"
          label={t('boost.powerPlan')}
          value={stats?.powerPlan ?? '–'}
          hint={stats?.platform ?? ''}
        />
        <StatCard
          icon="timer"
          label={t('boost.uptime')}
          value={stats?.uptimeSeconds ? fmtDuration(stats.uptimeSeconds) : '–'}
          hint={`${t('boost.lastSample')}: ${fmtClock(stats?.takenAt)}`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <JunkCleaner />

        <div className="grid gap-4 content-start">
          <StartupManager />
          <GameBoost />
        </div>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-2">
        <GpuDrivers />
        <ScheduledClean />
      </div>

      <NetDiag />

      <ProcessList />
      <GameProfiles />
    </div>
  );
}

function StatCard({ icon, label, value, hint, meter }) {
  return (
    <Card className="gap-3 p-4">
      <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
        <span className="grid size-7 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name={icon} size={14} />
        </span>
        {label}
      </div>
      <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="text-[16px] font-semibold tracking-[-0.01em]">
        {value}
      </motion.div>
      {typeof meter === 'number' ? (
        <div className="h-1.5 overflow-hidden rounded-full bg-border/60">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${meter}%` }}
            transition={{ type: 'spring', stiffness: 140, damping: 24 }}
            className={cn('h-full rounded-full', meter > 88 ? 'bg-destructive' : meter > 72 ? 'bg-warning' : 'brand-gradient')}
          />
        </div>
      ) : null}
      {hint ? <div className="truncate text-[11px] text-muted-foreground/80" title={hint}>{hint}</div> : null}
    </Card>
  );
}
