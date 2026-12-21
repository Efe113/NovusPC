import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { cn } from '../../lib/cn';
import { Icon } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Tooltip } from '../ui/controls';
import { EmptyState } from '../ui/misc';

/**
 * Network diagnostics (0.7.0): a quick ping and a route trace against any host, run
 * through the Windows ping.exe / tracert.exe in src/main/netdiag.js. The host is
 * sanitized in main before it ever reaches a shell, and Turkish/English ping output is
 * parsed into avg/min/max + loss so the readout is numbers, not a wall of text.
 */
export default function NetDiag() {
  const t = useT();
  const [host, setHost] = useState('1.1.1.1');
  const [busy, setBusy] = useState('');
  const [ping, setPing] = useState(null);
  const [trace, setTrace] = useState(null);

  const run = useCallback(async (kind) => {
    const target = host.trim();
    if (!target) return toast.error(t('net.needHost'));
    setBusy(kind);
    try {
      if (kind === 'ping') {
        const res = await api.net.ping(target, 4);
        if (res?.error) { toast.error(res.error); setPing(res); } else { setPing(res); }
      } else {
        const res = await api.net.trace(target, 15);
        if (res?.error) toast.error(res.error);
        setTrace(res);
      }
    } catch (err) {
      const message = String(err?.message ?? err);
      toast.error(message);
      if (kind === 'ping') setPing({ error: message }); else setTrace({ error: message });
    } finally {
      setBusy('');
    }
  }, [host, t]);

  const lossTone = (loss) => (loss >= 20 ? 'destructive' : loss > 0 ? 'warning' : 'success');
  const avg = ping?.avg;

  return (
    <Card data-net-card>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="wifi" size={15} />
        </span>
        <div className="min-w-0">
          <CardTitle>{t('net.title')}</CardTitle>
          <CardDescription>{t('net.desc')}</CardDescription>
        </div>
        <CardAction className="flex items-center gap-1.5">
          <div className="relative w-[168px]">
            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground">
              <Icon name="globe" size={13} />
            </span>
            <Input
              data-net-host
              value={host}
              onChange={(event) => setHost(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter' && !busy) run('ping'); }}
              placeholder={t('net.hostPlaceholder')}
              className="h-8 pl-8 font-mono text-[12.5px]"
              spellCheck={false}
            />
          </div>
          <Button size="sm" variant="surface" onClick={() => run('ping')} disabled={Boolean(busy)} data-net-ping>
            <Icon name={busy === 'ping' ? 'loader' : 'activity'} size={14} className={busy === 'ping' ? 'animate-spin' : ''} />
            {t('net.ping')}
          </Button>
          <Tooltip content={t('net.traceTip')}>
            <Button size="sm" variant="ghost" onClick={() => run('trace')} disabled={Boolean(busy)} data-net-trace>
              <Icon name={busy === 'trace' ? 'loader' : 'route'} size={14} className={busy === 'trace' ? 'animate-spin' : ''} />
              {t('net.trace')}
            </Button>
          </Tooltip>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-2">
        {!ping && !trace ? (
          <EmptyState icon="wifi" title={t('net.emptyTitle')} hint={t('net.emptyHint')} />
        ) : null}

        {ping?.error ? (
          <p className="text-[12.5px] text-destructive" data-net-error>{ping.error}</p>
        ) : ping ? (
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" data-net-ping-result>
            {[
              { label: t('net.avg'), value: avg !== undefined ? `${avg} ms` : '–', strong: true },
              { label: t('net.min'), value: ping.min !== undefined ? `${ping.min} ms` : '–' },
              { label: t('net.max'), value: ping.max !== undefined ? `${ping.max} ms` : '–' },
              { label: t('net.loss'), value: `%${ping.loss ?? 0}`, tone: lossTone(ping.loss ?? 0) },
            ].map((cell) => (
              <div key={cell.label} className="rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/45">
                <div className="text-[11px] text-muted-foreground">{cell.label}</div>
                <div className={cn('mt-0.5 text-[14px] font-semibold tabular-nums', cell.strong && 'text-primary')}>{cell.value}</div>
              </div>
            ))}
            <div className="col-span-2 flex items-center gap-2 text-[11.5px] text-muted-foreground sm:col-span-4">
              <Badge variant={lossTone(ping.loss ?? 0)} data-net-loss>{ping.replied ?? 0}/{ping.sent ?? 4} {t('net.replied')}</Badge>
              <span className="truncate" title={ping.host}>{ping.host}</span>
            </div>
          </div>
        ) : null}

        {trace?.error ? (
          <p className="text-[12.5px] text-destructive" data-net-trace-error>{trace.error}</p>
        ) : trace?.hops?.length ? (
          <div className="scrollbar-thin max-h-[220px] overflow-y-auto rounded-lg ring-1 ring-border/45" data-net-trace-result>
            {trace.hops.map((hop) => (
              <div key={hop.hop} className="flex items-center gap-2 border-b border-border/40 px-3 py-1.5 text-[12px] last:border-0">
                <span className="w-6 shrink-0 text-right tabular-nums text-muted-foreground/70">{hop.hop}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]" title={hop.host}>{hop.host || '*'}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">{hop.ms !== undefined ? `${hop.ms} ms` : t('net.timeout')}</span>
              </div>
            ))}
          </div>
        ) : null}

        <p className="text-[11px] leading-4 text-muted-foreground/80">
          {t('net.note')}
        </p>
      </CardContent>
    </Card>
  );
}
