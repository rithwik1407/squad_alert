import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Magic UI-style shimmer button: the accent button with a light sweep running across it.
 * The sweep is CSS, so it stops under reduced motion. `done` turns it into a quiet confirmed state.
 */
export const ShimmerButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean; done?: boolean }>(
  ({ className, children, loading, done, disabled, type = 'button', ...p }, ref) => (
    <button ref={ref} type={type} disabled={disabled || loading} aria-busy={loading || undefined}
      className={cn(
        'relative isolate inline-flex h-12 items-center justify-center gap-2 overflow-hidden rounded-xl px-6 font-display text-[17px] font-bold uppercase tracking-wider transition-[transform,filter,background-color] duration-200 active:scale-[.97] disabled:cursor-not-allowed [&_svg]:size-4',
        done ? 'bg-ink-800 text-emerald-300 ring-1 ring-emerald-400/30' : 'bg-ember-500 text-ink-950 shadow-glow hover:brightness-110 disabled:opacity-50',
        className,
      )} {...p}>
      {!done && <span aria-hidden className="shimmer-sweep" />}
      {loading && <Loader2 className="animate-spin" aria-hidden />}
      {children}
    </button>
  ),
);
ShimmerButton.displayName = 'ShimmerButton';
