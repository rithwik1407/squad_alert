import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/** shadcn/ui Button in the RARE style: `default` is the cut-corner ember button, the rest are quieter. */
export const buttonVariants = cva(
  'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap font-display font-bold uppercase tracking-wider transition-[color,background-color,border-color,box-shadow,transform,filter] duration-200 ease-out active:scale-[.96] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'btn-primary',
        secondary: 'rounded-md border border-white/10 bg-white/5 text-zinc-100 hover:bg-white/10',
        outline: 'rounded-md border border-ember-400/40 bg-transparent text-ember-300 hover:bg-ember-500/10',
        ghost: 'rounded-md text-zinc-300 hover:bg-white/[0.06] hover:text-white',
        destructive: 'rounded-md border border-red-400/20 bg-red-500/10 text-red-200 hover:bg-red-500/20',
        link: 'text-ember-400 underline-offset-4 hover:underline normal-case tracking-normal',
      },
      size: {
        default: 'h-10 px-4 text-[15px]',
        sm: 'h-8 px-3 text-xs',
        lg: 'h-12 px-6 text-base',
        icon: 'h-9 w-9 rounded-md p-0',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading, children, disabled, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp ref={ref} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
        {asChild ? children : <>{loading && <Loader2 className="animate-spin" aria-hidden />}{children}</>}
      </Comp>
    );
  },
);
Button.displayName = 'Button';
