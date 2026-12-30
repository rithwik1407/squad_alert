import { useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, History, Layers, Loader2, Search, Trophy } from 'lucide-react';
import { api } from '@/lib/api';
import { list } from '@/lib/motion';
import { dayIST } from '@/lib/time';
import type { Match } from '@/lib/types';
import { seriesKey } from '@/lib/useScrims';
import { useAuth } from '@/context/AuthContext';
import { Card, Skeleton, cx } from './ui';
import { MatchCard } from './MatchCard';
import { EmptyState } from './EmptyState';

/**
 * Match history: every finished match, newest first, by day and then by scrim / tournament.
 * Players see the matches they were picked for; the admin sees all of them.
 */

export interface SeriesBlock { key: string; name: string; matches: Match[] }

/** Cluster matches that share a scrim / tournament name (case and punctuation ignored), in first-seen order. */
export function bySeries(ms: Match[]): SeriesBlock[] {
  const out = new Map<string, SeriesBlock>();
  for (const m of ms) {
    const name = m.tournamentName.trim() || m.title;
    const key = seriesKey(name) || m.id;
    const g = out.get(key) ?? { key, name, matches: [] };
    g.matches.push(m);
    out.set(key, g);
  }
  return [...out.values()];
}

export function SeriesGroup({ g }: { g: SeriesBlock }) {
  const [open, setOpen] = useState(true);
  const placed = g.matches.filter((m) => m.placement);
  const best = placed.length ? Math.min(...placed.map((m) => m.placement!)) : null;
  return (
    <div className="rounded-2xl border border-white/[0.06] bg-white/[0.015] p-2 sm:p-3">
      <button className="flex w-full items-center gap-2 px-1 pb-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Layers className="h-4 w-4 shrink-0 text-ember-400" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-semibold text-white">{g.name}</span>
        {best && <span className="rounded-md bg-ember-500/15 px-1.5 font-mono text-[11px] text-ember-300">best #{best}</span>}
        <span className="text-xs text-zinc-500">{g.matches.length} {g.matches.length === 1 ? 'match' : 'matches'}</span>
        <ChevronDown className={cx('h-4 w-4 shrink-0 text-zinc-500 transition-transform duration-200', !open && '-rotate-90')} aria-hidden />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div key="body" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }} className="overflow-hidden">
            <motion.div variants={list} initial="initial" animate="animate" className="grid gap-3 p-0.5 md:grid-cols-2">
              {g.matches.map((m) => <MatchCard key={m.id} m={m} />)}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const FILTERS = [
  { k: 'all', label: 'All' },
  { k: 'scrim', label: 'Scrims' },
  { k: 'tournament', label: 'Tournaments' },
] as const;

export default function MatchHistory() {
  const { user } = useAuth();
  const [kind, setKind] = useState<(typeof FILTERS)[number]['k']>('all');
  const [q, setQ] = useState('');
  const h = useInfiniteQuery({
    queryKey: ['matches', 'history'],
    queryFn: ({ pageParam }) => api.matchHistory(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore && last.matches.length ? last.matches[last.matches.length - 1].startAt : undefined),
  });

  const all = useMemo(() => (h.data?.pages ?? []).flatMap((p) => p.matches).filter((m) => m.status !== 'cancelled'), [h.data]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((m) => (kind === 'all' || m.type === kind) && (!needle || `${m.title} ${m.tournamentName} ${m.map}`.toLowerCase().includes(needle)));
  }, [all, kind, q]);
  const groups = useMemo(() => Object.entries(shown.reduce<Record<string, Match[]>>((acc, m) => {
    (acc[dayIST(m.startAt)] ??= []).push(m);
    return acc;
  }, {})).map(([day, ms]) => [day, bySeries(ms)] as const), [shown]);

  const placed = shown.filter((m) => m.placement);
  const best = placed.length ? Math.min(...placed.map((m) => m.placement!)) : null;
  const avg = placed.length ? (placed.reduce((a, m) => a + m.placement!, 0) / placed.length).toFixed(1) : null;
  const wins = placed.filter((m) => m.placement === 1).length;

  return (
    <div>
      <div className="mb-4">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-ember-400"><History className="h-3.5 w-3.5" aria-hidden />Past matches</p>
        <h1 className="mt-1 font-display text-3xl font-bold uppercase text-white">History</h1>
        <p className="mt-1 text-sm text-zinc-400">{user?.isAdmin || user?.role === 'captain' ? 'Every finished match of the team.' : 'Every match you were picked for.'} Tap one for its squad, results and stats.</p>
      </div>

      <div className="mb-4 grid grid-cols-4 gap-2">
        {[
          ['Matches', String(shown.length)], ['Wins', String(wins)], ['Best', best ? `#${best}` : '–'], ['Avg place', avg ?? '–'],
        ].map(([label, v]) => (
          <div key={label} className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-2 py-2.5 text-center">
            <p className="font-display text-xl font-bold leading-none text-white">{v}</p>
            <p className="mt-1 text-[10px] uppercase tracking-wider text-zinc-500">{label}</p>
          </div>
        ))}
      </div>

      <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div role="tablist" aria-label="Kind of match" className="inline-flex rounded-xl bg-white/[0.04] p-1">
          {FILTERS.map((f) => (
            <button key={f.k} role="tab" aria-selected={kind === f.k} onClick={() => setKind(f.k)}
              className={cx('relative rounded-lg px-3.5 py-1.5 text-sm font-semibold', kind === f.k ? 'text-ink-950' : 'text-zinc-400 hover:text-white')}>
              {kind === f.k && <motion.span layoutId="hist-f" className="absolute inset-0 rounded-lg bg-gradient-to-b from-ember-400 to-ember-500" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
              <span className="relative">{f.label}</span>
            </button>
          ))}
        </div>
        <label className="relative flex-1">
          <span className="sr-only">Search history</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search scrim, tournament or map" className="input h-10 w-full !pl-9" />
        </label>
      </div>

      {h.isLoading ? <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div> :
        !shown.length ? <Card><EmptyState title="Nothing here yet" text={q || kind !== 'all' ? 'No finished match matches this filter.' : 'Finished matches show up here with their results.'} /></Card> : (
          <div className="space-y-6">
            {groups.map(([day, series]) => (
              <section key={day}>
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-zinc-500">{day}</h2>
                <div className="space-y-3">{series.map((g) => <SeriesGroup key={g.key} g={g} />)}</div>
              </section>
            ))}
          </div>
        )}

      {h.hasNextPage && (
        <button type="button" onClick={() => void h.fetchNextPage()} disabled={h.isFetchingNextPage}
          className="mx-auto mt-6 flex h-11 items-center gap-2 rounded-xl border border-white/10 px-5 text-sm font-semibold text-zinc-200 hover:bg-white/5 disabled:opacity-60">
          {h.isFetchingNextPage ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Trophy className="h-4 w-4 text-ember-400" aria-hidden />}
          {h.isFetchingNextPage ? 'Loading…' : 'Load older matches'}
        </button>
      )}
    </div>
  );
}
