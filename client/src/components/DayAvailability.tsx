import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { CalendarCheck, Check, Clock, Flame, HelpCircle, Moon, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { DayBoard, DayChoice } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Avatar } from './ui';
import { useToast } from './Toast';

/*
 * Daily scrim availability: each player answers every day (Full scrims / EG 9–11 / Late / Maybe / Not available),
 * and the whole team sees who is in for what, with photos. The admin sees the board; players also get the buttons.
 */

export const CHOICES: Record<DayChoice, { label: string; hint: string; icon: typeof Flame; tone: string; ring: string }> = {
  full: { label: 'Full scrims', hint: 'Every match', icon: Flame, tone: 'text-emerald-300', ring: 'border-emerald-400/60 bg-emerald-500/15 shadow-[0_0_20px_-6px_rgb(52_211_153/.7)]' },
  eg: { label: 'EG 9–11 PM', hint: 'EG scrims only', icon: Clock, tone: 'text-ember-300', ring: 'border-ember-400/70 bg-ember-500/15 shadow-[0_0_20px_-6px_rgb(var(--ember-500)/.8)]' },
  late: { label: 'Late scrims', hint: 'After 11 PM', icon: Moon, tone: 'text-sky-300', ring: 'border-sky-400/60 bg-sky-500/15 shadow-[0_0_20px_-6px_rgb(56_189_248/.7)]' },
  maybe: { label: 'Maybe', hint: 'Will confirm later', icon: HelpCircle, tone: 'text-amber-300', ring: 'border-amber-400/60 bg-amber-500/15' },
  off: { label: 'Not available', hint: "Can't play today", icon: X, tone: 'text-red-300', ring: 'border-red-400/50 bg-red-500/10' },
};
const ORDER: DayChoice[] = ['full', 'eg', 'late', 'maybe', 'off'];

const short = (ign: string) => ign.replace(/^RARE\s*[|丨]\s*/i, '');

function dayLabel(d: string, i: number) {
  if (i === 0) return 'Today';
  if (i === 1) return 'Tomorrow';
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
}

export function useDayBoard(date?: string) {
  return useQuery({ queryKey: ['dayavail', date ?? 'today'], queryFn: () => api.dayAvailability(date) });
}

/** True once the signed-in player has answered for today. */
export function useAnsweredToday() {
  const q = useDayBoard();
  return q.data ? Boolean(q.data.mine) : true;
}

