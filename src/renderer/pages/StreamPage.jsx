import { useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { api } from '../lib/api';
import { useNovus } from '../lib/store';
import { useT } from '../lib/i18n';
import { compareSemver, fmtBytes } from '../lib/format';
import { cn } from '../lib/cn';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Icon, StreamMark } from '../components/icons';
import { Skeleton, StatusDot, SectionTitle } from '../components/ui/misc';
import { Tooltip } from '../components/ui/controls';

/**
 * Novus Stream page.
 *
 * Answers exactly what the user asked for: is it installed, which version, and a
 * button that opens it. When nothing is installed the same card turns into a
 * short explanation plus the official download channels.
 */
export default function StreamPage() {
  const t = useT();
  const { stream, refreshStream, launchStream, focusStream } = useNovus();
  const [update, setUpdate] = useState(null);
  const [checking, setChecking] = useState(false);

  if (!stream) {
    return (
      <div className="grid gap-4">
        <Skeleton className="h-[148px]" />
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-[190px]" />
          <Skeleton className="h-[190px]" />
        </div>
        <p className="text-[12.5px] text-muted-foreground">{t('stm.checking')}</p>
      </div>
    );
  }

  const latest = update ?? stream;
  const version = stream.version || t('stm.unknownVersion');
  const running = Boolean(stream.running);
  const canOpen = Boolean(stream.runnable);
  const ahead = latest?.update?.ok && latest.update.ahead;
  const upToDate = latest?.update?.ok && !latest.update.ahead && latest.update.latest;

  const checkUpdate = async () => {
    setChecking(true);
    const res = await api.stream.checkUpdate();
    setChecking(false);
    if (res?.update?.ok) {
      setUpdate(res);
      toast[res.update.ahead ? 'info' : 'success'](
        res.update.ahead ? t('stm.newVersion', { version: res.update.latest }) : t('stm.upToDateToast'),
      );
    } else {
      toast.error(t('stm.checkFailedToast'));
    }
    return res;
  };

  const openChannel = (channel) => api.stream.openChannel(channel, latest?.update);

  return (
    <div className="grid gap-4">
      {/* ---------------------------------------------------- hero / decision */}
      <Card className={cn('overflow-hidden p-0', canOpen && 'ring-primary/30')}>
        <div className="relative grid gap-5 p-5 sm:grid-cols-[auto_1fr] sm:items-center">
          <div
            className="pointer-events-none absolute inset-0 opacity-70"
            style={{ background: 'radial-gradient(420px 180px at 12% 0%, oklch(0.55 0.2 288 / 0.28), transparent 70%)' }}
          />
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 320, damping: 24 }}
            className="relative grid size-20 shrink-0 place-items-center rounded-2xl bg-card ring-1 ring-border/70"
          >
            <StreamMark size={52} />
            {running ? (
              <span className="absolute -bottom-1 -right-1 rounded-full bg-success px-1.5 py-0.5 text-[9.5px] font-bold text-black">
                {t('stm.runningMark')}
              </span>
            ) : null}
          </motion.div>

          <div className="relative min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[19px] font-semibold tracking-[-0.02em]">Novus Stream</h2>
              {canOpen ? <Badge variant="success">{t('stm.badgeInstalled')}</Badge> : stream.installed ? <Badge variant="warning">{t('stm.badgeBroken')}</Badge> : <Badge variant="muted">{t('stm.badgeMissing')}</Badge>}
              {stream.installed ? (
                <Badge variant="brand" title={stream.versionSource === 'registry' ? t('stm.fromRegistry') : t('stm.fromExe')}>
                  v{version}
                </Badge>
              ) : null}
              {running ? <Badge variant="info">{t('stm.processBadge', { count: stream.processes?.count ?? 0 })}</Badge> : null}
              {ahead ? <Badge variant="warning">{t('stm.badgeUpdate')}</Badge> : null}
              {upToDate ? <Badge variant="outline">{t('stm.badgeCurrent')}</Badge> : null}
            </div>

            <p className="mt-1.5 max-w-2xl text-[13px] leading-5 text-muted-foreground">
              {canOpen
                ? running
                  ? t('stm.descRunning')
                  : t('stm.descInstalled')
                : stream.installed
                  ? t('stm.descBroken')
                  : t('stm.descMissing')}
            </p>

            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              {canOpen ? (
                <>
                  <Button variant="brand" size="lg" data-launch-stream onClick={launchStream}>
                    <Icon name={running ? 'play' : 'rocket'} size={17} />
                    {t('stm.openBtn')}
                  </Button>
                  {running ? (
                    <Button variant="surface" onClick={focusStream}>
                      <Icon name="maximize" size={16} />
                      {t('stm.focusBtn')}
                    </Button>
                  ) : null}
                  <Tooltip content={t('stm.restartTip')}>
                    <Button variant="ghost" onClick={async () => { await api.stream.restart(); await refreshStream(true); }}>
                      <Icon name="refresh" size={16} />
                      {t('stm.restartBtn')}
                    </Button>
                  </Tooltip>
                  <Button variant="ghost" onClick={() => refreshStream(true)}>
                    <Icon name="reload" size={16} />
                    {t('stm.recheckBtn')}
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="brand" onClick={() => openChannel('releases')}>
                    <Icon name="download" size={16} />
                    {t('stm.downloadBtn')}
                  </Button>
                  <Button variant="surface" onClick={() => openChannel('site')}>
                    <Icon name="globe" size={16} />
                    {t('stm.siteBtn')}
                  </Button>
                  <Button variant="ghost" onClick={() => openChannel('github')}>
                    <Icon name="terminal" size={16} />
                    GitHub
                  </Button>
                  <Button variant="ghost" onClick={() => refreshStream(true)}>
                    <Icon name="reload" size={16} />
                    {t('stm.recheckAgainBtn')}
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ------------------------------------------------------ install card */}
        <Card>
          <CardHeader>
            <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
              <Icon name="package" size={15} />
            </span>
            <div>
              <CardTitle>{t('stm.installTitle')}</CardTitle>
              <CardDescription>{t('stm.installDesc')}</CardDescription>
            </div>
            <CardAction>
              <Button size="sm" variant="ghost" onClick={checkUpdate} disabled={checking}>
                <Icon name={checking ? 'loader' : 'sparkles'} size={14} className={checking ? 'animate-spin' : ''} />
                {t('stm.checkUpdateBtn')}
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="grid gap-1.5">
            <Row label={t('stm.rowVersion')} value={stream.installed ? version : '–'} hint={stream.versionSource ? t('stm.rowSource', { source: stream.versionSource }) : ''} />
            <Row label={t('stm.rowPublisher')} value={stream.publisher || '–'} />
            <Row label={t('stm.rowLocation')} value={stream.installDir || '–'} mono title={stream.installDir} />
            <Row label={t('stm.rowExe')} value={stream.exePath ? stream.exePath.split(/[\\/]/).pop() : '–'} mono />
            <Row label={t('stm.rowSize')} value={stream.sizeMb ? `${stream.sizeMb} MB` : '–'} />
            <Row label={t('stm.rowUninstall')} value={stream.uninstallString ? t('stm.uninstallPresent') : '–'} />
            {latest?.update?.ok ? (
              <div className="mt-2 rounded-lg bg-muted/40 p-3 ring-1 ring-border/60">
                <div className="flex items-center gap-2 text-[12.5px] font-medium">
                  <Icon name="info" size={14} className="text-info" />
                  {t('stm.releaseVersion')} {latest.update.latest}
                  {latest.update.channel === 'early' ? <Badge variant="warning">early</Badge> : null}
                  {compareSemver(latest.update.latest, version) > 0 ? <Badge variant="destructive">{t('stm.badgeUpgrade')}</Badge> : <Badge variant="success">{t('stm.badgeMatch')}</Badge>}
                </div>
                {latest.update.notes ? <p className="mt-1.5 text-[12px] leading-5 text-muted-foreground">{latest.update.notes}</p> : null}
                <div className="mt-2 flex items-center gap-2">
                  <Button size="sm" variant="surface" onClick={() => openChannel('update', latest.update)}>
                    <Icon name="download" size={14} />
                    {t('stm.fetchInstaller')}
                  </Button>
                  {latest.update.sizeBytes ? <span className="text-[11.5px] text-muted-foreground">{fmtBytes(latest.update.sizeBytes)}</span> : null}
                </div>
              </div>
            ) : null}
            {stream.source?.found ? (
              <p className="mt-2 flex items-center gap-2 text-[12px] text-muted-foreground">
                <Icon name="folder" size={14} />
                {t('stm.sourceFound')} <code className="truncate">{stream.source.path}</code>
                <Badge variant="muted">v{stream.source.version}</Badge>
              </p>
            ) : null}
          </CardContent>
        </Card>

        {/* ---------------------------------------------------- process card */}
        <Card>
          <CardHeader>
            <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
              <Icon name="activity" size={15} />
            </span>
            <div>
              <CardTitle>{t('stm.procTitle')}</CardTitle>
              <CardDescription>{t('stm.procDesc')}</CardDescription>
            </div>
            <CardAction>
              <StatusDot tone={running ? 'success' : 'muted'} pulse={running} />
            </CardAction>
          </CardHeader>
          <CardContent className="grid gap-2">
            {running ? (
              <>
                <div className="flex items-center gap-3 rounded-lg bg-muted/40 p-3 ring-1 ring-border/60">
                  <div className="flex-1">
                    <div className="text-[13px] font-medium">{t('stm.procSummary', { count: stream.processes.count, mb: stream.processes.totalMemoryMb })}</div>
                    <div className="text-[11.5px] text-muted-foreground">{t('stm.mainPid', { pid: stream.processes.mainPid || '–' })}</div>
                  </div>
                  <div className="flex h-9 items-end gap-1">
                    {(stream.processes.rows ?? []).slice(0, 7).map((row) => (
                      <motion.span
                        key={row.pid}
                        initial={{ scaleY: 0.3 }}
                        animate={{ scaleY: Math.max(0.25, Math.min(1, (row.memoryMb ?? row.mb ?? 0) / 220)) }}
                        transition={{ type: 'spring', stiffness: 200, damping: 18 }}
                        className="w-2 origin-bottom rounded-sm brand-gradient"
                        title={`${row.name} · ${row.memoryMb ?? row.mb ?? 0} MB`}
                      />
                    ))}
                  </div>
                </div>
                <ul className="grid gap-1">
                  {(stream.processes.rows ?? []).slice(0, 6).map((row) => (
                    <li key={row.pid} className="flex items-center gap-2 text-[12.5px]">
                      <span className="truncate text-muted-foreground">{row.name}</span>
                      <span className="ml-auto tabular-nums text-muted-foreground/70">PID {row.pid}</span>
                      <Badge variant="muted">{row.memoryMb ?? row.mb ?? 0} MB</Badge>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="py-6 text-center text-[12.5px] text-muted-foreground">
                {canOpen ? t('stm.idleOpen') : t('stm.idleNone')}
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ---------------------------------------------------------- channels */}
      <Card>
        <CardHeader>
          <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
            <Icon name="cast" size={15} />
          </span>
          <div>
            <CardTitle>{t('stm.channelsTitle')}</CardTitle>
            <CardDescription>{t('stm.channelsDesc')}</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {[
            { key: 'site', label: 'novus-music.vercel.app', icon: 'globe' },
            { key: 'releases', label: t('stm.releasesLabel'), icon: 'download' },
            { key: 'github', label: 'GitHub', icon: 'terminal' },
            { key: 'manifest', label: 'update.json', icon: 'file-text' },
          ].map((channel) => (
            <Button key={channel.key} size="sm" variant="surface" onClick={() => openChannel(channel.key)}>
              <Icon name={channel.icon} size={14} />
              {channel.label}
            </Button>
          ))}
          {stream.installed ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                const res = await api.stream.reveal();
                if (res?.ok === false) toast.error(res.error);
              }}
            >
              <Icon name="folder" size={14} />
              {t('stm.revealBtn')}
            </Button>
          ) : null}
        </CardContent>
      </Card>

      {/* ------------------------------------------------------------ evidence */}
      <div>
        <SectionTitle icon="scan" title={t('stm.howTitle')} hint={t('stm.howHint')} />
        <ul className="mt-2 grid gap-1 text-[12px] text-muted-foreground sm:grid-cols-2">
          {(stream.evidence ?? []).map((line) => (
            <li key={line} className="flex items-center gap-2">
              <Icon name="check" size={13} className="text-success" />
              <code className="truncate" title={line}>{line}</code>
            </li>
          ))}
          {!stream.evidence?.length ? <li>{t('stm.noEvidence')}</li> : null}
        </ul>
      </div>
    </div>
  );
}

function Row({ label, value, hint, mono, title }) {
  return (
    <div className="flex items-center gap-3 border-b border-border/40 py-1.5 last:border-0">
      <span className="w-[110px] shrink-0 text-[12px] text-muted-foreground">{label}</span>
      <span className={cn('min-w-0 flex-1 truncate text-[13px]', mono && 'font-mono text-[12px]')} title={title ?? value}>
        {value}
      </span>
      {hint ? <span className="shrink-0 text-[11px] text-muted-foreground/80">{hint}</span> : null}
    </div>
  );
}
