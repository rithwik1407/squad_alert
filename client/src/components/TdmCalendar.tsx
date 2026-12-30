import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronLeft, ChevronRight, ImageOff, ImagePlus, Images, Loader2, Swords, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { TdmDayPlayer } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { Avatar, Button } from './ui';
import { Modal } from './Modal';
import { useToast } from './Toast';
import { openTdm, useTdmMe } from './Tdm';

/**
 * The TDM calendar (Calendar tab → TDM): every day of the month with how many players proved their TDM,
 * and for the picked day each member's status, fine and screenshots.
 */

const short = (ign: string) => ign.replace(/^RARE\s*[|丨]\s*/i, '');
const pad = (n: number) => String(n).padStart(2, '0');
const monthOf = (d: string) => d.slice(0, 7);
const shiftMonth = (m: string, n: number) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortMonth = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export default function TdmCalendar() {
  const me = useTdmMe();
  const { user } = useAuth();
  const today = me.data?.today ?? new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
  const [month, setMonth] = useState(monthOf(today));
  const [picked, setPicked] = useState(today);
  useEffect(() => { if (me.data?.today) { setPicked((p) => p || me.data!.today); } }, [me.data?.today]);

  const mq = useQuery({ queryKey: ['tdm-month', month], queryFn: () => api.tdmMonth(month), staleTime: 30_000 });
  const m = mq.data;
  const byDate = useMemo(() => new Map((m?.days ?? []).map((d) => [d.date, d])), [m]);

  // Monday-first grid for the month.
  const cells = useMemo(() => {
    const [y, mo] = month.split('-').map(Number);
    const first = new Date(Date.UTC(y, mo - 1, 1));
    const lead = (first.getUTCDay() + 6) % 7;
    const count = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    return [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => `${month}-${pad(i + 1)}`)] as (string | null)[];
  }, [month]);

  const start = m?.startDate ?? '';
  const total = m?.players ?? 0;

  return (
    <div className="space-y-5">
      <section aria-labelledby="tdm-cal-h" className="glass gborder p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <h2 id="tdm-cal-h" className="flex flex-1 items-center gap-2 whitespace-nowrap text-xl font-bold uppercase text-white"><Swords className="h-5 w-5 text-ember-400" aria-hidden />TDM days</h2>
          <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month" className="grid h-10 w-10 place-items-center rounded-lg border border-white/10 text-zinc-300 hover:bg-white/5"><ChevronLeft className="h-5 w-5" aria-hidden /></button>
          <span className="min-w-[5.5rem] text-center font-display text-sm font-bold uppercase text-zinc-200">{shortMonth(month)}</span>
          <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= monthOf(today)} aria-label="Next month" className="grid h-10 w-10 place-items-center rounded-lg border border-white/10 text-zinc-300 hover:bg-white/5 disabled:opacity-30"><ChevronRight className="h-5 w-5" aria-hidden /></button>
        </div>
        <p className="mt-1 text-xs text-zinc-400">{start ? `Daily deal since ${longDay(start)} · ${m?.minMatches ?? 2} matches each. Tap a day to see everyone's screenshots.` : 'The daily TDM deal is not on yet.'}</p>

        <div className="mt-3 grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-zinc-500" aria-hidden>
          {WEEK.map((w, i) => <span key={i}>{w}</span>)}
        </div>
        <div className="mt-1 grid grid-cols-7 gap-1" role="grid" aria-label={`TDM days in ${monthName(month)}`}>
          {cells.map((d, i) => {
            if (!d) return <span key={`e${i}`} />;
            const info = byDate.get(d);
            const future = d > today;
            const before = !start || d < start;
            const done = info?.done ?? 0;
            const all = total > 0 && done >= total;
            const tone = future || before ? 'text-zinc-600 border-transparent' : all ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100' : done > 0 ? 'border-amber-400/40 bg-amber-500/10 text-amber-100' : d < today ? 'border-red-400/30 bg-red-500/10 text-red-200' : 'border-white/10 bg-white/[0.03] text-zinc-200';
            return (
              <button key={d} type="button" disabled={future} onClick={() => setPicked(d)} aria-pressed={picked === d}
                aria-label={`${longDay(d)}${!before && !future ? `: ${done} of ${total} done` : ''}`}
                className={cn('flex h-12 flex-col items-center justify-center rounded-lg border text-sm transition-colors disabled:cursor-default', tone,
                  picked === d && 'ring-2 ring-ember-400', d === today && 'font-bold')}>
                <span className="leading-none">{Number(d.slice(8))}</span>
                {!future && !before && <span className="mt-0.5 font-mono text-[10px] leading-none opacity-80">{done}/{total}</span>}
              </button>
            );
          })}
        </div>
        {mq.isLoading && <p className="mt-2 text-center text-xs text-zinc-500"><Loader2 className="mr-1 inline h-3 w-3 animate-spin" aria-hidden />Loading…</p>}
        <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-400" aria-hidden>
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-emerald-500/60" />All done</span>
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-amber-500/50" />Some done</span>
          <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-red-500/40" />Nobody</span>
        </div>
      </section>

      <DayPanel date={picked} meId={user?._id ?? ''} canUpload={Boolean(me.data?.plays && picked === today && !me.data.day?.done)} />
    </div>
  );
}

