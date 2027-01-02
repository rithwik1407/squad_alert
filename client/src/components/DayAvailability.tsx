import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { CalendarCheck, Check, ChevronDown, Clock, Flame, HelpCircle, Lock, Moon, RotateCcw, Send, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { DayChoice } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Avatar } from './ui';
import { useToast } from './Toast';
import { useDialog } from './Modal';
import { useAuth } from '@/context/AuthContext';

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

/** Scrim-night times every 30 min, 5 PM → 4 AM (after midnight comes last). */
const TIMES = Array.from({ length: 23 }, (_, i) => {
  const mins = (17 * 60 + i * 30) % (24 * 60);
  const h = Math.floor(mins / 60); const m = mins % 60;
  return { v: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, label: `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}` };
});

function dayLabel(d: string, i: number) {
  if (i === 0) return 'Today';
  if (i === 1) return 'Tomorrow';
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
}

export function useDayBoard(date?: string) {
  return useQuery({ queryKey: ['dayavail', date ?? 'today'], queryFn: () => api.dayAvailability(date) });
}

/** The scrim day a match belongs to (IST); after-midnight matches (before 5 AM) count as the night before. */
export function scrimDay(startAt: string) {
  const ist = new Date(new Date(startAt).getTime() + 330 * 60_000);
  if (ist.getUTCHours() < 5) ist.setUTCDate(ist.getUTCDate() - 1);
  return ist.toISOString().slice(0, 10);
}

/**
 * Squad picking with the daily availability in mind: picking someone who said "Not available" for that day asks
 * first ("Pick anyway?"); the captain can still pick them. byUser gives each player's answer for tags.
 */
export function useAvailGuard(startAt?: string) {
  const date = startAt ? scrimDay(startAt) : undefined;
  const q = useQuery({ queryKey: ['dayavail', date ?? 'today'], queryFn: () => api.dayAvailability(date), enabled: Boolean(date) });
  const dialog = useDialog();
  const toast = useToast();
  const byUser = new Map((q.data?.board ?? []).map((b) => [b.userId, b]));
  /** Wraps a pick. Returns what the list should treat as the result right now (true = no "full" shake). */
  const guard = (userId: string, alreadyPicked: boolean, pick: () => boolean) => {
    const a = byUser.get(userId);
    if (alreadyPicked || a?.choice !== 'off') return pick();
    const name = short(a.ign);
    void dialog.confirm(`${name} is not available`, {
      text: `${name} said Not available for ${date === q.data?.days[0] ? 'today' : 'this day'}${a.note ? ` ("${a.note}")` : ''}. Pick them anyway?`,
      confirmLabel: 'Pick anyway',
    }).then((ok) => { if (ok && !pick()) toast.error('Squad is full. Unpick someone first.'); });
    return true;
  };
  return { byUser, guard, date };
}

/** True once the signed-in player has answered for today. */
export function useAnsweredToday() {
  const q = useDayBoard();
  return q.data ? Boolean(q.data.mine) : true;
}

