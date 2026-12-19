import * as React from 'react';
import { Drawer as DrawerPrimitive } from 'vaul';
import { cn } from '@/lib/utils';

/** Swipe-down bottom drawer (vaul), for phone-first pickers and details. */
export const Drawer = ({ shouldScaleBackground = false, ...props }: React.ComponentProps<typeof DrawerPrimitive.Root>) => (
  <DrawerPrimitive.Root shouldScaleBackground={shouldScaleBackground} {...props} />
);
export const DrawerTrigger = DrawerPrimitive.Trigger;
export const DrawerClose = DrawerPrimitive.Close;

export const DrawerContent = React.forwardRef<React.ElementRef<typeof DrawerPrimitive.Content>, React.ComponentPropsWithoutRef<typeof DrawerPrimitive.Content>>(
  ({ className, children, ...props }, ref) => (
    <DrawerPrimitive.Portal>
      <DrawerPrimitive.Overlay className="fixed inset-0 z-[90] bg-black/70" />
      <DrawerPrimitive.Content
        ref={ref}
        data-lenis-prevent
        className={cn('fixed inset-x-0 bottom-0 z-[91] mx-auto flex max-h-[92dvh] max-w-lg flex-col rounded-t-2xl border-t border-white/10 bg-ink-900 pb-[max(1rem,env(safe-area-inset-bottom))] outline-none', className)}
        {...props}
      >
        <div className="mx-auto mt-3 h-1.5 w-12 shrink-0 rounded-full bg-white/15" />
        <div className="overflow-y-auto overscroll-contain px-5 pt-3">{children}</div>
      </DrawerPrimitive.Content>
    </DrawerPrimitive.Portal>
  ),
);
DrawerContent.displayName = 'DrawerContent';

export const DrawerHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn('flex flex-col gap-1 pb-3', className)} {...props} />
);
export const DrawerTitle = React.forwardRef<React.ElementRef<typeof DrawerPrimitive.Title>, React.ComponentPropsWithoutRef<typeof DrawerPrimitive.Title>>(
  ({ className, ...props }, ref) => <DrawerPrimitive.Title ref={ref} className={cn('font-display text-lg font-bold uppercase tracking-wide text-white', className)} {...props} />,
);
DrawerTitle.displayName = 'DrawerTitle';
export const DrawerDescription = React.forwardRef<React.ElementRef<typeof DrawerPrimitive.Description>, React.ComponentPropsWithoutRef<typeof DrawerPrimitive.Description>>(
  ({ className, ...props }, ref) => <DrawerPrimitive.Description ref={ref} className={cn('text-sm text-muted-foreground', className)} {...props} />,
);
DrawerDescription.displayName = 'DrawerDescription';
