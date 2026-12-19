import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const badgeVariants = cva(
  'cut-sm inline-flex items-center gap-1 px-2 py-0.5 font-display text-[11px] font-bold uppercase tracking-wider transition-colors [&_svg]:size-3',
  {
    variants: {
      variant: {
        default: 'bg-ember-500/15 text-ember-300',
        solid: 'bg-ember-500 text-ink-950',
        secondary: 'bg-white/[0.07] text-zinc-300',
        success: 'bg-emerald-500/15 text-emerald-300',
        warning: 'bg-amber-400/15 text-amber-300',
        destructive: 'bg-red-500/15 text-red-300',
        outline: 'border border-white/15 text-zinc-300',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

export function Badge({ className, variant, ...props }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
