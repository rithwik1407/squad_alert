import { lazy, Suspense, useState } from 'react';
import { CREST_SRC } from '../Crest';
import { cn } from '@/lib/utils';
import { useAfterIdle, useQuality } from './shared';

// three.js only downloads once the page is usable (its own chunk, never in the main bundle).
const HeroScene = lazy(() => import('./HeroScene'));

/**
 * The still version of the hero (same composition, pure CSS so it follows the accent colour):
 * shown at once, kept for reduced motion / no WebGL / weak phones, and cross-faded into the 3D scene.
 */
export function HeroStill({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn('pointer-events-none absolute inset-0 grid place-items-center', className)}>
      <div className="relative aspect-square h-[88%] max-h-full">
        <span className="absolute inset-[8%] rounded-full bg-[radial-gradient(closest-side,rgb(var(--ember-500)/.42),transparent)]" />
        {/* Orbit rings */}
        <span className="absolute left-[4%] right-[4%] top-[36%] h-[24%] rotate-[-14deg] rounded-[50%] border border-ember-400/70 shadow-[0_0_14px_rgb(var(--ember-500)/.5)]" />
        <span className="absolute left-[-2%] right-[-2%] top-[40%] h-[18%] rotate-[12deg] rounded-[50%] border border-ember-300/40" />
        {/* Platform */}
        <span className="absolute bottom-[8%] left-[24%] right-[24%] h-[9%] rounded-[50%] border-2 border-ember-400/80 bg-[radial-gradient(closest-side,rgb(var(--ember-600)/.55),transparent)] shadow-[0_0_30px_rgb(var(--ember-500)/.6)]" />
        {/* Shield + crest */}
        <span className="absolute inset-x-[29%] top-[17%] bottom-[19%] bg-ember-400/80 [clip-path:polygon(11%_0,89%_0,100%_9%,100%_62%,50%_100%,0_62%,0_9%)]" />
        <span className="absolute inset-x-[29.6%] top-[17.6%] bottom-[19.8%] bg-gradient-to-b from-ink-800 to-ink-950 [clip-path:polygon(11%_0,89%_0,100%_9%,100%_62%,50%_100%,0_62%,0_9%)]" />
        <img src={CREST_SRC} alt="" className="absolute left-[31%] top-[24%] w-[38%] drop-shadow-[0_0_18px_rgb(var(--ember-500)/.7)]" />
        {/* Five players: four lit, one dim */}
        {[[7, 50], [22, 70], [78, 70], [93, 50], [50, 7]].map(([x, y], i) => (
          <span key={i} className={cn('absolute h-[4.5%] w-[4.5%] -translate-x-1/2 -translate-y-1/2 rounded-full',
            i < 4 ? 'bg-ember-300 shadow-[0_0_16px_4px_rgb(var(--ember-500)/.8)]' : 'bg-zinc-700')} style={{ left: `${x}%`, top: `${y}%` }} />
        ))}
      </div>
    </div>
  );
}

/** Landing hero visual: still first, then the live 3D scene fades in over it once loaded. */
export function Hero3D({ className }: { className?: string }) {
  const quality = useQuality();
  const idle = useAfterIdle(150);
  const [ready, setReady] = useState(false);
  const live = quality !== 'still' && idle;
  return (
    <div className={cn('relative', className)} aria-hidden>
      <HeroStill className={cn('transition-opacity duration-700', ready && 'opacity-0')} />
      {live && (
        <Suspense fallback={null}>
          <div className={cn('absolute inset-0 transition-opacity duration-700', ready ? 'opacity-100' : 'opacity-0')}>
            <HeroScene quality={quality} onReady={() => requestAnimationFrame(() => setReady(true))} />
          </div>
        </Suspense>
      )}
    </div>
  );
}
