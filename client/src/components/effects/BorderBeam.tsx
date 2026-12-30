import { cn } from '@/lib/utils';

/**
 * Magic UI-style border beam: a short streak of the accent colour that runs around a card's edge.
 * Put it inside a `relative` element with rounded corners; it follows the parent's radius.
 * The spin is a CSS animation, so the app's reduced-motion rule stops it.
 */
export function BorderBeam({ className, duration = 6 }: { className?: string; duration?: number }) {
  return (
    <span aria-hidden className={cn('border-beam', className)}>
      <span className="border-beam-spin" style={{ animationDuration: `${duration}s` }} />
    </span>
  );
}
