import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { api } from '../../lib/api';
import { useNovus } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { EVENTS, emit, listen } from '../../lib/bus';
import { cn } from '../../lib/cn';
import { Icon } from '../icons';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Checkbox, Tooltip } from '../ui/controls';
import { Dialog, DialogBody, DialogContent } from '../ui/dialog';

/**
 * +18 motor denetimi (1.4.5).
 *
 * Üç yüzeyde de aynı düğme kullanılır — üst şerit, Arama Laboratuvarı, Ayarlar → motorlar — ama
 * bildirim kutusu yalnızca bir kere çizilir (`AdultGate`, App.jsx). Aynı diyalogtan üç tane açılırsa
 * Radix ikisini de portala basar ve kullanıcı aynı metni iki kez onaylamaya çalışır.
 *
 * Onay iki katmanlı ve ikisi de gerekli:
 *  • arayüz: onay kutusu işaretlenmeden düğme basılamaz (`disabled`),
 *  • ana süreç: `confirm !== true` ise isteği reddeder (`src/main/adult.js`).
 * Yani bildirim kutusu atlanarak kapının arkasındaki motorlar listeye getirilemez; kapatmak ise
 * her zaman tek tıktır.
 */

/** Kapıyı tekleyen ortak yol: kapatmak doğrudan, açmak onay diyalogu üzerinden. */
async function setGate(on, confirm, { refreshData, t }) {
  const res = await api.engines.setAdult(on, confirm).catch((err) => ({ error: String(err?.message ?? err) }));
  if (res?.error) {
    toast.error(res.error);
    return false;
  }
  await refreshData();
  if (on) toast.success(t('adult.onToast', { count: Number(res?.status?.shown) || 0 }));
  else toast.info(t('adult.offToast'));
  return true;
}

/** Düğmenin kendisi. Kapalıyken yalnızca onay diyalogunu çağırır, açıkken tek tıkla geri gizler. */
export default function AdultControl({ className, label = true }) {
  const t = useT();
  const { data, refreshData } = useNovus();
  const status = data?.adult ?? {};
  const unlocked = status.unlocked === true;
  const count = Number(status.total) || 0;
  const [busy, setBusy] = useState(false);

  const press = async () => {
    /* Gizlemek onay istemez: kapıdan çıkmak her zaman tek tık. */
    if (!unlocked) {
      emit(EVENTS.adultAsk);
      return;
    }
    if (busy) return;
    setBusy(true);
    await setGate(false, false, { refreshData, t });
    setBusy(false);
  };

  return (
    <Tooltip content={unlocked ? t('adult.tipUnlocked') : t('adult.tipLocked', { count })}>
      <button
        type="button"
        data-adult-toggle
        data-adult-on={unlocked ? '1' : '0'}
        onClick={press}
        disabled={busy}
        aria-pressed={unlocked}
        className={cn(
          'flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-semibold tracking-[0.02em] ring-1 transition-colors',
          unlocked
            ? 'bg-destructive/15 text-destructive ring-destructive/45 hover:bg-destructive/25'
            : 'text-muted-foreground ring-border/60 hover:bg-accent/60 hover:text-foreground',
          className,
        )}
      >
        <Icon name={busy ? 'loader' : unlocked ? 'eye-off' : 'shield-ban'} size={12} className={busy ? 'animate-spin' : ''} />
        {label ? t('adult.badge') : null}
      </button>
    </Tooltip>
  );
}

/**
 * Tek onay diyalogu. Şeritteki, Arama Laboratuvarı'ndaki ve Ayarlar'daki düğme aynı olayı yollar;
 * kural bir kere burada çizilir.
 */
export function AdultGate() {
  const t = useT();
  const { data, refreshData } = useNovus();
  const count = Number(data?.adult?.total) || 0;
  const [open, setOpen] = useState(false);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => listen(EVENTS.adultAsk, () => {
    setAck(false);
    setOpen(true);
  }), []);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await setGate(true, true, { refreshData, t });
    setBusy(false);
    if (ok) setOpen(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        data-adult-gate
        title={t('adult.gateTitle')}
        description={t('adult.gateDesc', { count })}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>{t('common.cancel')}</Button>
            <Button
              variant="destructive"
              data-adult-confirm
              disabled={!ack || busy}
              onClick={confirm}
            >
              <Icon name={busy ? 'loader' : 'shield-ban'} size={14} className={busy ? 'animate-spin' : ''} />
              {t('adult.gateConfirm')}
            </Button>
          </>
        )}
      >
        <DialogBody className="grid gap-3 text-[12.5px]">
          <ul className="grid gap-2">
            {[t('adult.point1', { count }), t('adult.point2'), t('adult.point3'), t('adult.point4')].map((line) => (
              <li key={line} className="flex gap-2 text-muted-foreground">
                <span className="mt-0.5 shrink-0 text-warning"><Icon name="triangle-alert" size={13} /></span>
                <span>{line}</span>
              </li>
            ))}
          </ul>
          <div className="rounded-lg bg-muted/40 px-3 py-2.5 ring-1 ring-border/60">
            <ul className="grid gap-1.5">
              {[t('adult.reassure1'), t('adult.reassure2'), t('adult.reassure3')].map((line) => (
                <li key={line} className="flex gap-2">
                  <span className="mt-0.5 shrink-0 text-success"><Icon name="check" size={12} /></span>
                  <span className="text-muted-foreground">{line}</span>
                </li>
              ))}
            </ul>
          </div>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg bg-card/60 px-3 py-2.5 ring-1 ring-border/70 transition-colors hover:bg-accent/40">
            <Checkbox
              data-adult-ack
              checked={ack}
              onCheckedChange={(value) => setAck(value === true)}
              className="mt-0.5"
            />
            <span className="text-[12.5px] leading-5">{t('adult.ack')}</span>
          </label>
          {!ack ? <div className="text-[11.5px] text-muted-foreground">{t('adult.needAck')}</div> : null}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Kapı açıldıktan sonra kalıcı tek satırlık bildirim: liste gerçekten +18 görünüyor ve
 * aynı yerden tek tıkla geri kapanıyor.
 */
export function AdultNotice({ className }) {
  const t = useT();
  const { data, refreshData } = useNovus();
  const status = data?.adult ?? {};
  const shown = Number(status.shown) || 0;
  const [busy, setBusy] = useState(false);
  if (status.unlocked !== true || !shown) return null;
  return (
    <div className={cn('flex flex-wrap items-center gap-2 rounded-lg bg-destructive/10 px-2.5 py-1.5 text-[11.5px] text-muted-foreground ring-1 ring-destructive/30', className)} data-adult-notice>
      <Badge variant="destructive" className="px-1.5 py-0 text-[10.5px]">{t('adult.badge')}</Badge>
      <span>{t('adult.notice', { count: shown })}</span>
      <Button
        size="sm"
        variant="ghost"
        className="ml-auto h-7 px-2 text-[11.5px]"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await setGate(false, false, { refreshData, t });
          setBusy(false);
        }}
      >
        <Icon name="eye-off" size={12} />
        {t('adult.hide')}
      </Button>
    </div>
  );
}

/** Motor satırına/çubuğuna konan küçük +18 işareti; kapalıyken bu satırlar zaten görünmez. */
export function AdultTag({ className }) {
  const t = useT();
  return (
    <Badge variant="destructive" data-adult-tag className={cn('px-1.5 py-0 text-[10px] font-semibold', className)}>
      {t('adult.badge')}
    </Badge>
  );
}
