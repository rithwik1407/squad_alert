import { useRef, type HTMLAttributes, type PointerEvent } from 'react';
import { motion, useMotionTemplate, useMotionValue, useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

/**
 * Aceternity-style spotlight card: a soft accent glow that follows the pointer over the card.
 * With reduced motion it stays as a still glow in the top corner.
 */
export function SpotlightCard({ className, children, size = 320, ...p }: HTMLAttributes<HTMLDivElement> & { size?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const x = useMotionValue(size * 0.4);
  const y = useMotionValue(-size * 0.2);
  const bg = useMotionTemplate`radial-gradient(${size}px circle at ${x}px ${y}px, rgb(var(--ember-500) / .16), transparent 70%)`;
  function move(e: PointerEvent<HTMLDivElement>) {
    if (reduce || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    x.set(e.clientX - r.left);
    y.set(e.clientY - r.top);
  }
  return (
    // isolate + -z-10 keeps the glow above the card's own background but under its content,
    // so absolutely placed children (a BorderBeam) still line up with the card's edge.
    <div ref={ref} onPointerMove={move} className={cn('relative isolate overflow-hidden', className)} {...p}>
      <motion.span aria-hidden className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit]" style={{ background: bg }} />
      {children}
    </div>
  );
}
