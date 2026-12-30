import { useEffect, useRef, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle, Check, CheckCircle2, Clock, Copy, Crosshair, Download, ImagePlus, IndianRupee, History, Loader2, Pause, Play, RotateCcw, Swords, X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { ago } from '@/lib/time';
import type { TdmPaymentItem, TdmPlayerState, TdmProofResult, TdmStatus } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useAuth } from '@/context/AuthContext';
import { Avatar, Button } from './ui';
import { Modal, useDialog } from './Modal';
import { useToast } from './Toast';

/**
 * The daily TDM deal: every player plays at least 2 TDM matches a day and sends the Career Results screenshot.
 * A missed day costs a fine paid to one teammate by UPI (10, 20, 40... for days missed in a row), and the app
 * stays locked until a missed day is paid.
 */

const short = (ign: string) => ign.replace(/^RARE\s*[|丨]\s*/i, '');
const niceDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const OPEN_EVENT = 'tdm-open';

/** Open the TDM pop-up from anywhere (the Home card's buttons). */
export const openTdm = (step: 'upload' | 'pay' = 'upload') => window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: step }));

/** Shrink a screenshot to a JPEG data URL. */
async function fileToDataUrl(file: File, maxW: number, quality: number): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, maxW / Math.max(img.naturalWidth, 1));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function useTdmMe() {
  const { user } = useAuth();
  return useQuery({ queryKey: ['tdm-me'], queryFn: api.tdmMe, enabled: Boolean(user && !user.isAdmin), staleTime: 20_000 });
}

