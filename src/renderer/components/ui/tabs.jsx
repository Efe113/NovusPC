import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cn } from '../../lib/cn';

/** shadcn Tabs. `pill` is the Novus segmented look, `line` the page sub-nav. */
export const Tabs = TabsPrimitive.Root;

export function TabsList({ className, variant = 'pill', ...props }) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      data-variant={variant}
      className={cn(
        'inline-flex items-center gap-1',
        variant === 'pill' && 'rounded-xl bg-muted/50 p-1 ring-1 ring-border/60',
        variant === 'line' && 'w-full justify-start border-b border-border/70 px-1',
        className,
      )}
      {...props}
    />
  );
}

export function TabsTrigger({ className, ...props }) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        'relative inline-flex h-8 items-center justify-center gap-2 rounded-lg px-3 text-[13px] font-medium whitespace-nowrap',
        'text-muted-foreground transition-[color,background,box-shadow] outline-none',
        'hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40',
        'data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm',
        'data-[state=active]:ring-1 data-[state=active]:ring-border',
        '[&>svg]:size-4 [&_svg]:shrink-0',
        className,
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn('flex-1 outline-none data-[state=active]:animate-none', className)}
      {...props}
    />
  );
}
