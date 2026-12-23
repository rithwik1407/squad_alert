import { useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BellRing, Check, Clock, Radio, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { Match, Member, NotificationLog } from '@/lib/types';
import { timeIST } from '@/lib/time';
import { cn } from '@/lib/utils';
import { Avatar } from './ui';
import { useRunning } from './three/shared';

/*
 * Alert radar (admin): a tilted 3D radar plate (CSS 3D, no WebGL needed) with a pulse travelling out to each
 * picked player. Each player's status comes straight from the server's notification log: "Sent" only once the
 * server has recorded it as sent (never guessed), "Failed" / "Skipped" as recorded, otherwise "Waiting".
 */

type Status = 'sent' | 'failed' | 'skipped' | 'waiting' | 'queued';

const CHANNEL: Record<string, string> = { fcm: 'push', telegram: 'Telegram', whatsapp: 'WhatsApp', none: '' };

function latestSquadLog(logs: NotificationLog[], userId: string) {
  // Logs come newest first. The squad ping (or a later room / selection update) is what this player got.
  return logs.find((l) => l.userId === userId && (l.kind === 'squad' || l.kind === 'selected' || l.kind === 'room'));
}

const short = (ign: string) => ign.replace(/^RARE\s*[|丨]\s*/i, '');

export function RadarPulse({ m, members }: { m: Match; members: Member[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const running = useRunning(ref);
  const pinged = Boolean(m.notifiedAt) || m.status === 'notified' || m.status === 'live' || m.status === 'done';
  const q = useQuery({
    queryKey: ['logs', m.id], queryFn: () => api.matchLogs(m.id).then((r) => r.logs),
    enabled: pinged, refetchInterval: (query) => {
      const logs = query.state.data ?? [];
      const ids = m.squad?.selectedIds ?? [];
      return ids.some((id) => !latestSquadLog(logs, id)) ? 4_000 : false;
    },
  });
  const ids = m.squad?.selectedIds ?? [];
  if (!m.squad?.confirmed || ids.length === 0) return null;

  const rows = ids.map((id) => {
    const p = members.find((x) => x.id === id);
    const log = q.data ? latestSquadLog(q.data, id) : undefined;
    const status: Status = !pinged ? 'queued' : log ? log.status : 'waiting';
    const via = log ? [log.channel, ...(log.alsoVia ?? [])].map((c) => CHANNEL[c]).filter(Boolean) : [];
    return { id, p, status, via, error: log?.error ?? null };
  });
  const sweeping = pinged && rows.some((r) => r.status === 'waiting');
  const counts = { sent: rows.filter((r) => r.status === 'sent').length, failed: rows.filter((r) => r.status === 'failed').length };

  return (
    <section ref={ref} aria-labelledby="radar-h" className={cn('radar glass gborder overflow-hidden p-4 sm:p-5', !running && 'radar-paused')}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="radar-h" className="flex items-center gap-2 text-xl font-bold uppercase text-white"><Radio className="h-5 w-5 text-ember-400" aria-hidden />Alert radar</h2>
        <p className="font-mono text-xs text-zinc-400" aria-live="polite">
          {!pinged ? <>Ping goes out at <span className="text-ember-300">{timeIST(m.notifyAt)}</span></>
            : <><span className="text-emerald-300">{counts.sent}</span>/{rows.length} sent{counts.failed > 0 && <> · <span className="text-red-300">{counts.failed} failed</span></>}</>}
        </p>
      </div>
      <div className="grid items-center gap-5 sm:grid-cols-[minmax(0,15rem)_1fr]">
        {/* Tilted radar plate */}
        <div aria-hidden className="mx-auto -my-9 aspect-square w-full max-w-[15rem] [perspective:700px] sm:my-0">
          <div className="relative h-full w-full [transform:rotateX(52deg)] [transform-style:preserve-3d]">
            <div className="absolute inset-0 rounded-full border border-ember-400/30 bg-[radial-gradient(circle,rgb(var(--ember-500)/.12),transparent_70%)]" />
            <div className="absolute inset-[18%] rounded-full border border-ember-400/20" />
            <div className="absolute inset-[36%] rounded-full border border-ember-400/20" />
            {pinged && <div className={cn('radar-sweep absolute inset-0 rounded-full', !sweeping && 'opacity-30')} />}
            {sweeping && [0, 1, 2].map((i) => <span key={i} className="radar-ring absolute inset-0 rounded-full border-2 border-ember-400" style={{ animationDelay: `${i * 0.7}s` }} />)}
            <span className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-ember-400 shadow-[0_0_16px_rgb(var(--ember-500))]" />
            {rows.map((r, i) => {
              const a = (i / rows.length) * Math.PI * 2 - Math.PI / 2;
              const x = 50 + Math.cos(a) * 40; const y = 50 + Math.sin(a) * 40;
              return (
                <span key={r.id}>
                  {/* The pulse travelling out to this player while we wait for the server */}
                  {r.status === 'waiting' && <span className="radar-packet absolute h-2 w-2 rounded-full bg-ember-300 shadow-[0_0_10px_rgb(var(--ember-400))]"
                    style={{ ['--tx' as string]: `${(x - 50) * 2.4}%`, ['--ty' as string]: `${(y - 50) * 2.4}%`, left: 'calc(50% - 4px)', top: 'calc(50% - 4px)', animationDelay: `${i * 0.25}s` }} />}
                  <span className={cn('absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-ink-950',
                    r.status === 'sent' ? 'bg-emerald-400 shadow-[0_0_14px_rgb(52_211_153/.8)]' : r.status === 'failed' ? 'bg-red-400' : r.status === 'skipped' ? 'bg-zinc-500' : 'bg-ember-500/60')}
                    style={{ left: `${x}%`, top: `${y}%` }} />
                </span>
              );
            })}
          </div>
        </div>
        {/* The real statuses, always readable */}
        <ul className="grid gap-2 sm:grid-cols-2">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 rounded-xl border border-white/[0.07] bg-black/30 p-2.5">
              <Avatar name={r.p?.ign ?? '?'} src={r.p?.avatar} size={36} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-display text-sm font-bold uppercase text-white">{r.p ? short(r.p.ign) : 'Player'}</p>
                <p className={cn('flex items-center gap-1 text-xs',
                  r.status === 'sent' ? 'text-emerald-300' : r.status === 'failed' ? 'text-red-300' : r.status === 'skipped' ? 'text-zinc-400' : 'text-ember-300')}>
                  {r.status === 'sent' && <><Check className="h-3.5 w-3.5" aria-hidden />Sent{r.via.length ? ` via ${r.via.join(' + ')}` : ''}</>}
                  {r.status === 'failed' && <><X className="h-3.5 w-3.5" aria-hidden /><span className="truncate" title={r.error ?? undefined}>Failed{r.error ? `: ${r.error}` : ''}</span></>}
                  {r.status === 'skipped' && <>Skipped (no alert channel)</>}
                  {r.status === 'waiting' && <><Clock className="h-3.5 w-3.5" aria-hidden />Waiting for the server…</>}
                  {r.status === 'queued' && <><BellRing className="h-3.5 w-3.5" aria-hidden />Queued for {timeIST(m.notifyAt)}</>}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
