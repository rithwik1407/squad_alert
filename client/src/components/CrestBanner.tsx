import { useRef } from 'react';
import { CREST_SRC } from './Crest';
import { cn } from '@/lib/utils';
import { useRunning } from './three/shared';

/*
 * Top-of-Home RARE banner for everyone (admin and players): the real crest swaying in 3D with a breathing glow,
 * a light glint, two orbit rings crossing in front of and behind it, and rising embers. Pure CSS 3D (transforms
 * and opacity on the compositor), so Home keeps a single WebGL canvas (the countdown ring). Accent-coloured,
 * paused off screen, still for reduced motion.
 */
export function CrestBanner({ team, className }: { team?: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const running = useRunning(ref);
  return (
    <div ref={ref} aria-hidden className={cn('crest-banner relative mx-auto mb-2 flex h-[170px] items-center justify-center sm:h-[200px]', !running && 'cb-paused', className)}>
      <div className="cb-glow" />
      <div className="cb-scene">
        <div className="cb-ring cb-ring-a"><i /></div>
        <div className="cb-ring cb-ring-b"><i /></div>
        <div className="cb-logo">
          <img src={CREST_SRC} alt="" draggable={false} />
          <span className="cb-glint"><i /></span>
        </div>
      </div>
      <div className="cb-embers">{Array.from({ length: 10 }, (_, i) => <b key={i} style={{ left: `${8 + i * 9.3}%`, animationDelay: `${(i * 0.37) % 2.6}s`, animationDuration: `${2.4 + (i % 4) * 0.45}s` }} />)}</div>
      {team && <p className="absolute bottom-0 font-display text-sm font-bold uppercase tracking-[0.45em] text-white/80">{team}</p>}
    </div>
  );
}