export function DayAvailabilityCard({ canAnswer = true, className, compact = false }: { canAnswer?: boolean; className?: string; compact?: boolean }) {
  const [showTeam, setShowTeam] = useState(!compact);
  const qc = useQueryClient();
  const toast = useToast();
  const today = useDayBoard();
  const [date, setDate] = useState<string | undefined>(undefined);
  const q = useDayBoard(date);
  const data = q.data ?? (date ? undefined : today.data);
  const days = today.data?.days ?? [];
  const dialog = useDialog();
  const { user } = useAuth();
  const isAdmin = Boolean(user?.isAdmin);
  const [sending, setSending] = useState(false);
  // What the player is choosing before sending (nothing is saved until "Send").
  const [pick, setPick] = useState<DayChoice | null>(null);
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  useEffect(() => { setPick(null); setFrom(''); setTo(''); }, [data?.date]);

  /** One answer per day: confirm, send, and it's locked (the team is notified once). */
  async function send() {
    if (!data || !pick) return;
    const time = pick === 'off' ? '' : [from && `from ${TIMES.find((t) => t.v === from)?.label}`, to && `till ${TIMES.find((t) => t.v === to)?.label}`].filter(Boolean).join(' ');
    const ok = await dialog.confirm(`Send "${CHOICES[pick].label}"${time ? ` ${time}` : ''}?`, {
      text: `For ${dayLabel(data.date, days.indexOf(data.date)).toLowerCase()}. You can answer once a day and can't change it after sending (only the admin can reset it). Your teammates get one notification.`,
      confirmLabel: 'Send',
    });
    if (!ok) return;
    setSending(true);
    try {
      await api.setDayAvailability(data.date, pick, pick === 'off' ? {} : { from, to });
      toast.success(`Sent: ${CHOICES[pick].label} · ${dayLabel(data.date, days.indexOf(data.date))}`);
      await qc.invalidateQueries({ queryKey: ['dayavail'] });
    } catch (e) {
      toast.error(e);
      void qc.invalidateQueries({ queryKey: ['dayavail'] });
    } finally {
      setSending(false);
    }
  }

  /** Admin: clear a player's answer so they can answer again. */
  async function reset(p: { userId: string; ign: string }) {
    if (!data) return;
    const ok = await dialog.confirm(`Reset ${short(p.ign)}'s availability?`, {
      text: `Their answer for ${dayLabel(data.date, days.indexOf(data.date)).toLowerCase()} is cleared and they're asked to answer again.`,
      confirmLabel: 'Reset', danger: true,
    });
    if (!ok) return;
    try { await api.resetDayAvailability(p.userId, data.date); toast.success(`${short(p.ign)} can answer again`); await qc.invalidateQueries({ queryKey: ['dayavail'] }); }
    catch (e) { toast.error(e); }
  }

  const board = data?.board ?? [];
  const groups = ORDER.map((c) => ({ c, people: board.filter((p) => p.choice === c) }));
  const waiting = board.filter((p) => !p.choice);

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

      {/* My answer: once a day */}
      {canAnswer && data?.mine && (
        <div className={cn('mt-3 flex items-center gap-3 rounded-xl border px-3.5 py-3', CHOICES[data.mine.choice].ring)}>
          {(() => { const I = CHOICES[data.mine.choice].icon; return <I className={cn('h-5 w-5 shrink-0', CHOICES[data.mine.choice].tone)} aria-hidden />; })()}
          <div className="min-w-0 flex-1">
            <p className="font-display text-base font-bold uppercase text-white">
              {CHOICES[data.mine.choice].label}
              {(data.mine.from || data.mine.to) && <span className="ml-2 font-sans text-sm font-semibold normal-case text-zinc-200">
                {[data.mine.from && TIMES.find((t) => t.v === data.mine!.from)?.label, data.mine.to && TIMES.find((t) => t.v === data.mine!.to)?.label].filter(Boolean).join(' – ')}
              </span>}
            </p>
            <p className="flex items-center gap-1 text-xs text-zinc-400"><Lock className="h-3 w-3" aria-hidden />Sent. Answers are locked; ask the admin if it needs changing.</p>
          </div>
        </div>
      )}
      {canAnswer && data && !data.mine && (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5" role="radiogroup" aria-label="Your availability">
            {ORDER.map((c) => {
              const o = CHOICES[c]; const I = o.icon; const on = pick === c;
              return (
                <motion.button key={c} type="button" role="radio" aria-checked={on} whileTap={{ scale: 0.96 }} disabled={sending}
                  onClick={() => setPick(c)}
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
          {pick && pick !== 'off' && (
            <div className="mt-2 rounded-xl border border-white/10 bg-black/25 p-3">
              <p className="mb-2 flex items-center gap-1.5 font-display text-xs font-bold uppercase tracking-wider text-zinc-400">
                <Clock className="h-3.5 w-3.5 text-ember-400" aria-hidden />Your time <span className="font-sans font-normal normal-case tracking-normal text-zinc-500">(optional)</span>
              </p>
              <div className="flex items-start gap-2">
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-zinc-500">From</span>
                  <select className="input h-11 w-full !px-3 !text-base sm:!text-sm" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Available from">
                    <option value="">Any time</option>
                    {TIMES.map((t) => <option key={t.v} value={t.v}>{t.label}</option>)}
                  </select>
                </label>
                <span className="mt-8 text-zinc-500" aria-hidden>–</span>
                <label className="min-w-0 flex-1">
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-zinc-500">To</span>
                  <select className="input h-11 w-full !px-3 !text-base sm:!text-sm" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Available until">
                    <option value="">Any time</option>
                    {TIMES.map((t) => <option key={t.v} value={t.v}>{t.label}</option>)}
                  </select>
                </label>
              </div>
            </div>
          )}
          <button type="button" className="btn-primary mt-3 h-12 w-full justify-center" disabled={!pick || sending} onClick={() => void send()}>
            <Send className="h-4 w-4" aria-hidden />{sending ? 'Sending…' : pick ? 'Send availability' : 'Pick an option first'}
          </button>
          <p className="mt-1.5 text-center text-[11px] text-zinc-500">One answer a day. It can't be changed after sending.</p>
        </>
      )}

      {/* Team board (on a player's Home it opens on tap, to keep Home short) */}
      {compact && (
        <button type="button" onClick={() => setShowTeam((v) => !v)} aria-expanded={showTeam}
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200">
          {showTeam ? 'Hide team answers' : "See the team's answers"}
          <ChevronDown className={cn('h-3.5 w-3.5 transition-transform duration-200', showTeam && 'rotate-180')} aria-hidden />
        </button>
      )}
      {showTeam && <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-3">
        {groups.filter((g) => g.people.length > 0).map(({ c, people }) => {
          const o = CHOICES[c]; const I = o.icon;
          return (
            <div key={c} className="rounded-xl border border-white/[0.07] bg-black/25 p-3">
              <p className={cn('mb-2 flex items-center gap-1.5 font-display text-xs font-bold uppercase tracking-wider', o.tone)}>
                <I className="h-3.5 w-3.5 shrink-0" aria-hidden /><span className="truncate">{c === 'off' ? 'Not playing' : o.label}</span><span className="ml-auto font-mono text-zinc-500">{people.length}</span>
              </p>
              <ul className="flex flex-wrap gap-2">
                {people.map((p) => (
                  <li key={p.userId} className="w-[3.6rem]" title={p.ign}>
                    {isAdmin ? (
                      <button type="button" onClick={() => void reset(p)} aria-label={`Reset ${short(p.ign)}'s availability`}
                        className="group flex w-full flex-col items-center">
                        <span className="relative"><Avatar name={p.ign} src={p.avatar} size={40} />
                          <span className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-ink-800 opacity-0 ring-1 ring-white/20 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"><RotateCcw className="h-2.5 w-2.5 text-zinc-300" aria-hidden /></span>
                        </span>
                        <span className="mt-1 w-full truncate text-center text-[11px] font-semibold text-zinc-200">{short(p.ign)}</span>
                      </button>
                    ) : (
                      <span className="flex flex-col items-center">
                        <Avatar name={p.ign} src={p.avatar} size={40} />
                        <span className="mt-1 w-full truncate text-center text-[11px] font-semibold text-zinc-200">{short(p.ign)}</span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {people.some((p) => p.time || p.note) && (
                <ul className="mt-2 space-y-1 border-t border-white/[0.06] pt-2 text-[11px] text-zinc-400">
                  {people.filter((p) => p.time || p.note).map((p) => (
                    <li key={p.userId} className="break-words leading-snug">
                      <span className="font-semibold text-zinc-200">{short(p.ign)}</span>
                      <span className="block text-zinc-400"><Clock className="mr-1 inline h-3 w-3 -translate-y-px text-zinc-500" aria-hidden />{p.time || p.note}</span>
                    </li>
                  ))}
                </ul>
              )}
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
      </div>}
    </section>
  );
}

/** One-word choice for the Home strip. */
const SHORT: Record<DayChoice, string> = { full: 'Full', eg: 'EG 9–11', late: 'Late', maybe: 'Maybe', off: 'Off' };
const DOT: Record<DayChoice, string> = { full: 'bg-emerald-400', eg: 'bg-ember-400', late: 'bg-sky-400', maybe: 'bg-amber-400', off: 'bg-red-400' };

/**
 * Home: today's availability of the whole team in one small row, like the TDM strip. Each photo has the colour of
 * its answer and the time the player picked; tap to see everyone's answer in words.
 */
export function AvailabilityStrip({ className }: { className?: string }) {
  const q = useDayBoard();
  const [open, setOpen] = useState(false);
  const d = q.data;
  if (!d) return null;
  const board = d.board;
  const answered = board.filter((p) => p.choice).length;
  const playing = board.filter((p) => p.choice && p.choice !== 'off').length;

  return (
    <section aria-labelledby="avail-strip-h" className={cn('glass gborder px-4 py-3.5', className)}>
      <div className="flex items-center gap-2">
        <CalendarCheck className="h-4 w-4 text-ember-400" aria-hidden />
        <h2 id="avail-strip-h" className="font-display text-base font-bold uppercase tracking-wide text-white">Available today</h2>
        <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">{playing} in · {answered}/{board.length} answered</span>
      </div>

      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="avail-strip-list"
        className={cn('mt-3 w-full gap-1', board.length <= 5 ? 'grid grid-cols-5' : 'flex overflow-x-auto [scrollbar-width:none]')}>
        {board.map((p) => {
          const c = p.choice;
          return (
            <span key={p.userId} className="flex min-w-[3.6rem] flex-col items-center gap-1 py-1">
              <span className={cn('relative rounded-full p-[2px]', c ? DOT[c] : 'bg-white/10')}>
                <span className="block rounded-full bg-ink-900 p-[2px]"><Avatar name={p.ign} src={p.avatar} size={40} dim={!c || c === 'off'} /></span>
                {c && (() => { const I = CHOICES[c].icon; return (
                  <span className="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full bg-ink-900 ring-1 ring-white/15"><I className={cn('h-2.5 w-2.5', CHOICES[c].tone)} aria-hidden /></span>
                ); })()}
              </span>
              <span className="w-full truncate text-center text-[11px] font-semibold text-zinc-100">{short(p.ign)}</span>
              <span className={cn('font-mono text-[10px] leading-none', c ? CHOICES[c].tone : 'text-zinc-500')}>{c ? SHORT[c] : 'no answer'}</span>
              {c && c !== 'off' && p.time && <span className="w-full truncate text-center font-mono text-[9px] leading-none text-zinc-400">{p.time}</span>}
            </span>
          );
        })}
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.ul id="avail-strip-list" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }} className="overflow-hidden">
            <li className="h-2" aria-hidden />
            {board.map((p) => {
              const c = p.choice;
              return (
                <li key={p.userId} className="flex items-center gap-2.5 border-t border-white/[0.06] py-2 text-sm">
                  <Avatar name={p.ign} src={p.avatar} size={26} />
                  <span className="min-w-0 flex-1 truncate font-semibold text-zinc-100">{short(p.ign)}</span>
                  <span className={cn('shrink-0 text-[13px]', c ? CHOICES[c].tone : 'text-zinc-500')}>
                    {c ? CHOICES[c].label : 'No answer yet'}{c && c !== 'off' && p.time ? <span className="text-zinc-300"> · {p.time}</span> : null}
                  </span>
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
      {!open && <p className="mt-1 text-center text-[10px] text-zinc-500">Tap for everyone's answer and time</p>}
    </section>
  );
}
