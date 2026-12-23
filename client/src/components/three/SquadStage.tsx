import { lazy, Suspense } from 'react';
import { Avatar } from '../ui';
import { cn } from '@/lib/utils';
import { useAfterIdle, useQuality } from './shared';
import type { StagePlayer } from './SquadScene';

const SquadScene = lazy(() => import('./SquadScene'));

const short = (ign: string) => ign.replace(/^RARE\s*[|丨]\s*/i, '');

/** Still version of the stage (no WebGL / reduced motion / weak phone): same cards, lifted or sunk, no motion. */
function StageStill({ players, selected, full, locked }: { players: StagePlayer[]; selected: string[]; full: boolean; locked: boolean }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center gap-2 px-3 sm:gap-4">
      {players.slice(0, 6).map((p) => {
        const idx = selected.indexOf(p.id);
        const bench = idx < 0 && (full || locked);
        return (
          <div key={p.id} className={cn('relative w-[18%] max-w-[120px] overflow-hidden rounded-xl border bg-ink-900 transition-transform',
            idx >= 0 ? '-translate-y-3 border-ember-400/70 shadow-[0_0_24px_rgb(var(--ember-500)/.45)]' : 'border-white/10',
            bench && 'translate-y-3 opacity-35 grayscale')}>
            <div className="aspect-[3/4] w-full [&>*]:!h-full [&>*]:!w-full [&>*]:!rounded-none"><Avatar name={p.ign} src={p.avatar} size={120} /></div>
            <p className="truncate px-1.5 py-1 font-display text-[11px] font-bold uppercase text-white">{short(p.ign)}</p>
            {idx >= 0 && <span className="absolute right-1 top-1 rounded bg-ember-500 px-1 font-display text-[10px] font-bold text-ink-950">P{idx + 1}</span>}
          </div>
        );
      })}
    </div>
  );
}

/**
 * The 3D squad stage at the top of the picker. Decorative and tappable; the roster list below it is still the
 * accessible way to pick (keyboard, screen readers), so the canvas is hidden from assistive tech.
 */
export function SquadStage({ players, selected, full, locked, shock, onPick, className }: {
  players: StagePlayer[]; selected: string[]; full: boolean; locked: boolean; shock: number; onPick: (id: string) => void; className?: string;
}) {
  const quality = useQuality();
  const idle = useAfterIdle(100);
  return (
    <div className={cn('relative overflow-hidden rounded-2xl border border-white/[0.07] bg-[radial-gradient(ellipse_at_50%_0%,rgb(var(--ember-500)/.14),transparent_70%)]', className)} aria-hidden>
      {quality === 'still' || !idle
        ? <StageStill players={players} selected={selected} full={full} locked={locked} />
        : <Suspense fallback={<StageStill players={players} selected={selected} full={full} locked={locked} />}>
            <SquadScene players={players} selected={selected} full={full} locked={locked} shock={shock} onPick={onPick} />
          </Suspense>}
    </div>
  );
}
