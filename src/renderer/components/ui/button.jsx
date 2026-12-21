import { Slot } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';
import { cn } from '../../lib/cn';

/**
 * shadcn Button, ported to the Novus token set.
 * `brand` is the Novus gradient call-to-action; `soft` is the default surface
 * button used across the hub cards.
 */
export const buttonVariants = cva(
  [
    'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium',
    'outline-none transition-[background,color,box-shadow,transform] duration-150',
    'focus-visible:ring-[3px] focus-visible:ring-ring/45',
    'disabled:pointer-events-none disabled:opacity-50',
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
    "data-[size=sm]:[&_svg]:size-3.5 data-[size=default]:[&_svg]:size-4 data-[size=lg]:[&_svg]:size-[18px]",
  ].join(' '),
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground shadow-sm hover:bg-primary/90',
        brand:
          'text-white shadow-[0_6px_22px_-10px_oklch(0.5_0.2_290)] brand-gradient hover:brightness-110',
        soft: 'bg-secondary text-secondary-foreground hover:bg-secondary/70',
        surface:
          'bg-card/70 text-card-foreground ring-1 ring-border/70 hover:bg-accent/60 hover:ring-border',
        outline: 'ring-1 ring-border bg-transparent text-foreground hover:bg-accent/50',
        ghost: 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
        destructive: 'bg-destructive/90 text-destructive-foreground hover:bg-destructive',
        success: 'bg-success/90 text-black hover:bg-success',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        sm: 'h-8 gap-1.5 px-2.5 text-[13px] data-[icon=inline-end]:pr-2',
        default: 'h-9 gap-2 px-3.5',
        lg: 'h-10 gap-2 px-5 text-[15px]',
        icon: 'size-9 p-0',
        'icon-sm': 'size-7 p-0 rounded-md',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export function Button({ className, variant, size, asChild = false, type = 'button', ...props }) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      type={asChild ? undefined : type}
      data-slot="button"
      data-size={size ?? 'default'}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
