import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { BellRing, Check, ChevronRight, Copy, Crosshair, KeyRound, Lock, MapPin, Radio, Users } from 'lucide-react';
import type { Match, Member } from '@/lib/types';
import { mapLabel } from '@/lib/types';
import { relativeDay, timeIST } from '@/lib/time';
import { cn } from '@/lib/utils';
import { Avatar } from './ui';
import { MapArt } from './MapArt';
import { useToast } from './Toast';
import { OpenBgmiButton } from './OpenBgmi';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';
import { CountdownRing } from './three/CountdownRing';
import { useTilt } from '@/lib/useTilt';

/* ---------------------------------------------------------------------------------------------
 * The "match lobby" building blocks for Home: greeting bar, next-drop hero with a live progress
 * tracker, the room card with copy buttons, the squad strip and the tonight rail.
 * ------------------------------------------------------------------------------------------- */

const ease = [0.22, 1, 0.36, 1] as const;

export function greeting(d = new Date()) {
  const h = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(d));
  if (h < 5) return 'Late night grind';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export const shortIgn = (ign: string) => ign.replace(/^RARE\s*[|丨]\s*/i, '');

/** Big greeting at the top of Home with the player's photo and a role tag. */
export function GreetingBar({ name, avatar, role, action }: { name: string; avatar?: string; role: string; action?: ReactNode }) {
  return (
    <motion.header initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease }}
      className="mb-6 flex items-center gap-4">
      <div className="relative">
        <span aria-hidden className="absolute -inset-1 rounded-2xl bg-gradient-to-br from-ember-400 to-ember-700 opacity-70 blur-[6px]" />
        <div className="relative rounded-2xl ring-2 ring-ember-400/70"><Avatar name={name} src={avatar} size={52} /></div>
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-display text-xs font-bold uppercase tracking-[0.2em] text-ember-400">{greeting()} · {role}</p>
        <h1 className="truncate text-3xl font-bold leading-tight text-white sm:text-4xl">{shortIgn(name)}</h1>
      </div>
      {action}
    </motion.header>
  );
}

/* ---- Countdown ------------------------------------------------------------------------------ */

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

