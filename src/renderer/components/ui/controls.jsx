import * as SwitchPrimitive from '@radix-ui/react-switch';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import * as ProgressPrimitive from '@radix-ui/react-progress';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cn } from '../../lib/cn';
import { Icon } from '../icons';

/* Switch ------------------------------------------------------------------ */

export function Switch({ className, ...props }) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent',
        'bg-muted ring-1 ring-inset ring-border/70 transition-colors outline-none',
        'data-[state=checked]:bg-primary data-[state=checked]:ring-primary/40',
        'disabled:cursor-not-allowed disabled:opacity-50',
        'focus-visible:ring-[3px] focus-visible:ring-ring/45',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        className={cn(
          'pointer-events-none block size-4 rounded-full bg-white shadow-sm ring-0 transition-transform',
          'data-[state=checked]:translate-x-[18px] data-[state=unchecked]:translate-x-[2px]',
        )}
      />
    </SwitchPrimitive.Root>
  );
}

/* Checkbox ---------------------------------------------------------------- */

export function Checkbox({ className, ...props }) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        'size-[17px] shrink-0 rounded-[5px] border border-input bg-muted/50 outline-none transition-colors',
        'data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground',
        'focus-visible:ring-[3px] focus-visible:ring-ring/45 disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator className="grid place-items-center text-current">
        <Icon name="check" size={12} strokeWidth={3} />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

/* Progress ---------------------------------------------------------------- */

export function Progress({ value = 0, className, indicatorClassName, ...props }) {
  const clamped = Math.min(100, Math.max(0, Number(value) || 0));
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={clamped}
      className={cn('relative h-2 w-full overflow-hidden rounded-full bg-muted/70 ring-1 ring-inset ring-border/60', className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        className={cn('h-full rounded-full transition-[width] duration-500 ease-out brand-gradient', indicatorClassName)}
        style={{ width: `${clamped}%` }}
      />
    </ProgressPrimitive.Root>
  );
}

/** Meter with an inline percentage — used by the RAM/CPU gauges. */
export function Meter({ value, label, tone = 'brand', className }) {
  const clamped = Math.min(100, Math.max(0, Number(value) || 0));
  const toneClass =
    tone === 'danger' || clamped > 88
      ? 'bg-destructive'
      : tone === 'warn' || clamped > 70
        ? 'bg-warning'
        : tone === 'success'
          ? 'bg-success'
          : 'brand-gradient';
  return (
    <div className={cn('grid gap-1.5', className)}>
      {label ? (
        <div className="flex items-baseline justify-between text-[11.5px] text-muted-foreground">
          <span>{label}</span>
          <span className="font-medium text-foreground/85 tabular-nums">{clamped}%</span>
        </div>
      ) : null}
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted/70">
        <div className={cn('h-full rounded-full transition-[width] duration-500 ease-out', toneClass)} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

/* Slider ------------------------------------------------------------------ */

/**
 * Range control for the Design Studio (1.1.0).
 *
 * A native `<input type="range">` rather than another Radix primitive: it is keyboard, pointer and
 * screen-reader complete on its own, and the filled track is painted from one custom property. The
 * API matches the rest of this file — a single value and one change handler.
 */
export function Slider({ min = 0, max = 100, step = 1, value, onValueChange, className, ...props }) {
  const span = Number(max) - Number(min) || 1;
  const filled = Math.min(100, Math.max(0, ((Number(value) - Number(min)) / span) * 100));
  return (
    <input
      type="range"
      data-slot="slider"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(event) => onValueChange?.(Number(event.target.value))}
      style={{ '--slider-pct': `${filled}%` }}
      className={cn('w-full', className)}
      {...props}
    />
  );
}

/* Tooltip ----------------------------------------------------------------- */

export function TooltipProvider({ children, delay = 260 }) {
  return <TooltipPrimitive.Provider delayDuration={delay}>{children}</TooltipPrimitive.Provider>;
}

export function Tooltip({ content, children, side = 'top' }) {
  if (!content) return children;
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={7}
          className={cn(
            'z-50 max-w-[16rem] rounded-md px-2.5 py-1.5 text-[12px] leading-4',
            'bg-popover text-popover-foreground ring-1 ring-border shadow-lg',
            'data-[state=delayed-open]:animate-[fade_.12s_ease-out]',
          )}
        >
          {content}
          <TooltipPrimitive.Arrow className="fill-popover" />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
