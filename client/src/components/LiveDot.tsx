import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';
import { cn } from '@/lib/utils';

/** Green "LIVE" pip while the instant-update stream is connected; grey "SYNC" while it falls back to checking. */
export function LiveDot({ live, className, label = true }: { live: boolean; className?: string; label?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn('inline-flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-[0.18em]', live ? 'text-emerald-400' : 'text-zinc-500', className)}
          role="status" aria-label={live ? 'Live: changes appear instantly' : 'Syncing every few seconds'}>
          <span className="relative flex h-2 w-2">
            {live && <span className="absolute inline-flex h-full w-full animate-live-ping rounded-full bg-emerald-400" />}
            <span className={cn('relative inline-flex h-2 w-2 rounded-full', live ? 'bg-emerald-400 shadow-[0_0_8px_rgb(52_211_153/.9)]' : 'bg-zinc-600')} />
          </span>
          {label && (live ? 'LIVE' : 'SYNC')}
        </span>
      </TooltipTrigger>
      <TooltipContent>{live ? 'Live: teammates\u2019 changes appear instantly' : 'Reconnecting: checking for changes every few seconds'}</TooltipContent>
    </Tooltip>
  );
}
