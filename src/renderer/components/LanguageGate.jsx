import { useEffect, useRef, useState } from 'react';
import { LANG_NAMES, setLang, useT } from '../lib/i18n';
import { useNovus } from '../lib/store';
import { Button } from './ui/button';
import { Dialog, DialogBody, DialogContent } from './ui/dialog';
import { Icon } from './icons';

/**
 * First-run language question (0.9.0).
 *
 * The dictionary default is Turkish, but the app is installed on machines whose Windows is
 * English — so the very first launch asks once instead of guessing twice. The answer is written
 * to `settings.lang` together with `langAsked`, which is what makes the question unrepeatable;
 * changing the language later is a Settings card, not a re-install.
 *
 * Both harness modes (`--selftest`, `--shot=`) are skipped through the `harness` flag that
 * `snapshot()` sends, because a modal dialog would sit in front of every screenshot and make
 * the DOM probes measure the wrong tree. The one exception is the `langgate` screenshot, which
 * asks for the dialog on purpose through `langGate` — otherwise it could never be photographed,
 * since `langAsked` is already true on a machine that has run the app before.
 */
export default function LanguageGate() {
  const t = useT();
  const { data, settings, setSettings } = useNovus();
  const [open, setOpen] = useState(false);
  // The photographed variant must not re-open after an answer lands in the settings write-back.
  const forced = useRef(false);

  useEffect(() => {
    if (!data) return;
    if (data.langGate) {
      if (forced.current) return;
      forced.current = true;
      setOpen(true);
      return;
    }
    if (!settings.langAsked && !data.harness) setOpen(true);
  }, [data, settings.langAsked]);

  const choose = (next) => {
    // Switch the interface right away; the write below is what makes it survive a restart.
    setLang(next);
    setSettings({ lang: next, langAsked: true });
    setOpen(false);
  };

  // A locale like "en-GB" is offered by its language part only.
  const detected = String(data?.systemLocale ?? '').slice(0, 2).toLowerCase();
  const suggested = LANG_NAMES[detected] ? detected : 'tr';

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        title={t('lang.askTitle')}
        description={t('lang.systemDetected', { locale: data?.systemLocale ?? 'tr' })}
        width="max-w-md"
        data-lang-gate="1"
      >
        <DialogBody className="grid gap-3">
          <p className="text-[13px] leading-relaxed text-muted-foreground">{t('lang.askDesc')}</p>
          <div className="grid gap-2">
            {['tr', 'en'].map((code) => (
              <Button
                key={code}
                variant={code === suggested ? 'brand' : 'outline'}
                className="h-11 justify-between px-4"
                onClick={() => choose(code)}
                data-lang-choice={code}
              >
                <span className="flex items-center gap-2.5">
                  <Icon name="languages" size={16} />
                  {/* Endonyms only: a language must be recognisable before it can be picked. */}
                  <span className="text-[13.5px] font-medium">{LANG_NAMES[code]}</span>
                </span>
                <span className="text-[11.5px] opacity-70">{code === suggested ? t('lang.suggested') : code.toUpperCase()}</span>
              </Button>
            ))}
          </div>
          <p className="text-[11.5px] text-muted-foreground/80">{t('lang.cardDesc')}</p>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