function useRefreshTdm() {
  const qc = useQueryClient();
  return () => Promise.all(['tdm-me', 'tdm-board', 'tdm-payments', 'tdm-history'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

/* ------------------------------------------------------------------ screenshot upload */

function ProofUpload({ minMatches, onDone }: { minMatches: number; onDone?: (r: TdmProofResult) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = useRefreshTdm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [waited, setWaited] = useState(0);
  const [result, setResult] = useState<TdmProofResult | null>(null);
  const [error, setError] = useState('');

  async function send(file: File) {
    setBusy(true); setError(''); setResult(null); setWaited(0);
    try {
      const [image, small] = await Promise.all([fileToDataUrl(file, 1280, 0.8), fileToDataUrl(file, 900, 0.68)]);
      const r = await api.tdmProof(image, small, setWaited);
      setResult(r);
      await refresh();
      if (r.done) { toast.success('TDM done for today ✅'); onDone?.(r); }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read the screenshot');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <div>
      <input ref={fileRef} type="file" accept="image/*" className="sr-only" aria-label="Career Results screenshot"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void send(f); }} />
      <div className="rounded-xl border border-white/10 bg-black/30 p-3 text-sm text-zinc-300">
        <p className="font-semibold text-white">How to take it</p>
        <p className="mt-0.5 text-[13px] leading-snug">In BGMI open <b className="text-ember-300">Data → Career Results</b> after your matches and screenshot the list. It needs at least <b className="text-white">{minMatches} TDM (Arena)</b> matches with today's date.</p>
      </div>
      <Button className="mt-3 h-12 w-full justify-center" disabled={busy} onClick={() => fileRef.current?.click()}
        icon={busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ImagePlus className="h-4 w-4" aria-hidden />}>
        {busy ? `Checking the screenshot${waited ? ` · ${waited}s` : '…'}` : result && !result.done ? 'Send another screenshot' : 'Upload Career Results screenshot'}
      </Button>
      <AnimatePresence>
        {result && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} role="status"
            className={cn('mt-3 flex items-start gap-2.5 rounded-xl border p-3 text-sm',
              result.done ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-100' : 'border-amber-400/40 bg-amber-500/10 text-amber-100')}>
            {result.done ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden />}
            <span><b className="font-display uppercase">{result.matches}/{result.needed} today.</b> {result.message}</span>
          </motion.div>
        )}
        {error && (
          <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} role="alert" className="mt-3 rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm text-red-100">{error}</motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ------------------------------------------------------------------ payment */

function PayPanel({ s, amount, days, onSent }: { s: TdmStatus; amount: number; days: { date: string; amount: number }[]; onSent?: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = useRefreshTdm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const name = short(s.receiver.ign);
  const phone = /^(\d{10})[.@]/.exec(s.receiver.upi)?.[1] ?? '';
  const [qr, setQr] = useState('');
  useEffect(() => {
    if (s.selfPay) return;
    const link = `upi://pay?${new URLSearchParams({ pa: s.receiver.upi, pn: name, am: amount.toFixed(2), cu: 'INR', tn: 'TDM fine' }).toString()}`;
    QRCode.toDataURL(link, { margin: 1, width: 320 }).then(setQr).catch(() => setQr(''));
  }, [s.receiver.upi, name, amount, s.selfPay]);

  async function copy(text: string, what: string) {
    try { await navigator.clipboard.writeText(text); toast.success(`${what} copied`); return true; } catch { toast.error(`Couldn't copy. ${what}: ${text}`); return false; }
  }
  async function copyAndOpen() {
    await copy(s.receiver.upi, 'UPI ID');
    // Opens PhonePe's home (not a pay link, which PhonePe declines for personal UPI IDs).
    window.location.href = 'phonepe://';
  }

  async function send(file: File) {
    setBusy(true);
    try {
      await api.tdmPay(await fileToDataUrl(file, 1200, 0.8));
      await refresh();
      toast.success(`Sent to ${name} to confirm`);
      onSent?.();
    } catch (e) { toast.error(e); } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function added() {
    setBusy(true);
    try { await api.tdmPay(); await refresh(); toast.success('Sent to the admin to confirm'); onSent?.(); }
    catch (e) { toast.error(e); } finally { setBusy(false); }
  }

  if (s.selfPay) {
    return (
      <div>
        <div className="rounded-xl border border-ember-400/30 bg-ember-500/10 p-3.5">
          <p className="text-xs uppercase tracking-wider text-zinc-400">Your own fine</p>
          <p className="font-display text-3xl font-bold leading-none text-white">₹{amount}</p>
          {days.length > 0 && (
            <ul className="mt-3 space-y-1 border-t border-white/10 pt-2.5 text-[13px] text-zinc-300">
              {days.map((d) => <li key={d.date} className="flex justify-between"><span>Missed {niceDay(d.date)}</span><span className="font-mono text-white">₹{d.amount}</span></li>)}
            </ul>
          )}
        </div>
        <p className="mt-3 text-sm text-zinc-300">You collect the fines, so add ₹{amount} to the fine money yourself. The admin confirms it.</p>
        <Button className="mt-3 h-12 w-full justify-center" disabled={busy} onClick={() => void added()}
          icon={busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}>
          {busy ? 'Sending…' : `I added ₹${amount}`}
        </Button>
      </div>
    );
  }

  return (
    <div>
      <div className="rounded-xl border border-ember-400/30 bg-ember-500/10 p-3.5">
        <div className="flex items-center gap-3">
          <Avatar name={s.receiver.ign} src={s.receiver.avatar} size={44} />
          <div className="min-w-0 flex-1">
            <p className="text-xs uppercase tracking-wider text-zinc-400">Pay {name}</p>
            <p className="font-display text-3xl font-bold leading-none text-white">₹{amount}</p>
          </div>
        </div>
        {days.length > 0 && (
          <ul className="mt-3 space-y-1 border-t border-white/10 pt-2.5 text-[13px] text-zinc-300">
            {days.map((d) => <li key={d.date} className="flex justify-between"><span>Missed {niceDay(d.date)}</span><span className="font-mono text-white">₹{d.amount}</span></li>)}
          </ul>
        )}
      </div>

      <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-zinc-500">1 · Pay ₹{amount} to {name}</p>
      <Button className="mt-1.5 h-12 w-full justify-center" onClick={() => void copyAndOpen()} icon={<IndianRupee className="h-4 w-4" aria-hidden />}>Copy UPI ID & open PhonePe</Button>
      <p className="mt-1 text-[12px] leading-snug text-zinc-400">In PhonePe tap <b className="text-zinc-200">To Mobile / UPI ID</b>, paste the UPI ID and pay <b className="text-white">₹{amount}</b>.</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => void copy(s.receiver.upi, 'UPI ID')}
          className="flex h-11 items-center justify-center gap-1.5 rounded-lg border border-white/10 text-sm font-semibold text-zinc-200 hover:bg-white/5"><Copy className="h-4 w-4" aria-hidden />Copy UPI ID</button>
        <button type="button" disabled={!phone} onClick={() => phone && void copy(phone, 'Number')}
          className="flex h-11 items-center justify-center gap-1.5 rounded-lg border border-white/10 text-sm font-semibold text-zinc-200 hover:bg-white/5 disabled:opacity-40"><Copy className="h-4 w-4" aria-hidden />{phone ? 'Copy number' : 'No number'}</button>
      </div>
      <p className="mt-1.5 break-all text-center font-mono text-xs text-zinc-400">{s.receiver.upi}</p>
      {qr && (
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-white/10 bg-black/30 p-3">
          <img src={qr} alt={`QR code to pay ${name} ₹${amount}`} className="h-28 w-28 shrink-0 rounded-lg bg-white p-1.5" />
          <div className="min-w-0 text-[12px] leading-snug text-zinc-400">
            <p className="font-semibold text-zinc-200">Or use the QR</p>
            <p>Save it, then in PhonePe tap <b className="text-zinc-200">Scan</b> → the gallery icon and pick it. Or scan it from another phone.</p>
            <a href={qr} download={`pay-${name.toLowerCase()}-${amount}.png`} className="mt-1.5 inline-flex items-center gap-1 font-semibold text-ember-300"><Download className="h-3.5 w-3.5" aria-hidden />Save QR</a>
          </div>
        </div>
      )}
      <p className="mt-1.5 text-[11px] text-zinc-500">PhonePe blocks pay links from apps for safety, so pay to the UPI ID, number or QR.</p>

      <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-zinc-500">2 · Send the payment screenshot</p>
      <input ref={fileRef} type="file" accept="image/*" className="sr-only" aria-label="Payment screenshot"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void send(f); }} />
      <Button variant="ghost" className="mt-1.5 h-12 w-full justify-center border border-white/15" disabled={busy} onClick={() => fileRef.current?.click()}
        icon={busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ImagePlus className="h-4 w-4" aria-hidden />}>
        {busy ? 'Sending…' : 'I paid · upload screenshot'}
      </Button>
      <p className="mt-1 text-center text-[11px] text-zinc-500">{name} gets it and confirms the money came.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ the pop-up on opening + the lock */

type Step = 'ask' | 'upload' | 'later' | 'pay' | null;

/** Mounted once in the layout: asks "Played TDM today?" when the app opens, and locks the app over an unpaid missed day. */
export function TdmGate() {
  const q = useTdmMe();
  const s = q.data;
  const refresh = useRefreshTdm();
  const toast = useToast();
  const [step, setStep] = useState<Step>(null);
  const [skipping, setSkipping] = useState(false);

  const todayOwed = s?.owed.filter((f) => f.date === s.today) ?? [];
  const paidToday = Boolean(s?.pending?.dates.includes(s.today));
  const hasDue = Boolean(s && s.owedTotal > 0);
  const needsAsk = Boolean(s?.on && s.plays && !s.day?.done && !paidToday && !todayOwed.length);
  const wantsOpen = needsAsk || hasDue;

  // Ask once each time the app is opened (a new tab/launch), not on every page.
  useEffect(() => {
    if (!s || !wantsOpen) return;
    const key = `tdm-asked-${s.today}`;
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch { /* private mode */ }
    // Overdue dues come first, as a warning; otherwise today's question (which shows any due too).
    setStep((cur) => cur ?? (s.overdueTotal > 0 || !needsAsk ? 'pay' : 'ask'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.today, wantsOpen]);

  useEffect(() => {
    const open = (e: Event) => setStep((e as CustomEvent<Step>).detail ?? 'upload');
    window.addEventListener(OPEN_EVENT, open);
    return () => window.removeEventListener(OPEN_EVENT, open);
  }, []);

  if (!s?.on || !s.plays) return null;
  const firstPayBy = s.owed.map((f) => f.payBy ?? '').filter(Boolean).sort()[0];

  const close = () => setStep(null);
  async function skipToday() {
    setSkipping(true);
    try { await api.tdmSkip(); await refresh(); setStep('pay'); } catch (e) { toast.error(e); } finally { setSkipping(false); }
  }

  return (
    <Modal open={step !== null} onClose={close} labelledBy="tdm-h">
      <div className="p-5">
        <div className="mb-4 flex items-start gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-ember-500/15 ring-1 ring-ember-400/40"><Crosshair className="h-5 w-5 text-ember-300" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <h2 id="tdm-h" className="font-display text-2xl font-bold uppercase leading-tight text-white">
              {step === 'pay' ? (s.overdueTotal > 0 ? 'Pay your due now' : 'TDM due') : step === 'later' ? 'Not played yet' : step === 'upload' ? 'Send TDM proof' : 'Played TDM today?'}
            </h2>
            <p className="text-sm text-zinc-400">Daily deal: {s.minMatches} TDM matches{s.day && s.day.matches > 0 && !s.day.done ? ` · ${s.day.matches}/${s.minMatches} so far` : ''}</p>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-lg text-zinc-400 hover:bg-white/5"><X className="h-5 w-5" aria-hidden /></button>
        </div>

        {step === 'ask' && hasDue && (
          <button type="button" onClick={() => setStep('pay')}
            className={cn('mb-3 flex w-full items-center gap-2 rounded-xl border p-3 text-left text-sm',
              s.overdueTotal > 0 ? 'border-red-400/50 bg-red-500/15 text-red-100' : 'border-amber-400/40 bg-amber-500/10 text-amber-100')}>
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
            <span className="flex-1">You owe <b>₹{s.owedTotal}</b>{s.overdueTotal > 0 ? ` (₹${s.overdueTotal} overdue)` : firstPayBy ? `, pay by ${niceDay(firstPayBy)}` : ''}.</span>
            <span className="font-semibold">Pay</span>
          </button>
        )}
        {step === 'ask' && (
          <div className="grid gap-2">
            <Button className="h-14 justify-center text-base" onClick={() => setStep('upload')} icon={<Check className="h-5 w-5" aria-hidden />}>Yes · send screenshot</Button>
            <Button variant="ghost" className="h-14 justify-center border border-white/15 text-base" onClick={() => setStep('later')} icon={<X className="h-5 w-5" aria-hidden />}>No, not yet</Button>
          </div>
        )}

        {step === 'upload' && s.day?.done && (
          <p className="flex items-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/10 p-3 text-sm text-emerald-100">
            <CheckCircle2 className="h-4 w-4 text-emerald-300" aria-hidden />You're done for today ({s.day.matches} matches).
          </p>
        )}
        {step === 'upload' && !s.day?.done && <ProofUpload minMatches={s.minMatches} onDone={() => setTimeout(close, 1600)} />}

        {step === 'later' && (
          <div className="grid gap-2">
            <Option icon={<Clock className="h-5 w-5 text-sky-300" aria-hidden />} title="I'll play later today" text="Play before midnight and send the screenshot. You'll get a reminder at 9 PM." onClick={close} />
            {s.paysFines && (
              <Option icon={<IndianRupee className="h-5 w-5 text-ember-300" aria-hidden />} busy={skipping}
                title={`Not playing today · pay ₹${s.todayFine}`}
                text={`It's added to your dues (pay now or within 4 days). Miss tomorrow too and it's ₹${s.todayFine * 2}.`}
                onClick={() => void skipToday()} />
            )}
            <p className="mt-1 text-center text-[11px] text-zinc-500">No proof by midnight = ₹{s.todayFine || 0} fine, to pay within 4 days.</p>
          </div>
        )}

        {step === 'pay' && (todayOwed.length || s.owedTotal ? (
          <>
            {s.overdueTotal > 0 ? (
              <p role="alert" className="mb-3 flex items-start gap-2 rounded-xl border border-red-400/50 bg-red-500/15 p-3 text-sm text-red-100">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /><span><b>₹{s.overdueTotal} is overdue.</b> It wasn't paid within 4 days. Pay it now.</span>
              </p>
            ) : firstPayBy ? (
              <p className="mb-3 text-sm text-zinc-300">You can pay later, by <b className="text-white">{niceDay(firstPayBy)}</b>. After that you'll get a warning every day.</p>
            ) : null}
            {s.lastRejected && (
              <p className="mb-3 flex items-start gap-2 rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm text-red-100">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{s.selfPay ? 'The admin' : short(s.receiver.ign)} said your last payment didn't come. Pay again.
              </p>
            )}
            <PayPanel s={s} amount={s.owedTotal} days={s.owed} onSent={() => setStep(s.day?.done || todayOwed.length || paidToday ? null : 'upload')} />
            <div className="mt-3 grid gap-2">
              {needsAsk && <Button variant="ghost" className="h-11 justify-center border border-white/10" onClick={() => setStep('ask')}>Pay later · send today's TDM first</Button>}
              {!needsAsk && <Button variant="ghost" className="h-11 justify-center border border-white/10" onClick={close}>Pay later</Button>}
            </div>
            <details className="mt-3 rounded-xl border border-white/10 bg-black/20 p-3">
              <summary className="cursor-pointer text-sm font-semibold text-zinc-200">Played on a missed day? Send that day's screenshot</summary>
              <p className="mt-2 text-xs text-zinc-400">If Career Results shows {s.minMatches} TDM matches on that date, its unpaid fine is removed.</p>
              <div className="mt-3"><ProofUpload minMatches={s.minMatches} /></div>
            </details>
          </>
        ) : s.pending ? (
          <p className="rounded-xl border border-sky-400/40 bg-sky-500/10 p-3 text-sm text-sky-100">₹{s.pending.amount} sent. Waiting for {s.selfPay ? 'the admin' : short(s.receiver.ign)} to confirm.</p>
        ) : <p className="text-sm text-zinc-400">Nothing to pay.</p>)}
      </div>
    </Modal>
  );
}

function Option({ icon, title, text, onClick, busy }: { icon: ReactNode; title: string; text: string; onClick: () => void; busy?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={busy}
      className="flex items-start gap-3 rounded-xl border border-white/10 bg-black/30 p-3.5 text-left transition-colors hover:border-white/20 hover:bg-white/[0.04] disabled:opacity-60">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white/[0.05]">{busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : icon}</span>
      <span className="min-w-0">
        <span className="block font-display text-base font-bold uppercase text-white">{title}</span>
        <span className="block text-[13px] leading-snug text-zinc-400">{text}</span>
      </span>
    </button>
  );
}

/* ------------------------------------------------------------------ Home: today's board */

function ImageModal({ src, title, onClose }: { src: string | null; title: string; onClose: () => void }) {
  return (
    <Modal open={Boolean(src)} onClose={onClose} labelledBy="tdm-img-h">
      <div className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="tdm-img-h" className="font-display text-lg font-bold uppercase text-white">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-lg text-zinc-400 hover:bg-white/5"><X className="h-5 w-5" aria-hidden /></button>
        </div>
        {src && <img src={src} alt={title} className="w-full rounded-xl border border-white/10" />}
      </div>
    </Modal>
  );
}

/** Home: a compact TDM strip. Who has played today at a glance; tap a ✓ photo for the screenshot. */
export function TdmCard() {
  const { user } = useAuth();
  const board = useQuery({ queryKey: ['tdm-board'], queryFn: api.tdmBoard, staleTime: 20_000 });
  const me = useTdmMe();
  const toast = useToast();
  const [view, setView] = useState<{ src: string; title: string } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const b = board.data;
  if (!b?.on) return null;
  const s = me.data;
  const doneCount = b.players.filter((p) => p.done).length;

  async function open(p: NonNullable<typeof b>['players'][number]) {
    if (!p.hasImage) return;
    setOpening(p.userId);
    try { setView({ src: (await api.tdmProofImage(p.userId)).image, title: `${short(p.ign)} · TDM today` }); } catch (e) { toast.error(e); } finally { setOpening(null); }
  }

  return (
    <section aria-labelledby="tdm-card-h" className="glass gborder px-4 py-3.5">
      <div className="flex items-center gap-2">
        <Swords className="h-4 w-4 text-ember-400" aria-hidden />
        <h2 id="tdm-card-h" className="font-display text-base font-bold uppercase tracking-wide text-white">TDM today</h2>
        <span className={cn('rounded-md px-1.5 py-0.5 font-mono text-[11px]', doneCount === b.players.length ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/[0.06] text-zinc-300')}>{doneCount}/{b.players.length}</span>
        <Link to="/calendar?view=tdm" className="ml-auto text-xs font-semibold text-ember-300 hover:text-ember-200">All days</Link>
      </div>

      <ul className={cn('mt-3 gap-1', b.players.length <= 5 ? 'grid grid-cols-5' : 'flex overflow-x-auto pb-0.5 [scrollbar-width:none]')}>
        {b.players.map((p) => {
          const mine = p.userId === user?._id;
          const label = p.paused ? 'paused' : p.done ? `${p.matches} ✓` : p.matches ? `${p.matches}/${b.minMatches}` : 'not yet';
          return (
            <li key={p.userId} className="min-w-0 shrink-0">
              <button type="button" onClick={() => void open(p)} disabled={!p.hasImage}
                aria-label={`${short(p.ign)}: ${p.done ? `played ${p.matches}` : p.paused ? 'paused' : `${p.matches} of ${b.minMatches}`}${p.owed ? `, owes ₹${p.owed}` : ''}${p.hasImage ? '. Tap to see the screenshot' : ''}`}
                className="group flex w-full min-w-[3.6rem] flex-col items-center gap-1 rounded-xl py-1 transition-transform active:scale-95 disabled:active:scale-100">
                <span className={cn('relative rounded-full p-[2px]', p.done ? 'bg-emerald-400' : p.matches ? 'bg-amber-400' : 'bg-white/10', mine && !p.done && 'bg-ember-400/70')}>
                  <span className="block rounded-full bg-ink-900 p-[2px]"><Avatar name={p.ign} src={p.avatar} size={40} dim={!p.done && !p.matches} /></span>
                  {p.done && <span className="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full bg-emerald-500 ring-2 ring-ink-900"><Check className="h-2.5 w-2.5 text-white" aria-hidden /></span>}
                  {opening === p.userId && <span className="absolute inset-0 grid place-items-center rounded-full bg-black/50"><Loader2 className="h-4 w-4 animate-spin text-white" aria-hidden /></span>}
                </span>
                <span className="w-full truncate text-center text-[11px] font-semibold text-zinc-100">{short(p.ign)}</span>
                <span className={cn('font-mono text-[10px] leading-none', p.done ? 'text-emerald-300' : p.matches ? 'text-amber-300' : 'text-zinc-500')}>{label}</span>
                {p.owed > 0 && !p.paying && !p.paused && <span className={cn('rounded px-1 font-mono text-[9px] leading-[14px]', p.overdue ? 'bg-red-500/25 text-red-200' : 'bg-amber-500/15 text-amber-300')}>₹{p.owed}</span>}
              </button>
            </li>
          );
        })}
      </ul>

      {s?.plays && (!s.day?.done || s.owedTotal > 0) && (
        <div className="mt-2.5 flex gap-2">
          {!s.day?.done && (
            <button type="button" onClick={() => openTdm('upload')} className="btn-primary h-10 flex-1 justify-center text-sm">
              <ImagePlus className="h-4 w-4" aria-hidden />{s.day?.matches ? `More · ${s.day.matches}/${s.minMatches}` : 'Upload TDM'}
            </button>
          )}
          {s.owedTotal > 0 && (
            <button type="button" onClick={() => openTdm('pay')}
              className={cn('flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border text-sm font-semibold', s.overdueTotal > 0 ? 'border-red-400/50 bg-red-500/10 text-red-100' : 'border-white/15 text-zinc-100 hover:bg-white/5')}>
              <IndianRupee className="h-4 w-4" aria-hidden />{s.overdueTotal > 0 ? `Overdue ₹${s.owedTotal}` : `Pay ₹${s.owedTotal}`}
            </button>
          )}
        </div>
      )}
      {s?.pending && <p className="mt-2 text-center text-[11px] text-sky-300">₹{s.pending.amount} sent · waiting for {s.selfPay ? 'the admin' : short(s.receiver.ign)} to confirm</p>}
      <ImageModal src={view?.src ?? null} title={view?.title ?? ''} onClose={() => setView(null)} />
    </section>
  );
}

/* ------------------------------------------------------------------ the receiver / admin: payments to check */

export function TdmPaymentsCard() {
  const { user } = useAuth();
  const board = useQuery({ queryKey: ['tdm-board'], queryFn: api.tdmBoard, staleTime: 20_000 });
  const canCheck = Boolean(user?.isAdmin || (board.data?.receiverId && board.data.receiverId === user?._id));
  const q = useQuery({ queryKey: ['tdm-payments'], queryFn: api.tdmPayments, enabled: canCheck });
  const refresh = useRefreshTdm();
  const toast = useToast();
  const dialog = useDialog();
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<TdmPaymentItem | null>(null);
  const list = q.data?.pending ?? [];
  if (!canCheck || !list.length) return null;

  async function answer(p: TdmPaymentItem, ok: boolean) {
    if (!ok && !await dialog.confirm(`₹${p.amount} not received?`, { text: `${short(p.ign)} is told to pay again, and their app locks again if the day has passed.`, confirmLabel: 'Not received', danger: true })) return;
    setBusy(p.id);
    try {
      await api.tdmReview(p.id, ok);
      toast.success(ok ? `₹${p.amount} from ${short(p.ign)} confirmed` : `${short(p.ign)} asked to pay again`);
      await refresh();
    } catch (e) { toast.error(e); } finally { setBusy(null); }
  }

  return (
    <section aria-labelledby="tdm-pay-h" className="glass gborder p-4 sm:p-5">
      <h2 id="tdm-pay-h" className="mb-3 flex items-center gap-2 text-xl font-bold uppercase text-white">
        <IndianRupee className="h-5 w-5 text-ember-400" aria-hidden />Fine payments
        <span className="ml-1 rounded-md bg-ember-500/15 px-1.5 font-mono text-sm text-ember-300">{list.length}</span>
      </h2>
      <ul className="space-y-2">
        <AnimatePresence initial={false}>
          {list.map((p) => (
            <motion.li key={p.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }}
              className="rounded-xl border border-white/[0.07] bg-black/30 p-3">
              <div className="flex items-center gap-3">
                <button type="button" onClick={() => setView(p)} aria-label={`See ${short(p.ign)}'s payment screenshot`}
                  className="relative h-16 w-12 shrink-0 overflow-hidden rounded-lg border border-white/10">
                  {p.image ? <img src={p.image} alt="" className="h-full w-full object-cover" /> : <Avatar name={p.ign} src={p.avatar} size={48} />}
                </button>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-display text-base font-bold uppercase text-white"><span className="truncate">{short(p.ign)}</span><span className="font-mono text-ember-300">₹{p.amount}</span></p>
                  <p className="text-xs leading-snug text-zinc-400">Missed {p.dates.map((d) => niceDay(d)).join(', ')} · {ago(p.at)}</p>
                  <button type="button" onClick={() => setView(p)} className="text-xs font-semibold text-ember-300">See screenshot</button>
                </div>
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <button type="button" disabled={busy === p.id} onClick={() => void answer(p, false)}
                  className="flex h-11 items-center justify-center gap-1.5 rounded-lg border border-white/10 text-sm font-semibold text-zinc-300 hover:bg-white/5 disabled:opacity-50"><X className="h-4 w-4" aria-hidden />Not received</button>
                <button type="button" disabled={busy === p.id} onClick={() => void answer(p, true)} className="btn-primary h-11 justify-center">
                  <Check className="h-4 w-4" aria-hidden />Received
                </button>
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <ImageModal src={view?.image ?? null} title={view ? `${short(view.ign)} · ₹${view.amount}` : ''} onClose={() => setView(null)} />
    </section>
  );
}

/* ------------------------------------------------------------------ admin settings */

/** Admin: pause / resume the deal for one teammate, and reset what they owe. */
function TdmPlayersList({ players, base }: { players: TdmPlayerState[]; base: number }) {
  const refresh = useRefreshTdm();
  const qc = useQueryClient();
  const toast = useToast();
  const dialog = useDialog();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [history, setHistory] = useState<TdmPlayerState | null>(null);
  const after = () => Promise.all([refresh(), qc.invalidateQueries({ queryKey: ['tdm-settings'] }), qc.invalidateQueries({ queryKey: ['tdm-history'] })]);

  async function saveAmount(p: TdmPlayerState, value: number | null) {
    setBusy(p.userId);
    try {
      await api.tdmAmount(p.userId, value);
      toast.success(value ? `${short(p.ign)}: ₹${value} from today, then ₹${value * 2}, ₹${value * 4}…` : `${short(p.ign)} back to the team amount (₹${base})`);
      setEditing(null);
      await after();
    } catch (e) { toast.error(e); } finally { setBusy(null); }
  }

  async function pause(p: TdmPlayerState) {
    const next = !p.paused;
    if (!next || await dialog.confirm(`Pause the TDM deal for ${short(p.ign)}?`, {
      text: `${short(p.ign)} won't be asked for screenshots, won't get fines and won't be locked until you turn it back on.${p.owed ? ` The ₹${p.owed} they owe stays for when it's back on.` : ''}`,
      confirmLabel: 'Pause',
    })) {
      setBusy(p.userId);
      try { await api.tdmPause(p.userId, next); toast.success(next ? `Paused for ${short(p.ign)}` : `Back on for ${short(p.ign)}${p.owed ? ` · owes ₹${p.owed}` : ''}`); await after(); }
      catch (e) { toast.error(e); } finally { setBusy(null); }
    }
  }
  async function reset(p: TdmPlayerState) {
    if (!await dialog.confirm(`Reset ${short(p.ign)}'s fine?`, {
      text: `${p.owed ? `The ₹${p.owed} they owe is cleared. ` : ''}Missed days start counting again from today, so their next fine is ₹${base}.${p.paying ? ' A payment already sent still waits for the check.' : ''}`,
      confirmLabel: 'Reset', danger: true,
    })) return;
    setBusy(p.userId);
    try { await api.tdmReset(p.userId); toast.success(`${short(p.ign)} reset`); await after(); }
    catch (e) { toast.error(e); } finally { setBusy(null); }
  }

  return (
    <div className="mt-5 border-t border-white/10 pt-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Players</p>
      <ul className="mt-2 space-y-2">
        {players.map((p) => (
          <li key={p.userId} className={cn('rounded-xl border p-2.5', p.paused ? 'border-white/[0.06] bg-black/20' : 'border-white/10 bg-black/30')}>
            <div className="flex items-center gap-3">
              <Avatar name={p.ign} src={p.avatar} size={40} dim={p.paused} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-display text-base font-bold uppercase text-white">{short(p.ign)}</p>
                <p className="text-xs text-zinc-400">
                  {p.receiver && <span className="text-ember-300">Gets the fines · </span>}
                  {p.paused ? <span className="font-semibold text-zinc-300">Paused</span> : p.owed ? <span className="text-red-300">Owes ₹{p.owed}</span> : 'Nothing owed'}
                  {p.paused && p.owed > 0 && <span className="text-red-300"> · owes ₹{p.owed}</span>}
                  {p.paying && <span className="text-sky-300"> · payment to check</span>}
                  {!p.paused && p.owed > 0 && p.streak > 1 && <span> · missed {p.streak} days in a row</span>}
                </p>
                {<p className="text-[11px] text-zinc-500">Fine ₹{p.base || base}{p.base ? ' (set by you)' : ''}, doubling for days in a row</p>}
              </div>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" disabled={busy === p.userId} onClick={() => void pause(p)}
                className={cn('flex h-10 items-center justify-center gap-1.5 rounded-lg border text-sm font-semibold disabled:opacity-50',
                  p.paused ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/15' : 'border-white/10 text-zinc-200 hover:bg-white/5')}>
                {p.paused ? <><Play className="h-4 w-4" aria-hidden />Turn on</> : <><Pause className="h-4 w-4" aria-hidden />Pause</>}
              </button>
              <button type="button" disabled={busy === p.userId} onClick={() => void reset(p)}
                className="flex h-10 items-center justify-center gap-1.5 rounded-lg border border-white/10 text-sm font-semibold text-zinc-200 hover:bg-white/5 disabled:opacity-40">
                <RotateCcw className="h-4 w-4" aria-hidden />Reset fine
              </button>
              <button type="button" disabled={busy === p.userId} onClick={() => { setEditing(editing === p.userId ? null : p.userId); setAmount(String(p.base || base)); }}
                aria-expanded={editing === p.userId}
                className="flex h-10 items-center justify-center gap-1.5 rounded-lg border border-white/10 text-sm font-semibold text-zinc-200 hover:bg-white/5 disabled:opacity-40">
                <IndianRupee className="h-4 w-4" aria-hidden />Set amount
              </button>
              <button type="button" onClick={() => setHistory(p)}
                className="flex h-10 items-center justify-center gap-1.5 rounded-lg border border-white/10 text-sm font-semibold text-zinc-200 hover:bg-white/5">
                <History className="h-4 w-4" aria-hidden />History
              </button>
            </div>
            {editing === p.userId && (
              <div className="mt-2 rounded-lg border border-ember-400/30 bg-ember-500/[0.06] p-2.5">
                <label className="block text-xs text-zinc-300">
                  Amount for {short(p.ign)} from today
                  <div className="mt-1 flex gap-2">
                    <span className="relative flex-1">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400">₹</span>
                      <input type="number" inputMode="numeric" min={1} max={100000} className="input h-11 w-full !pl-7" value={amount} onChange={(e) => setAmount(e.target.value)} />
                    </span>
                    <Button className="h-11 px-4" disabled={busy === p.userId || !(Number(amount) >= 1)} onClick={() => void saveAmount(p, Math.round(Number(amount)))}>Save</Button>
                  </div>
                </label>
                <p className="mt-1.5 text-[11px] text-zinc-400">
                  {Number(amount) >= 1 ? `Missing today costs ₹${Math.round(Number(amount))}, then ₹${Math.round(Number(amount)) * 2}, ₹${Math.round(Number(amount)) * 4}… What they already owe stays.` : 'Enter an amount.'}
                </p>
                {p.base > 0 && <button type="button" onClick={() => void saveAmount(p, null)} className="mt-1 text-xs font-semibold text-ember-300">Use the team amount (₹{base}) instead</button>}
              </div>
            )}
          </li>
        ))}
      </ul>
      <Modal open={Boolean(history)} onClose={() => setHistory(null)} labelledBy="tdm-hist-h">
        <div className="p-5">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="tdm-hist-h" className="font-display text-xl font-bold uppercase text-white">{history ? short(history.ign) : ''} · payments</h2>
            <button type="button" onClick={() => setHistory(null)} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-lg text-zinc-400 hover:bg-white/5"><X className="h-5 w-5" aria-hidden /></button>
          </div>
          {history && <TdmHistoryView userId={history.userId} />}
        </div>
      </Modal>
    </div>
  );
}

const FINE_LABEL = {
  owed: ['Not paid', 'bg-red-500/15 text-red-300'],
  pending: ['Checking', 'bg-sky-500/15 text-sky-300'],
  paid: ['Paid', 'bg-emerald-500/15 text-emerald-300'],
  waived: ['Cleared', 'bg-white/10 text-zinc-300'],
} as const;
const PAY_LABEL = {
  pending: ['Waiting for check', 'bg-sky-500/15 text-sky-300'],
  ok: ['Received', 'bg-emerald-500/15 text-emerald-300'],
  rejected: ['Not received', 'bg-red-500/15 text-red-300'],
} as const;

/** Every fine and payment of one player (their own, or anyone's for the admin). */
export function TdmHistoryView({ userId }: { userId?: string }) {
  const q = useQuery({ queryKey: ['tdm-history', userId ?? 'me'], queryFn: () => api.tdmHistory(userId) });
  const h = q.data;
  if (q.isLoading) return <p className="py-6 text-center text-sm text-zinc-400"><Loader2 className="mr-1.5 inline h-4 w-4 animate-spin" aria-hidden />Loading…</p>;
  if (!h) return <p className="text-sm text-zinc-400">Couldn't load the history.</p>;
  const tiles = [
    ['Paid', h.totals.paid, 'text-emerald-300'], ['To pay', h.totals.owed, 'text-red-300'],
    ['Checking', h.totals.checking, 'text-sky-300'], ['Cleared', h.totals.waived, 'text-zinc-300'],
  ] as const;
  return (
    <div>
      <div className="grid grid-cols-4 gap-1.5">
        {tiles.map(([label, v, tone]) => (
          <div key={label} className="rounded-lg border border-white/[0.07] bg-black/30 px-2 py-2 text-center">
            <p className={cn('font-display text-lg font-bold leading-none', tone)}>₹{v}</p>
            <p className="mt-1 text-[10px] uppercase tracking-wider text-zinc-500">{label}</p>
          </div>
        ))}
      </div>
      <p className="mt-2 text-xs text-zinc-400">Fine: ₹{h.amount}{h.customAmount ? ' (set by the admin)' : ''} for a missed day, doubling for days in a row.</p>

      <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-zinc-500">Missed days</p>
      {h.fines.length ? (
        <ul className="mt-1.5 divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] bg-black/20">
          {h.fines.map((f) => {
            const [label, tone] = FINE_LABEL[f.status];
            return (
              <li key={f.date} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 text-zinc-200">{niceDay(f.date)}{f.streak > 1 && <span className="text-xs text-zinc-500"> · {f.streak} in a row</span>}</span>
                <span className="font-mono text-white">₹{f.amount}</span>
                <span className={cn('w-[4.75rem] rounded px-1.5 py-0.5 text-center text-[11px] font-semibold', tone)}>{label}</span>
              </li>
            );
          })}
        </ul>
      ) : <p className="mt-1.5 text-sm text-zinc-400">No missed days. 💪</p>}

      <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-zinc-500">Payments sent</p>
      {h.payments.length ? (
        <ul className="mt-1.5 divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] bg-black/20">
          {h.payments.map((p) => {
            const [label, tone] = PAY_LABEL[p.status];
            return (
              <li key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block text-zinc-200">{new Date(p.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
                  <span className="block truncate text-[11px] text-zinc-500">For {p.dates.map((d) => niceDay(d)).join(', ')}</span>
                </span>
                <span className="font-mono text-white">₹{p.amount}</span>
                <span className={cn('w-[6.5rem] rounded px-1.5 py-0.5 text-center text-[11px] font-semibold', tone)}>{label}</span>
              </li>
            );
          })}
        </ul>
      ) : <p className="mt-1.5 text-sm text-zinc-400">No payments yet.</p>}
    </div>
  );
}

/** Settings for a player: their own TDM payment history. */
export function TdmMyHistoryCard() {
  const { user } = useAuth();
  const me = useTdmMe();
  if (!user || user.isAdmin || !me.data?.on) return null;
  return (
    <section aria-labelledby="tdm-myhist-h" className="glass gborder p-4 sm:p-5">
      <h2 id="tdm-myhist-h" className="mb-3 flex items-center gap-2 text-xl font-bold uppercase text-white"><History className="h-5 w-5 text-ember-400" aria-hidden />TDM payment history</h2>
      {me.data.paused && <p className="mb-3 rounded-lg bg-white/[0.06] px-3 py-2 text-sm text-zinc-300">The admin has paused the TDM deal for you.</p>}
      <TdmHistoryView />
    </section>
  );
}

export function TdmSettingsCard() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ['tdm-settings'], queryFn: api.tdmSettings, enabled: Boolean(user?.isAdmin) });
  const refresh = useRefreshTdm();
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState<{ on: boolean; startDate: string; receiverId: string; upi: string; base: number; minMatches: number } | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (q.data && !f) setF({ on: q.data.on, startDate: q.data.startDate, receiverId: q.data.receiverId, upi: q.data.upi, base: q.data.base, minMatches: q.data.minMatches }); }, [q.data, f]);
  if (!user?.isAdmin || !q.data || !f) return null;

  async function save(next = f!) {
    setSaving(true);
    try {
      await api.saveTdmSettings(next);
      toast.success(next.on ? 'TDM deal is on' : 'TDM deal saved (off)');
      await Promise.all([refresh(), qc.invalidateQueries({ queryKey: ['tdm-settings'] })]);
    } catch (e) { toast.error(e); } finally { setSaving(false); }
  }
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const amounts = [1, 2, 3, 4].map((n) => f.base * 2 ** (n - 1));

  return (
    <section aria-labelledby="tdm-set-h" className="glass gborder p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 id="tdm-set-h" className="flex items-center gap-2 text-xl font-bold uppercase text-white"><Swords className="h-5 w-5 text-ember-400" aria-hidden />Daily TDM deal</h2>
        <button type="button" role="switch" aria-checked={f.on} aria-label="TDM deal on" onClick={() => { const n = { ...f, on: !f.on }; setF(n); void save(n); }}
          className={cn('relative h-7 w-12 rounded-full transition-colors', f.on ? 'bg-ember-500' : 'bg-white/15')}>
          <span className={cn('absolute top-1 h-5 w-5 rounded-full bg-white transition-all', f.on ? 'left-6' : 'left-1')} />
        </button>
      </div>
      <p className="mt-1 text-sm text-zinc-400">
        Each player plays {f.minMatches} TDM matches a day and sends the screenshot. Missed days in a row cost ₹{amounts.join(', ₹')}… paid to the receiver. The app locks until a missed day is paid.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-zinc-500">Starts on</span>
          <input type="date" className="input h-11 w-full" value={f.startDate} onChange={(e) => set({ startDate: e.target.value })} /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-zinc-500">Fines go to</span>
          <select className="input h-11 w-full" value={f.receiverId} onChange={(e) => set({ receiverId: e.target.value })}>
            <option value="">Pick a player</option>
            {q.data.players.map((p) => <option key={p.userId} value={p.userId}>{short(p.ign)}</option>)}
          </select></label>
        <label className="block sm:col-span-2"><span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-zinc-500">Their UPI ID</span>
          <input className="input h-11 w-full font-mono" value={f.upi} onChange={(e) => set({ upi: e.target.value.trim() })} autoCapitalize="off" spellCheck={false} /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-zinc-500">First fine (₹)</span>
          <input type="number" min={1} max={1000} className="input h-11 w-full" value={f.base} onChange={(e) => set({ base: Number(e.target.value) || 1 })} /></label>
        <label className="block"><span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-zinc-500">TDM matches a day</span>
          <input type="number" min={1} max={10} className="input h-11 w-full" value={f.minMatches} onChange={(e) => set({ minMatches: Number(e.target.value) || 1 })} /></label>
      </div>
      <Button className="mt-3 h-11 w-full justify-center sm:w-auto" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</Button>
      <TdmPlayersList players={q.data.players} base={f.base} />
    </section>
  );
}
