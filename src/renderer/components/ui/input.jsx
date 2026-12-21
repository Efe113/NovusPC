import { cn } from '../../lib/cn';

/** Text input with the Novus inset surface treatment. */
export function Input({ className, ...props }) {
  return (
    <input
      data-slot="input"
      className={cn(
        'flex h-9 w-full min-w-0 rounded-lg border border-input bg-muted/40 px-3 py-1 text-sm text-foreground',
        'shadow-xs outline-none transition-[box-shadow,background,border-color]',
        'placeholder:text-muted-foreground/70 hover:border-border',
        'focus-visible:border-primary/60 focus-visible:bg-muted/70 focus-visible:ring-[3px] focus-visible:ring-ring/35',
        'disabled:cursor-not-allowed disabled:opacity-50',
        'file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium',
        className,
      )}
      {...props}
    />
  );
}

export function Textarea({ className, rows = 3, ...props }) {
  return (
    <textarea
      data-slot="textarea"
      rows={rows}
      className={cn(
        'flex w-full rounded-lg border border-input bg-muted/40 px-3 py-2 text-sm shadow-xs outline-none',
        'placeholder:text-muted-foreground/70 focus-visible:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-ring/35',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

/** Field wrapper: label + control + hint, the pattern the settings page uses. */
export function Field({ label, hint, children, className, htmlFor }) {
  return (
    <div className={cn('grid gap-1.5', className)}>
      {label ? (
        <label htmlFor={htmlFor} className="text-[12.5px] font-medium text-muted-foreground">
          {label}
        </label>
      ) : null}
      {children}
      {hint ? <p className="text-[11.5px] leading-4 text-muted-foreground/80">{hint}</p> : null}
    </div>
  );
}
