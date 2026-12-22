import * as DialogPrimitive from '@radix-ui/react-dialog';
import { motion } from 'framer-motion';
import { useT } from '../../lib/i18n';
import { cn } from '../../lib/cn';
import { OverlayAnchor } from '../../lib/overlay';
import { Icon } from '../icons';

/**
 * shadcn Dialog. Radix owns focus trapping / Escape / a11y; framer-motion owns
 * the enter animation (exit is skipped because Radix unmounts immediately).
 */
export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({ className, children, title, description, footer, width = 'max-w-lg', ...props }) {
  const t = useT();
  return (
    <DialogPrimitive.Portal>
      {/* Content only exists while the dialog is open, so this mount is the overlay's
          lifetime — the embedded native page has to step aside for the whole dialog. */}
      <OverlayAnchor id="dialog" />
      {/* Scoped to the open state: Radix Presence keeps an element mounted until it sees
          `animationend`, and a closing backdrop with an always-on `animation-name` would
          never fire that event again — the dim layer would sit over the app forever. */}
      <DialogPrimitive.Overlay
        className={cn('fixed inset-0 z-50 bg-black/65 backdrop-blur-[3px]', 'data-[state=open]:motion-safe:animate-[fade_.16s_ease-out]')}
      />
      {/*
        Radix Content has to be the positioning wrapper itself. With `asChild` these
        classes were merged onto the animated panel, where `relative` beat `fixed
        inset-0` and the dialog fell out of the centre into the page flow.
        The wrapper ignores the pointer so a click on the dimmed area still lands on
        the Overlay and dismisses the dialog; the panel re-enables it.
      */}
      <DialogPrimitive.Content
        className={cn(
          'pointer-events-none fixed inset-0 z-50 grid place-items-center p-4 outline-none',
          className,
        )}
        {...props}
      >
        <motion.div
          initial={{ opacity: 0, y: 10, scale: 0.975 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.7 }}
          className={cn(
            'pointer-events-auto relative flex max-h-[min(86vh,760px)] w-full flex-col overflow-hidden',
            'rounded-2xl bg-popover text-popover-foreground ring-1 ring-border',
            'shadow-[0_40px_90px_-40px_rgb(0_0_0/0.95)]',
            width,
          )}
        >
          {(title || description) && (
            <div className="flex shrink-0 items-start gap-3 border-b border-border/70 px-5 py-4">
              <div className="grid gap-1">
                <DialogPrimitive.Title data-slot="dialog-title" className="text-[15px] font-semibold tracking-[-0.01em]">
                  {title}
                </DialogPrimitive.Title>
                {description ? (
                  <DialogPrimitive.Description className="text-[12.5px] text-muted-foreground">
                    {description}
                  </DialogPrimitive.Description>
                ) : null}
              </div>
              <DialogPrimitive.Close asChild>
                <button
                  type="button"
                  className="ml-auto grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
                  aria-label={t('common.close')}
                >
                  <Icon name="close" size={15} />
                </button>
              </DialogPrimitive.Close>
            </div>
          )}
          {children}
          {footer ? (
            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border/70 bg-muted/20 px-4 py-2.5">{footer}</div>
          ) : null}
        </motion.div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogBody({ className, ...props }) {
  return (
    <div
      data-slot="dialog-body"
      className={cn('scrollbar-thin min-h-0 flex-1 overflow-y-auto px-5 py-4', className)}
      {...props}
    />
  );
}
