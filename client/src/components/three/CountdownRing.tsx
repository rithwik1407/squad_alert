import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useAfterIdle, useQuality } from './shared';

const CountdownRingScene = lazy(() => import('./CountdownRingScene'));

const WINDOW_MIN = 60;

/** Minutes left, refreshed every few seconds (the ring itself animates on its own). */
function useMinutesLeft(target: string) {
  const calc = () => Math.max(0, (new Date(target).getTime() - Date.now()) / 60_000);
  const [m, setM] = useState(calc);
  useEffect(() => { const t = setInterval(() => setM(calc()), 5_000); return () => clearInterval(t); }); // eslint-disable-line react-hooks/exhaustive-deps
  return m;
}

/**
 * Wraps the Home countdown in a 3D ring that fills over the last hour, brightens in the last 10 minutes and pulses
 * in the last 2. The digits sit above the ring at all times. Still version: a CSS conic ring with the same fill.
 */
export function CountdownRing({ target, children, className }: { target: string; children: ReactNode; className?: string }) {
  const quality = useQuality();
  const idle = useAfterIdle(300);
  const left = useMinutesLeft(target);
  const progress = Math.min(1, Math.max(0.02, 1 - left / WINDOW_MIN));
  const hot = left <= 10;
  const pulse = left <= 2;
  return (
    <div className={cn('relative isolate px-6 py-7 sm:px-8', className)}>
      <div aria-hidden className="pointer-events-none absolute -inset-x-6 -inset-y-10 -z-10 sm:-inset-x-10">
        {quality === 'still' || !idle ? (
          <div className={cn('absolute inset-x-[6%] inset-y-[22%] rounded-[50%] p-[3px] [mask:linear-gradient(#000_0_0)_content-box_exclude,linear-gradient(#000_0_0)]',
            pulse && quality !== 'still' && 'animate-pulse')}
            style={{ background: `conic-gradient(from 200deg, rgb(var(--ember-${hot ? 300 : 500})) ${progress * 360}deg, rgba(255,255,255,.08) 0)` }} />
        ) : (
          <Suspense fallback={null}><CountdownRingScene target={target} windowMin={WINDOW_MIN} /></Suspense>
        )}
      </div>
      {children}
      <span className="sr-only">{left <= 2 ? 'Starting in under 2 minutes' : left <= 10 ? 'Starting in under 10 minutes' : ''}</span>
    </div>
  );
}