function DayPanel({ date, meId, canUpload }: { date: string; meId: string; canUpload: boolean }) {
  const q = useQuery({ queryKey: ['tdm-day', date], queryFn: () => api.tdmDay(date), staleTime: 20_000 });
  const toast = useToast();
  const [gallery, setGallery] = useState<{ p: TdmDayPlayer; images: string[]; i: number } | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const d = q.data;

  async function open(p: TdmDayPlayer) {
    if (!p.shots) return;
    setLoading(p.userId);
    try {
      const r = await api.tdmProofImage(p.userId, date);
      setGallery({ p, images: r.images?.length ? r.images : [r.image], i: (r.images?.length ?? 1) - 1 });
    } catch (e) { toast.error(e); } finally { setLoading(null); }
  }

  const done = d?.players.filter((p) => p.done).length ?? 0;
  return (
    <section aria-labelledby="tdm-day-h" className="glass gborder p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <h2 id="tdm-day-h" className="flex-1 font-display text-lg font-bold uppercase text-white">{d?.date === d?.today ? 'Today' : longDay(date)}</h2>
        {d && <span className="rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-xs text-zinc-300">{done}/{d.players.length} done</span>}
      </div>
      {d?.date === d?.today && <p className="text-xs text-zinc-400">{longDay(date)}</p>}
      {canUpload && (
        <Button className="mt-3 h-12 w-full justify-center" onClick={() => openTdm('upload')} icon={<ImagePlus className="h-4 w-4" aria-hidden />}>Send my TDM screenshot</Button>
      )}

      {q.isLoading && <p className="py-6 text-center text-sm text-zinc-400"><Loader2 className="mr-1.5 inline h-4 w-4 animate-spin" aria-hidden />Loading…</p>}
      {d && d.startDate && date < d.startDate && <p className="mt-3 text-sm text-zinc-400">The deal started on {longDay(d.startDate)}.</p>}
      <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {d?.players.map((p) => {
          const past = date < (d.today ?? '');
          const status = p.paused ? 'Paused' : p.done ? `✓ ${p.matches} played` : p.matches ? `${p.matches}/${d.minMatches}` : past ? 'Missed' : 'Not yet';
          return (
            <li key={p.userId}>
              <button type="button" onClick={() => void open(p)} disabled={!p.shots}
                aria-label={`${short(p.ign)}: ${status}${p.shots ? `, ${p.shots} screenshot${p.shots > 1 ? 's' : ''}` : ', no screenshot'}`}
                className={cn('group flex w-full flex-col overflow-hidden rounded-xl border text-left transition-colors',
                  p.done ? 'border-emerald-400/40' : p.matches ? 'border-amber-400/40' : past && !p.paused ? 'border-red-400/30' : 'border-white/10',
                  p.userId === meId && 'ring-1 ring-ember-400/60', p.shots && 'hover:border-white/30')}>
                <span className="relative block aspect-[16/9] w-full bg-black/40">
                  {p.cover ? (
                    <img src={p.cover} alt="" loading="lazy" className="h-full w-full object-cover object-left-top" />
                  ) : (
                    <span className="grid h-full w-full place-items-center text-zinc-600"><ImageOff className="h-6 w-6" aria-hidden /></span>
                  )}
                  {p.shots > 1 && <span className="absolute right-1.5 top-1.5 flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white"><Images className="h-3 w-3" aria-hidden />{p.shots}</span>}
                  {loading === p.userId && <span className="absolute inset-0 grid place-items-center bg-black/50"><Loader2 className="h-5 w-5 animate-spin text-white" aria-hidden /></span>}
                </span>
                <span className="flex items-center gap-2 px-2 pt-2">
                  <Avatar name={p.ign} src={p.avatar} size={30} dim={!p.done} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-white">{short(p.ign)}</span>
                    <span className={cn('block truncate font-mono text-[11px]', p.done ? 'text-emerald-300' : p.matches ? 'text-amber-300' : past && !p.paused ? 'text-red-300' : 'text-zinc-500')}>{status}</span>
                  </span>
                  {p.done && !p.fine && <Check className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden />}
                </span>
                <span className="block px-2 pb-2 pt-1">
                  {p.fine ? (
                    <span className={cn('inline-block rounded px-1.5 py-0.5 font-mono text-[10px]',
                      p.fine.status === 'paid' ? 'bg-emerald-500/15 text-emerald-300' : p.fine.status === 'pending' ? 'bg-sky-500/15 text-sky-300' : 'bg-red-500/15 text-red-300')}>
                      ₹{p.fine.amount} {p.fine.status === 'paid' ? 'paid' : p.fine.status === 'pending' ? 'checking' : 'due'}
                    </span>
                  ) : <span className="inline-block h-[18px]" />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <Modal open={Boolean(gallery)} onClose={() => setGallery(null)} labelledBy="tdm-gal-h">
        {gallery && (
          <div className="p-4">
            <div className="mb-3 flex items-center gap-2">
              <Avatar name={gallery.p.ign} src={gallery.p.avatar} size={32} />
              <h2 id="tdm-gal-h" className="min-w-0 flex-1 truncate font-display text-lg font-bold uppercase text-white">{short(gallery.p.ign)} · {longDay(date).replace(/^\w+, /, '')}</h2>
              <button type="button" onClick={() => setGallery(null)} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-lg text-zinc-400 hover:bg-white/5"><X className="h-5 w-5" aria-hidden /></button>
            </div>
            <AnimatePresence mode="wait">
              <motion.img key={gallery.i} src={gallery.images[gallery.i]} alt={`${short(gallery.p.ign)}'s TDM screenshot ${gallery.i + 1}`}
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
                className="w-full rounded-xl border border-white/10" />
            </AnimatePresence>
            {gallery.images.length > 1 && (
              <div className="mt-3 flex items-center justify-between">
                <button type="button" disabled={gallery.i === 0} onClick={() => setGallery({ ...gallery, i: gallery.i - 1 })} className="flex h-10 items-center gap-1 rounded-lg border border-white/10 px-3 text-sm text-zinc-200 disabled:opacity-30"><ChevronLeft className="h-4 w-4" aria-hidden />Earlier</button>
                <span className="font-mono text-xs text-zinc-400">{gallery.i + 1} / {gallery.images.length}</span>
                <button type="button" disabled={gallery.i === gallery.images.length - 1} onClick={() => setGallery({ ...gallery, i: gallery.i + 1 })} className="flex h-10 items-center gap-1 rounded-lg border border-white/10 px-3 text-sm text-zinc-200 disabled:opacity-30">Later<ChevronRight className="h-4 w-4" aria-hidden /></button>
              </div>
            )}
            <p className="mt-2 text-center text-[11px] text-zinc-500">{gallery.p.done ? `${gallery.p.matches} TDM matches counted` : `${gallery.p.matches} TDM match${gallery.p.matches === 1 ? '' : 'es'} counted`}</p>
          </div>
        )}
      </Modal>
    </section>
  );
}
