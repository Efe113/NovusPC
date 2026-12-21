import { cn } from '../../lib/cn';

/** shadcn Card: rounded surface with optional header/action/content/footer. */
export function Card({ className, glass = false, hover = false, ...props }) {
  return (
    <div
      data-slot="card"
      className={cn(
        'relative flex flex-col gap-5 overflow-hidden rounded-xl text-card-foreground',
        glass ? 'glass' : 'bg-card',
        'ring-1 ring-border/70 shadow-[0_1px_0_0_rgb(255_255_255/0.04)_inset,0_18px_40px_-28px_rgb(0_0_0/0.9)]',
        hover && 'transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:ring-border',
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }) {
  return <div data-slot="card-header" className={cn('flex items-start gap-3 px-5 pt-4', className)} {...props} />;
}

export function CardTitle({ className, ...props }) {
  return <h3 data-slot="card-title" className={cn('text-[15px] leading-6 font-semibold tracking-[-0.01em]', className)} {...props} />;
}

export function CardDescription({ className, ...props }) {
  return <p data-slot="card-description" className={cn('text-[13px] leading-5 text-muted-foreground', className)} {...props} />;
}

export function CardAction({ className, ...props }) {
  return <div data-slot="card-action" className={cn('ml-auto flex items-center gap-1.5', className)} {...props} />;
}

export function CardContent({ className, ...props }) {
  return <div data-slot="card-content" className={cn('px-5 pb-4 pt-0', className)} {...props} />;
}

export function CardFooter({ className, ...props }) {
  return <div data-slot="card-footer" className={cn('flex items-center gap-2 px-5 pb-4', className)} {...props} />;
}