/** Compact segmented countdown: 00:24:09, the seconds ticking with a small flip. */
export function Countdown({ target, onZero, className }: { target: string; onZero?: () => void; className?: string }) {
  const now = useNow();
  const left = Math.max(0, new Date(target).getTime() - now);
  useEffect(() => { if (left === 0) onZero?.(); }, [left === 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  const s = Math.floor((left % 60_000) / 1000);
  const soon = left < 5 * 60_000;
  const parts: [string, string][] = [[String(h).padStart(2, '0'), 'hrs'], [String(m).padStart(2, '0'), 'min'], [String(s).padStart(2, '0'), 'sec']];
  return (
    <div className={cn('flex items-end gap-1.5', className)} role="timer" aria-label={`Starts in ${h} hours ${m} minutes`}>
      {parts.map(([v, l], i) => (
        <div key={l} className="flex items-end gap-1.5">
          {i > 0 && <span className={cn('pb-5 font-mono text-2xl font-bold', soon ? 'text-ember-400' : 'text-zinc-600')}>:</span>}
          <div className="flex flex-col items-center">
            <div className={cn('relative grid h-14 w-[3.6rem] place-items-center overflow-hidden rounded-xl border bg-ink-950/85 font-mono text-[2rem] font-bold tabular-nums sm:h-16 sm:w-16 sm:text-4xl',
              soon ? 'border-ember-400/60 text-ember-300 shadow-[0_0_24px_-4px_rgb(var(--ember-500)/.8)]' : 'border-white/10 text-white')}>
              <motion.span key={v} initial={{ y: i === 2 ? -14 : 0, opacity: i === 2 ? 0 : 1 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.25, ease }}>{v}</motion.span>
              <span aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-black/60" />
            </div>
            <span className="mt-1 font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-500">{l}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---- Progress tracker ----------------------------------------------------------------------- */

type Step = { key: string; label: string; done: boolean; icon: typeof Check };

export function matchSteps(m: Match): Step[] {
  const started = new Date(m.startAt).getTime() <= Date.now() || m.status === 'live';
  return [
    { key: 'squad', label: 'Squad', done: Boolean(m.squad?.confirmed), icon: Users },
    { key: 'ping', label: 'Ping', done: Boolean(m.notifiedAt), icon: BellRing },
    { key: 'room', label: 'Room', done: Boolean(m.roomId), icon: KeyRound },
    { key: 'live', label: 'Live', done: started || m.status === 'done', icon: Radio },
  ];
}

/** Where the match is: squad picked → alert sent → room ID in → live. The next step glows. */
export function MatchTracker({ m, className }: { m: Match; className?: string }) {
  const steps = matchSteps(m);
  const nextIdx = steps.findIndex((s) => !s.done);
  return (
    <ol className={cn('grid grid-cols-4 gap-1.5', className)} aria-label="Match progress">
      {steps.map((s, i) => {
        const current = i === nextIdx;
        const I = s.done ? Check : s.icon;
        return (
          <li key={s.key} className="min-w-0">
            <div className="relative h-1 overflow-hidden rounded-full bg-white/10">
              <motion.span className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-ember-600 to-ember-400"
                initial={{ width: 0 }} animate={{ width: s.done ? '100%' : current ? '35%' : 0 }} transition={{ duration: 0.8, delay: i * 0.12, ease }} />
              {current && <span className="absolute inset-y-0 left-0 w-[35%] animate-pulse-glow rounded-full bg-ember-300/60" />}
            </div>
            <p className={cn('mt-2 flex items-center gap-1 font-display text-[11px] font-bold uppercase tracking-wider',
              s.done ? 'text-ember-300' : current ? 'text-white' : 'text-zinc-500')}>
              <I className="h-3.5 w-3.5 shrink-0" aria-hidden />{s.label}
              <span className="sr-only">{s.done ? ' done' : current ? ' next' : ' waiting'}</span>
            </p>
          </li>
        );
      })}
    </ol>
  );
}

/* ---- Room card ------------------------------------------------------------------------------ */

function CopyField({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  return (
    <button type="button" disabled={!value}
      onClick={async () => {
        try { await navigator.clipboard.writeText(value); setCopied(true); toast.success(`${label} copied`); setTimeout(() => setCopied(false), 1400); }
        catch { toast.error('Could not copy. Long-press to copy instead.'); }
      }}
      className="group flex min-w-0 flex-1 flex-col items-start rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-left transition-colors hover:border-ember-400/50 hover:bg-ember-500/[0.06] disabled:opacity-60">
      <span className="flex w-full items-center justify-between font-display text-[10px] font-bold uppercase tracking-[0.2em] text-zinc-500">
        {label}
        {value && (copied ? <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden /> : <Copy className="h-3.5 w-3.5 text-zinc-500 transition-colors group-hover:text-ember-300" aria-hidden />)}
      </span>
      <span className={cn('mt-0.5 w-full truncate text-lg font-bold text-white', mono && 'font-mono tracking-wide')}>{value || '—'}</span>
    </button>
  );
}

/** Room ID / password / slot with tap-to-copy, plus "Copy ID & open BGMI" on Android. */
export function RoomCard({ m, waiting }: { m: Match; waiting?: string }) {
  if (!m.roomId) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-dashed border-white/10 bg-black/30 px-3.5 py-3 text-sm text-zinc-400">
        <KeyRound className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
        {waiting ?? 'Room ID not in yet. It shows here the moment the captain adds it.'}
      </div>
    );
  }
  return (
    <motion.div data-keep-clear initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.4, ease }}>
      <div className="flex gap-2">
        <CopyField label="Room ID" value={m.roomId} />
        <CopyField label="Pass" value={m.roomPassword} />
        {m.slot && <div className="flex w-16 shrink-0 flex-col items-center justify-center rounded-xl border border-ember-400/30 bg-ember-500/10">
          <span className="font-display text-[10px] font-bold uppercase tracking-[0.2em] text-ember-300/80">Slot</span>
          <span className="font-mono text-lg font-bold text-ember-200">{m.slot}</span>
        </div>}
      </div>
      <OpenBgmiButton copy={m.roomId} className="mt-2 w-full" />
    </motion.div>
  );
}

/* ---- Squad strip ---------------------------------------------------------------------------- */

/** The four picked players: green ring = tapped "I'm joining". Empty slots show while the squad isn't full. */
export function SquadStrip({ m, members, size = 4 }: { m: Match; members: Member[]; size?: number }) {
  const ids = m.squad?.selectedIds ?? [];
  const slots = Array.from({ length: size }, (_, i) => members.find((p) => p.id === ids[i]) ?? null);
  return (
    <ul className="grid grid-cols-4 gap-2" aria-label="Squad">
      {slots.map((p, i) => {
        const joining = p && m.joining.includes(p.id);
        const avail = p ? m.availability[p.id] : null;
        return (
          <motion.li key={p?.id ?? `empty-${i}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + i * 0.06, duration: 0.4, ease }}
            className="flex min-w-0 flex-col items-center">
            {p ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="relative">
                    <div className={cn('rounded-[14px] p-[2px] transition-shadow', joining ? 'bg-emerald-400 shadow-[0_0_16px_rgb(52_211_153/.6)]' : m.squad?.confirmed ? 'bg-ember-500/70' : 'bg-white/15')}>
                      <Avatar name={p.ign} src={p.avatar} size={48} />
                    </div>
                    <span className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-md bg-ink-950 font-mono text-[10px] font-bold text-ember-300 ring-1 ring-ember-400/50">P{i + 1}</span>
                    {joining && <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-emerald-400 px-1.5 text-[9px] font-bold uppercase leading-4 text-ink-950">In</span>}
                  </div>
                </TooltipTrigger>
                <TooltipContent>{shortIgn(p.ign)} · {joining ? 'joining' : avail === 'available' ? 'checked in' : avail === 'maybe' ? 'maybe' : avail === 'unavailable' ? "can't play" : 'no reply yet'}</TooltipContent>
              </Tooltip>
            ) : (
              <div className="grid h-[52px] w-[52px] place-items-center rounded-[14px] border border-dashed border-white/15 text-zinc-600">
                <Crosshair className="h-5 w-5" aria-hidden />
              </div>
            )}
            <span className={cn('mt-2 w-full truncate text-center font-display text-xs font-bold uppercase tracking-wide', p ? 'text-zinc-200' : 'text-zinc-600')}>
              {p ? shortIgn(p.ign) : 'Open'}
            </span>
          </motion.li>
        );
      })}
    </ul>
  );
}

/* ---- Next-drop hero ------------------------------------------------------------------------- */

export function NextDrop({ m, members, children, onZero }: { m: Match; members: Member[]; children?: ReactNode; onZero?: () => void }) {
  const started = new Date(m.startAt).getTime() <= Date.now() || m.status === 'live';
  return (
    <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55, ease }}
      aria-labelledby="next-drop" className="relative overflow-hidden rounded-[1.4rem] border border-white/[0.08] bg-ink-900 shadow-[0_30px_80px_-30px_rgb(var(--ember-500)/.45)]">
      {/* Map art bleeds in from the right, the left stays dark for text. */}
      <div className="absolute inset-0 opacity-60"><MapArt map={m.map} /></div>
      <div className="absolute inset-0 bg-gradient-to-br from-ink-950 via-ink-950/90 to-ink-950/40" />
      <div aria-hidden className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-ember-500/25 blur-3xl" />
      <div className="relative p-5 sm:p-7">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-display text-[11px] font-bold uppercase tracking-[0.18em]',
            started ? 'bg-red-500/15 text-red-300 ring-1 ring-red-400/40' : 'bg-ember-500/15 text-ember-300 ring-1 ring-ember-400/40')}>
            <span className={cn('h-1.5 w-1.5 rounded-full', started ? 'animate-pulse bg-red-400' : 'bg-ember-400')} />
            {started ? 'Live now' : `Next drop · ${relativeDay(m.startAt)}`}
          </span>
          {m.tournamentName && <span className="truncate text-xs font-medium text-zinc-400">{m.tournamentName}</span>}
          {m.locked && <span className="inline-flex items-center gap-1 text-xs text-zinc-400"><Lock className="h-3 w-3" aria-hidden />Locked</span>}
        </div>

        <div className="mt-3 grid gap-5 lg:grid-cols-[1fr_auto] lg:items-end">
          <div className="min-w-0">
            <h2 id="next-drop" className="text-4xl font-bold uppercase leading-[0.95] text-white sm:text-5xl">{m.title}</h2>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-300">
              <span className="font-semibold text-white">{timeIST(m.startAt)}</span>
              <span className="text-zinc-600">/</span><span>{mapLabel(m.map)}</span>
              {m.drop && <><span className="text-zinc-600">/</span><span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5 text-ember-400" aria-hidden />{m.drop}</span></>}
              <span className="text-zinc-600">/</span><span className="capitalize">{m.type}</span>
            </p>
          </div>
          {!started && <CountdownRing target={m.startAt} className="justify-self-start lg:justify-self-end"><Countdown target={m.startAt} onZero={onZero} /></CountdownRing>}
        </div>

        <MatchTracker m={m} className="mt-6" />

        <div className="mt-6 grid gap-5 lg:grid-cols-2">
          <div>
            <p className="mb-2.5 font-display text-[11px] font-bold uppercase tracking-[0.2em] text-zinc-500">Squad</p>
            <SquadStrip m={m} members={members} />
          </div>
          <div>
            <p className="mb-2.5 font-display text-[11px] font-bold uppercase tracking-[0.2em] text-zinc-500">Room</p>
            <RoomCard m={m} />
          </div>
        </div>

        {children && <div className="mt-6 flex flex-wrap gap-2">{children}</div>}
      </div>
    </motion.section>
  );
}

/* ---- Tonight rail --------------------------------------------------------------------------- */

function statusOf(m: Match): { label: string; tone: string } {
  if (m.status === 'cancelled') return { label: 'Cancelled', tone: 'bg-zinc-500' };
  if (m.status === 'live' || new Date(m.startAt).getTime() <= Date.now()) return { label: 'Live', tone: 'bg-red-400 animate-pulse' };
  if (m.roomId) return { label: 'Room in', tone: 'bg-emerald-400' };
  if (m.notifiedAt) return { label: 'Pinged', tone: 'bg-sky-400' };
  if (m.squad?.confirmed) return { label: 'Squad set', tone: 'bg-ember-400' };
  return { label: 'Needs squad', tone: 'bg-amber-400' };
}

/** A sideways-scrolling rail of tonight's matches (or any list): time, map, title and a status dot. */
export function MatchRail({ title, matches, empty, action }: { title: string; matches: Match[]; empty: string; action?: ReactNode }) {
  const tilt = useTilt<HTMLAnchorElement>();
  return (
    <section aria-label={title}>
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 className="text-xl font-bold uppercase text-white">{title}<span className="ml-2 font-mono text-sm text-zinc-500">{matches.length || ''}</span></h2>
        {action}
      </div>
      {matches.length === 0 ? (
        <p className="rounded-xl border border-dashed border-white/10 px-4 py-5 text-sm text-zinc-500">{empty}</p>
      ) : (
        <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 sm:-mx-0 sm:scroll-px-0 sm:px-0">
          {matches.map((m, i) => {
            const st = statusOf(m);
            return (
              <motion.div key={m.id} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.05, duration: 0.45, ease }}
                className="w-[78%] shrink-0 snap-start sm:w-64">
                <Link to={`/matches/${m.id}`} {...tilt}
                  className="tilt group block overflow-hidden rounded-2xl border border-white/[0.08] bg-ink-900 transition-[border-color] duration-200 hover:border-ember-400/40">
                  <div className="relative h-20 overflow-hidden">
                    <div className="absolute inset-0 opacity-70 transition-transform duration-500 group-hover:scale-105"><MapArt map={m.map} /></div>
                    <div className="absolute inset-0 bg-gradient-to-t from-ink-900 to-transparent" />
                    <span className="absolute left-3 top-2.5 rounded-md bg-black/60 px-2 py-0.5 font-mono text-sm font-bold text-white">{timeIST(m.startAt)}</span>
                    <span className="absolute right-3 top-2.5 font-display text-[11px] font-bold uppercase tracking-widest text-white/80">{mapLabel(m.map)}</span>
                  </div>
                  <div className="flex items-center gap-3 px-3.5 pb-3 pt-1">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-display text-lg font-bold uppercase text-white">{m.title}</p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-400"><span className={cn('h-1.5 w-1.5 rounded-full', st.tone)} />{st.label}
                        {m.inSquad && <span className="ml-1 rounded bg-ember-500/15 px-1.5 text-[10px] font-bold uppercase text-ember-300">You</span>}</p>
                    </div>
                    <ChevronRight className="h-4 w-4 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-ember-400" aria-hidden />
                  </div>
                </Link>
              </motion.div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* ---- Team readiness ------------------------------------------------------------------------- */

/** One row of the team's faces with a dot per alert channel, so the captain sees who'll actually get pinged. */
export function TeamReadiness({ members }: { members: Member[] }) {
  const ready = members.filter((p) => p.pushEnabled || p.telegramLinked).length;
  return (
    <Link to="/team" className="group flex items-center gap-4 rounded-2xl border border-white/[0.08] bg-ink-900/70 p-4 transition-colors hover:border-ember-400/40">
      <div className="flex -space-x-2.5">
        {members.slice(0, 6).map((p) => (
          <div key={p.id} className="relative rounded-xl ring-2 ring-ink-900">
            <Avatar name={p.ign} src={p.avatar} size={38} dim={!p.pushEnabled && !p.telegramLinked} />
            <span className={cn('absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-ink-900', p.pushEnabled || p.telegramLinked ? 'bg-emerald-400' : 'bg-zinc-600')} />
          </div>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-display text-sm font-bold uppercase tracking-wide text-white">Team alerts</p>
        <p className="text-xs text-zinc-400"><span className={ready === members.length ? 'text-emerald-300' : 'text-amber-300'}>{ready}/{members.length}</span> can get pinged (push or Telegram)</p>
      </div>
      <ChevronRight className="h-4 w-4 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-ember-400" aria-hidden />
    </Link>
  );
}

