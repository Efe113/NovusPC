import * as SeparatorPrimitive from '@radix-ui/react-separator';
import * as ScrollAreaPrimitive from '@radix-ui/react-scroll-area';
import { cn } from '../../lib/cn';
import { Icon } from '../icons';

/* Separator --------------------------------------------------------------- */

export function Separator({ className, orientation = 'horizontal', decorative = true, ...props }) {
  return (
    <SeparatorPrimitive.Root
      data-slot="separator"
      decorative={decorative}
      orientation={orientation}
      className={cn(
        'shrink-0 bg-border/70',
        orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px',
        className,
      )}
      {...props}
    />
  );
}

/* ScrollArea -------------------------------------------------------------- */

export function ScrollArea({ className, viewportClassName, children, ...props }) {
  return (
    <ScrollAreaPrimitive.Root data-slot="scroll-area" className={cn('relative overflow-hidden', className)} {...props}>
      <ScrollAreaPrimitive.Viewport
        className={cn('scrollbar-thin size-full rounded-[inherit]', viewportClassName)}
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollAreaPrimitive.Scrollbar
        orientation="vertical"
        className="flex w-2 touch-none select-none p-0.5 transition-colors"
      >
        <ScrollAreaPrimitive.Thumb className="relative flex-1 rounded-full bg-muted-foreground/30" />
      </ScrollAreaPrimitive.Scrollbar>
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  );
}

/* Skeleton ---------------------------------------------------------------- */

export function Skeleton({ className, ...props }) {
  return (
    <div
      data-slot="skeleton"
      className={cn(
        'animate-shimmer rounded-lg bg-muted/60',
        'bg-[linear-gradient(100deg,transparent_20%,rgb(255_255_255/0.09)_42%,transparent_64%)] bg-[length:220%_100%]',
        className,
      )}
      {...props}
    />
  );
}

/* Kbd --------------------------------------------------------------------- */

export function Kbd({ className, children, ...props }) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        'pointer-events-none inline-flex h-5 min-w-5 items-center justify-center gap-0.5 rounded-[6px] px-1.5',
        'border border-border/80 bg-muted/70 font-mono text-[10.5px] font-medium text-muted-foreground',
        'shadow-[inset_0_-1px_0_rgb(0_0_0/0.25)]',
        className,
      )}
      {...props}
    >
      {children}
    </kbd>
  );
}

/** Small state dot with an optional pulse — used for Stream/process status. */
export function StatusDot({ tone = 'muted', pulse = false, className }) {
  const toneClass =
    tone === 'success'
      ? 'bg-success'
      : tone === 'warn'
        ? 'bg-warning'
        : tone === 'danger'
          ? 'bg-destructive'
          : tone === 'info'
            ? 'bg-info'
            : 'bg-muted-foreground';
  return (
    <span className={cn('relative inline-flex size-2 shrink-0 items-center justify-center', className)}>
      <span className={cn('size-2 rounded-full', toneClass)} />
      {pulse ? <span className={cn('absolute size-2 rounded-full animate-pulse-ring', toneClass)} /> : null}
    </span>
  );
}

/** Empty state with icon, headline, hint and an action slot. */
export function EmptyState({ icon = 'search', title, hint, action, className }) {
  return (
    <div className={cn('grid place-items-center gap-3 rounded-xl border border-dashed border-border/70 px-6 py-12 text-center', className)}>
      <span className="grid size-11 place-items-center rounded-xl bg-muted/60 text-muted-foreground ring-1 ring-border/60">
        <Icon name={icon} size={20} />
      </span>
      <div className="grid gap-1">
        <p className="text-[14px] font-medium">{title}</p>
        {hint ? <p className="max-w-sm text-[12.5px] leading-5 text-muted-foreground">{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

/** Section heading used inside pages for grouping. */
export function SectionTitle({ icon, title, hint, action, className }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      {icon ? (
        <span className="grid size-7 place-items-center rounded-lg bg-muted/60 text-muted-foreground ring-1 ring-border/60">
          <Icon name={icon} size={14} />
        </span>
      ) : null}
      <div className="grid leading-tight">
        <h2 className="text-[13.5px] font-semibold">{title}</h2>
        {hint ? <span className="text-[11.5px] text-muted-foreground">{hint}</span> : null}
      </div>
      {action ? <div className="ml-auto flex items-center gap-2">{action}</div> : null}
    </div>
  );
}
