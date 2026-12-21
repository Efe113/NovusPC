import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useT } from '../../lib/i18n';
import { Icon } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Switch, Tooltip } from '../ui/controls';
import { Skeleton } from '../ui/misc';

/* Copy lives in the dictionary (1.0.0); the table only carries the toggle contract. */
const ROWS = [
  { key: 'gameMode', toggle: true },
  { key: 'gameDvr', toggle: true },
  { key: 'appCapture', toggle: true },
  { key: 'hardwareGpuScheduling', toggle: false },
];

const isOn = (row, value) => {
  const n = Number(value);
  if (value === null || value === undefined || Number.isNaN(n)) return false;
  return row.key === 'gameMode' ? n === 1 || n === 2 : n === 1;
};

/**
 * Game boost (0.5.0): interactive toggles for the three HKCU switches the old
 * read-only card only displayed. HKLM hardware GPU scheduling stays visibly read-only.
 */
export default function GameBoost() {
  const t = useT();
  const [readout, setReadout] = useState(null);
  const [busyKey, setBusyKey] = useState(null);

  const load = useCallback(async () => {
    const next = await api.boost.readout().catch(() => null);
    if (next) setReadout(next);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const flip = async (row, label, next) => {
    if (busyKey) return;
    setBusyKey(row.key);
    const res = await api.procs.setToggle(row.key, next, true).catch((err) => ({ error: String(err?.message ?? err) }));
    if (res?.error) {
      toast.error(res.error);
    } else {
      setReadout((prev) => (prev ? { ...prev, [row.key]: next ? 1 : 0 } : prev));
      toast.success(t('gb.flip', { label, state: next ? t('gb.turnedOn') : t('gb.turnedOff') }), {
        description: res?.backup ? t('gb.backupDesc', { file: String(res.backup).split(/[\\/]/).pop() }) : t('gb.writtenDesc'),
      });
    }
    await load();
    setBusyKey(null);
  };

  return (
    <Card data-game-boost>
      <CardHeader>
        <span className="grid size-8 place-items-center rounded-lg bg-muted/50 ring-1 ring-border/60">
          <Icon name="zap" size={15} />
        </span>
        <div>
          <CardTitle>{t('gb.title')}</CardTitle>
          <CardDescription>{t('gb.desc')}</CardDescription>
        </div>
        <CardAction>
          <Tooltip content={t('gb.reloadTip')}>
            <Button size="icon-sm" variant="ghost" onClick={load} aria-label={t('gb.reloadAria')}>
              <Icon name="refresh" size={14} />
            </Button>
          </Tooltip>
        </CardAction>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-1.5">
        {!readout ? (
          <Skeleton className="h-28" />
        ) : (
          ROWS.map((row) => {
            const on = isOn(row, readout[row.key]);
            const raw = readout[row.key];
            const label = t(`gb.row.${row.key}`);
            const hint = t(`gb.hint.${row.key}`);
            return (
              <div
                key={row.key}
                data-game-row={row.key}
                data-game-state={on ? 'on' : 'off'}
                className="flex min-w-0 items-center gap-3 rounded-lg bg-muted/30 px-3 py-2 ring-1 ring-border/45"
              >
                <div className="min-w-0 flex-1 leading-tight">
                  <div className="truncate text-[13px]">{label}</div>
                  <div className="truncate text-[11px] text-muted-foreground" title={hint}>{hint}</div>
                </div>
                {row.toggle ? (
                  <Switch
                    data-game-toggle={row.key}
                    checked={on}
                    disabled={busyKey === row.key}
                    onCheckedChange={(next) => flip(row, label, next)}
                    aria-label={t('gb.aria', { label, state: on ? t('gb.offWord') : t('gb.onWord') })}
                  />
                ) : (
                  <Badge variant={raw === null || raw === undefined ? 'muted' : Number(raw) === 2 ? 'success' : 'warning'} data-game-readonly={row.key}>
                    {raw === null || raw === undefined ? t('gb.unknown') : Number(raw) === 2 ? t('gb.onTwo') : t('gb.offValue', { value: raw })}
                  </Badge>
                )}
              </div>
            );
          })
        )}
        <p className="text-[11px] leading-4 text-muted-foreground/80">
          {t('gb.footnote')}
        </p>
      </CardContent>
    </Card>
  );
}