export function DayAvailabilityCard({ canAnswer = true, className }: { canAnswer?: boolean; className?: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const today = useDayBoard();
  const [date, setDate] = useState<string | undefined>(undefined);
  const q = useDayBoard(date);
  const data = q.data ?? (date ? undefined : today.data);
  const days = today.data?.days ?? [];
  const [saving, setSaving] = useState<DayChoice | null>(null);

  async function choose(choice: DayChoice) {
    if (!data) return;
    const key = ['dayavail', date ?? 'today'];
    const prev = qc.getQueryData<DayBoard>(key);
    setSaving(choice);
    // Show it at once; the server confirms (and the live stream tells teammates).
    qc.setQueryData<DayBoard>(key, (d) => d && { ...d, mine: { choice, note: d.mine?.note ?? '' } });
    try {
      await api.setDayAvailability(data.date, choice);
      toast.success(`${CHOICES[choice].label} · ${dayLabel(data.date, days.indexOf(data.date))}`);
      void qc.invalidateQueries({ queryKey: ['dayavail'] });
    } catch (e) {
      qc.setQueryData(key, prev);
      toast.error(e);
    } finally {
      setSaving(null);
    }
  }

  const board = data?.board ?? [];
  const groups = ORDER.map((c) => ({ c, people: board.filter((p) => p.choice === c) }));
  const waiting = board.filter((p) => !p.choice);
  const mine = data?.mine?.choice ?? null;

  return (
    <section aria-labelledby="dayavail-h" className={cn('glass gborder p-4 sm:p-5', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="dayavail-h" className="flex items-center gap-2 text-xl font-bold uppercase text-white">
          <CalendarCheck className="h-5 w-5 text-ember-400" aria-hidden />Scrim availability
        </h2>
        <p className="font-mono text-xs text-zinc-400">{board.length - waiting.length}/{board.length} answered</p>
      </div>

      {/* Day tabs */}
      <div role="tablist" aria-label="Day" className="no-scrollbar -mx-1 mt-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {days.map((d, i) => {
          const active = (date ?? days[0]) === d;
          const answered = today.data?.myDays[d];
          return (
            <button key={d} role="tab" aria-selected={active} type="button" onClick={() => setDate(i === 0 ? undefined : d)}
              className={cn('flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3 font-display text-sm font-bold uppercase tracking-wide transition-colors',
                active ? 'border-ember-400/60 bg-ember-500/15 text-ember-200' : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-zinc-200')}>
              {dayLabel(d, i)}
              {canAnswer && answered && <Check className={cn('h-3.5 w-3.5', CHOICES[answered].tone)} aria-label="answered" />}
            </button>
          );
        })}
      </div>

      {/* My answer */}
      {canAnswer && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5" role="radiogroup" aria-label="Your availability">
          {ORDER.map((c) => {
            const o = CHOICES[c]; const I = o.icon; const on = mine === c;
            return (
              <motion.button key={c} type="button" role="radio" aria-checked={on} whileTap={{ scale: 0.96 }} disabled={!data || saving !== null}
                onClick={() => void choose(c)}
                className={cn('flex h-[64px] min-w-0 items-center gap-2 rounded-xl border px-2.5 text-left transition-[border-color,background-color,box-shadow] duration-200',
                  c === 'off' && 'col-span-2 sm:col-span-1',
                  on ? o.ring : 'border-white/10 bg-black/30 hover:border-white/20 hover:bg-white/[0.04]')}>
                <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg', on ? 'bg-black/30' : 'bg-white/[0.05]')}>
                  {on ? <Check className={cn('h-4 w-4', o.tone)} aria-hidden /> : <I className={cn('h-4 w-4', o.tone)} aria-hidden />}
                </span>
                <span className="min-w-0">
                  <span className="block whitespace-nowrap font-display text-[14px] font-bold uppercase leading-tight text-white sm:text-[15px]">{o.label}</span>
                  <span className="block text-[11px] leading-tight text-zinc-400">{o.hint}</span>
                </span>
              </motion.button>
            );
          })}
        </div>
      )}

      {/* Team board */}
      <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-3">
        {groups.filter((g) => g.people.length > 0).map(({ c, people }) => {
          const o = CHOICES[c]; const I = o.icon;
          return (
            <div key={c} className="rounded-xl border border-white/[0.07] bg-black/25 p-3">
              <p className={cn('mb-2 flex items-center gap-1.5 font-display text-xs font-bold uppercase tracking-wider', o.tone)}>
                <I className="h-3.5 w-3.5 shrink-0" aria-hidden /><span className="truncate">{c === 'off' ? 'Not playing' : o.label}</span><span className="ml-auto font-mono text-zinc-500">{people.length}</span>
              </p>
              <ul className="flex flex-wrap gap-2">
                {people.map((p) => (
                  <li key={p.userId} className="flex w-[3.6rem] flex-col items-center" title={p.ign}>
                    <Avatar name={p.ign} src={p.avatar} size={40} />
                    <span className="mt-1 w-full truncate text-center text-[11px] font-semibold text-zinc-200">{short(p.ign)}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {waiting.length > 0 && (
          <div className="rounded-xl border border-dashed border-white/10 p-3">
            <p className="mb-2 font-display text-xs font-bold uppercase tracking-wider text-zinc-500">No answer yet<span className="float-right font-mono">{waiting.length}</span></p>
            <ul className="flex flex-wrap gap-2">
              {waiting.map((p) => (
                <li key={p.userId} className="flex w-[3.6rem] flex-col items-center" title={p.ign}>
                  <Avatar name={p.ign} src={p.avatar} size={40} dim />
                  <span className="mt-1 w-full truncate text-center text-[11px] text-zinc-500">{short(p.ign)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
