import * as SelectPrimitive from '@radix-ui/react-select';
import { useMemo, useState } from 'react';
import { tNow, useT } from '../../lib/i18n';
import { cn } from '../../lib/cn';
import { useOverlay } from '../../lib/overlay';
import { Icon } from '../icons';

/**
 * Compact Radix Select used for browsers, modes, categories and tab structures.
 *
 * Two things a stock select does not have to get right here:
 * - the popup registers itself while it is up (see lib/overlay), so the embedded
 *   native page steps aside instead of eating the bottom of the list;
 * - the panel is sized from the trigger, scrolls internally and marks the active row,
 *   because several of these lists are the only place that state is editable.
 *
 * @param {{ value: string, onChange: (v: string) => void, options: {value: string, label: string, dot?: string, hint?: string, icon?: string}[] }} props
 */
export function Select({
  value,
  onChange,
  options = [],
  placeholder,
  className,
  triggerIcon,
  contentClassName,
  ariaLabel,
  triggerTitle,
  /** Stable hook for the shot harness and the self test: labels are copy, this is not. */
  marker,
  align = 'center',
  width = 'auto',
}) {
  // Radix keeps the content children mounted while the list is closed, so the open flag
  // — not a mount — is what has to drive the overlay registration (see lib/overlay).
  const t = useT();
  const [open, setOpen] = useState(false);
  useOverlay(open, 'select');

  return (
    <SelectPrimitive.Root value={value} onValueChange={onChange} open={open} onOpenChange={setOpen}>
      <SelectPrimitive.Trigger
        data-select={marker || undefined}
        aria-label={ariaLabel}
        title={triggerTitle}
        className={cn(
          'group/select flex h-9 min-w-0 items-center gap-1.5 rounded-lg bg-secondary/70 px-2.5 text-[13px] text-secondary-foreground',
          'ring-1 ring-border/70 transition-colors hover:bg-secondary',
          'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/45 data-[state=open]:bg-secondary',
          className,
        )}
      >
        {triggerIcon ? <Icon name={triggerIcon} size={14} className="shrink-0 opacity-70" /> : null}
        <SelectPrimitive.Value placeholder={placeholder ?? t('topbar.select')} />
        <SelectPrimitive.Icon className="ml-auto shrink-0 opacity-60 transition-transform duration-150 group-data-[state=open]/select:rotate-180">
          <Icon name="chevron-down" size={13} />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          align={align}
          collisionPadding={12}
          data-select-content
          className={cn(
            'relative z-50 flex max-h-[min(66vh,440px)] flex-col overflow-hidden rounded-xl bg-popover p-1 text-popover-foreground',
            // The panel is absolutely positioned, so it sizes to its rows: never narrower
            // than the trigger (a long browser name must not shrink below the button the
            // user just pressed) and never wider than the window.
            width === 'trigger'
              ? 'w-[var(--radix-select-trigger-width)]'
              : 'min-w-[max(280px,var(--radix-select-trigger-width))] max-w-[min(520px,calc(100vw-32px))]',
            // The enter animation is scoped to the open state on purpose: Radix Presence
            // decides whether to wait for `animationend` by looking at the computed
            // animation-name of the *closing* element, and an always-on `animate-[fade]`
            // class made it wait for an event that had already fired — the closed panel
            // stayed mounted (and kept the embedded page hidden).
            'ring-1 ring-border shadow-[0_24px_60px_-24px_rgb(0_0_0/0.9)] data-[state=open]:motion-safe:animate-[fade_.14s_ease-out]',
            contentClassName,
          )}
        >
          <SelectPrimitive.Viewport className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                title={option.hint || option.label}
                className={cn(
                  'relative flex cursor-pointer select-none items-center gap-2 rounded-lg py-1.5 pl-2 pr-7 text-[13px] outline-none',
                  'data-[highlighted]:bg-accent data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
                )}
              >
                {option.dot ? <span className="size-2 shrink-0 rounded-full" style={{ background: option.dot }} /> : null}
                {option.icon ? <Icon name={option.icon} size={13} className="shrink-0 opacity-70" /> : null}
                <span className="min-w-0 flex-1 truncate">
                  <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                </span>
                {option.hint ? (
                  <span
                    data-select-hint
                    className="hidden shrink-0 truncate text-[11px] text-muted-foreground sm:block"
                  >
                    {option.hint}
                  </span>
                ) : null}
                <SelectPrimitive.ItemIndicator className="absolute right-1.5 grid size-4 place-items-center text-primary">
                  <Icon name="check" size={13} strokeWidth={2.6} />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

/**
 * How a link may be opened. Only the ids reach the store, so the words live in `mode.*`
 * and both selects build their list through `useOpenModes`.
 */
export const OPEN_MODE_VALUES = ['normal', 'window', 'app', 'private'];

/** For badges and lists that render a stored mode outside a component's `t`. */
export const openModeLabel = (value) => tNow(`mode.${value}`) ?? value;

export function useOpenModes() {
  const t = useT();
  return useMemo(() => OPEN_MODE_VALUES.map((value) => ({ value, label: t(`mode.${value}`) })), [t]);
}
