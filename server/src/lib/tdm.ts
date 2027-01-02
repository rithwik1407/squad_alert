import { Types } from 'mongoose';
import { AppFlag, isAdmin, Team, TdmDay, TdmFine, TdmPayment, TdmPlayer, User } from '../models/index.js';
import { HttpError } from './errors.js';
import { extractJson, readImage, type VisionTask } from './scorecard.js';
import { todayIST } from './schedule.js';
import { notifyPeople } from './notifyPeople.js';

/* ------------------------------------------------------------------ rules (pure, tested) */

export const DEFAULT_TDM_UPI = '9666243431.wallet@phonepe';

/** A missed day's fine can be paid later: this many days, then the player is warned every day until it's paid. */
export const GRACE_DAYS = 4;
/** Last day to pay the fine for a missed day d. */
export const payBy = (d: string) => addDays(d, GRACE_DAYS);
export const isOverdue = (d: string, today: string) => today > payBy(d);
/** Days of TDM screenshots kept in the database. */
export const SHOT_DAYS = 60;

/** YYYY-MM-DD plus n days. */
export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** 1st missed day in a row = base, 2nd = 2×, 3rd = 4×, ... */
export function fineAmount(base: number, streak: number): number {
  return base * 2 ** Math.min(Math.max(streak, 1) - 1, 20);
}

export interface FineToMake { date: string; streak: number; amount: number }

/**
 * Walk the days from `from` up to (not including) `until` and say which missed days still need a fine.
 * A day with a proof resets the run; a day without one adds to it. Days that already have a fine keep it.
 * Also returns the run of missed days just before `until`.
 */
export function finesToMake(opts: { from: string; until: string; done: Set<string>; existing: Set<string>; base: number; paused?: (d: string) => boolean }) {
  const make: FineToMake[] = [];
  let streak = 0;
  if (!opts.from) return { make, streak };
  for (let d = opts.from; d < opts.until; d = addDays(d, 1)) {
    if (opts.done.has(d)) { streak = 0; continue; }
    // A paused day is neither played nor missed: the run just carries on afterwards.
    if (opts.paused?.(d)) continue;
    streak += 1;
    if (!opts.existing.has(d)) make.push({ date: d, streak, amount: fineAmount(opts.base, streak) });
  }
  return { make, streak };
}

/* ------------------------------------------------------------------ reading the Career Results screenshot */

export interface CareerRow { mode: string; detail: string; date: string; time: string; result: string }

/** The image isn't a BGMI Career Results list. */
export class NotCareerScreenError extends HttpError {
  name = 'NotCareerScreenError';
  constructor() { super(422, 'This is not the Career Results screen. In BGMI open Data → Career Results and screenshot the list of matches.'); }
}

const PROMPT = `This is a BGMI (Battlegrounds Mobile India) "Career Results" screen: a list of the player's recent matches.
Each row shows a result label (Victory, Failed, SSS, a rank...), a mode name on top (e.g. "Arena", "Ranked Classic Mode (TPP)"),
a detail line under it (e.g. "Squad-Arena Training: Warehouse", "Squad-Livik") and a date line like "India-12/26 14:18".
Return EVERY row, top to bottom, one object per match. Count carefully: there are usually 4 to 6 rows, and the last one is often cut off
at the bottom of the screen; include it whenever its date line is readable. Never merge two rows or skip one that looks like the one above it
(several TDM rows in a row are normal). For each row give:
mode (top line), detail (the line under it), date as MM/DD exactly as shown (e.g. "12/26"), time as HH:MM (e.g. "14:18"), result label.
Set isCareerResults to true only if the image really is this Career Results list. For anything else set it to false and return no rows.`;

const JSON_HINT = `
Reply with JSON only, no other text, in exactly this shape:
{"isCareerResults": true, "rows": [{"mode": "Arena", "detail": "Squad-Arena Training: Warehouse", "date": "12/26", "time": "14:18", "result": "Victory"}]}`;

const ROW = { mode: 'string', detail: 'string', date: 'string', time: 'string', result: 'string' } as const;
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['isCareerResults', 'rows'],
  properties: {
    isCareerResults: { type: 'boolean' },
    rows: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: Object.keys(ROW), properties: Object.fromEntries(Object.keys(ROW).map((k) => [k, { type: 'string' }])) },
    },
  },
};
const GEMINI_SCHEMA = {
  type: 'OBJECT', required: ['isCareerResults', 'rows'],
  properties: {
    isCareerResults: { type: 'BOOLEAN' },
    rows: { type: 'ARRAY', items: { type: 'OBJECT', required: Object.keys(ROW), properties: Object.fromEntries(Object.keys(ROW).map((k) => [k, { type: 'STRING' }])) } },
  },
};

export function toCareerRows(text: string): CareerRow[] {
  const p = extractJson<{ isCareerResults?: boolean; rows?: Partial<CareerRow>[] }>(text, 'Could not read that screenshot. Try a clearer one.');
  const rows = (p.rows ?? []).map((r) => ({
    mode: String(r.mode ?? '').trim(), detail: String(r.detail ?? '').trim(),
    date: String(r.date ?? '').trim(), time: String(r.time ?? '').trim(), result: String(r.result ?? '').trim(),
  })).filter((r) => r.date || r.mode);
  if (p.isCareerResults === false || !rows.length) throw new NotCareerScreenError();
  return rows;
}

const TASK: VisionTask<CareerRow[]> = {
  prompt: PROMPT, jsonHint: JSON_HINT, schema: SCHEMA, geminiSchema: GEMINI_SCHEMA,
  parse: toCareerRows, isFinal: (e) => e instanceof NotCareerScreenError, manual: 'try again in a minute',
  // A player is waiting on this: ask every reader at once. A fast reader can skip a row (often the last one),
  // so the answer with the most TDM matches within a few seconds of the first wins.
  race: true,
  score: (rows) => rows.filter(isTdm).length,
  settleMs: 7_000,
};

export function readCareerResults(dataUrl: string): Promise<CareerRow[]> {
  return readImage(dataUrl, TASK);
}

/** TDM in BGMI is the "Arena" family (Team Deathmatch, Arena Training: Warehouse, Hangar, Ruins, Library...). */
export function isTdm(r: CareerRow): boolean {
  return /arena|tdm|team\s*death\s*match|deathmatch|warehouse|hangar|ruins|library|gun\s*game/i.test(`${r.mode} ${r.detail}`)
    && !/classic|ranked\s*classic|erangel|miramar|sanhok|vikendi|livik|karakin|nusa|rondo/i.test(`${r.mode} ${r.detail}`);
}

/** "12/26" → "2026-12-26" for the year of `today` (or last year, for a December row read in early January). */
export function rowDate(raw: string, today: string): string | null {
  const m = /(\d{1,2})\s*[/.-]\s*(\d{1,2})/.exec(raw);
  if (!m) return null;
  const mm = Number(m[1]); const dd = Number(m[2]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  let y = Number(today.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, '0');
  if (`${y}-${pad(mm)}-${pad(dd)}` > addDays(today, 1)) y -= 1;
  return `${y}-${pad(mm)}-${pad(dd)}`;
}

/** The TDM matches in the rows for `day`, as unique keys, plus the other days the screenshot shows TDM for. */
export function tdmMatchesOn(rows: CareerRow[], day: string) {
  const keys = new Set<string>();
  const other = new Set<string>();
  rows.forEach((r, i) => {
    if (!isTdm(r)) return;
    const d = rowDate(r.date, day);
    if (!d) return;
    if (d === day) keys.add(`${d} ${r.time.replace(/\s+/g, '') || `#${i}`}`);
    else other.add(d);
  });
  return { keys: [...keys], otherDays: [...other].sort().reverse() };
}

/** Every TDM match in the rows, grouped by day: { '2026-12-26': ['2026-12-26 14:18', ...] }. */
export function tdmMatchesByDay(rows: CareerRow[], today: string): Map<string, string[]> {
  const byDay = new Map<string, Set<string>>();
  rows.forEach((r, i) => {
    if (!isTdm(r)) return;
    const d = rowDate(r.date, today);
    if (!d || d > today) return;
    if (!byDay.has(d)) byDay.set(d, new Set());
    byDay.get(d)!.add(`${d} ${r.time.replace(/\s+/g, '') || `#${i}`}`);
  });
  return new Map([...byDay].map(([d, k]) => [d, [...k]]));
}

/* ------------------------------------------------------------------ team state */

type TeamTdm = { on: boolean; startDate: string; receiverId: Types.ObjectId | null; upi: string; base: number; minMatches: number };
type Who = { _id: Types.ObjectId; email?: string | null; createdAt?: Date | null; status?: string | null };

export async function teamDeal(teamId: Types.ObjectId | string): Promise<TeamTdm> {
  const t = await Team.findById(teamId).select('tdm').lean();
  const d = (t?.tdm ?? {}) as Partial<TeamTdm>;
  return {
    on: Boolean(d.on), startDate: d.startDate ?? '', receiverId: d.receiverId ?? null,
    upi: d.upi || DEFAULT_TDM_UPI, base: d.base || 10, minMatches: d.minMatches || 2,
  };
}

/** Everyone but the admin plays and pays, the receiver too (he adds his own fine to the money he collects). */
export const finesApply = (_deal: TeamTdm, u: Who) => !isAdmin(u) && u.status !== 'pending';
export const isReceiver = (deal: TeamTdm, u: Who) => String(u._id) === String(deal.receiverId ?? '');
export const playsDeal = (u: Who) => !isAdmin(u) && u.status !== 'pending';

/** First day that counts for this player: the deal's start, or the day they joined if later. */
function firstDay(deal: TeamTdm, u: Who) {
  const joined = u.createdAt ? todayIST(new Date(u.createdAt)) : '';
  return deal.startDate && joined > deal.startDate ? joined : deal.startDate;
}

export interface PlayerControl { pausedFrom: string; pauses: { from: string; to: string }[]; countFrom: string; base: number }

/** True when day d falls in a pause (a finished one, or the current one). */
export function pausedOn(c: PlayerControl | null | undefined, d: string): boolean {
  if (!c) return false;
  if (c.pausedFrom && d >= c.pausedFrom) return true;
  return c.pauses.some((p) => d >= p.from && d < p.to);
}

export async function playerControl(teamId: Types.ObjectId | string, userId: Types.ObjectId | string): Promise<PlayerControl | null> {
  const c = await TdmPlayer.findOne({ teamId, userId }).lean();
  return c ? { pausedFrom: c.pausedFrom ?? '', pauses: (c.pauses ?? []).map((p) => ({ from: p.from ?? '', to: p.to ?? '' })), countFrom: c.countFrom ?? '', base: c.base ?? 0 } : null;
}

/** Make the fines for every missed day up to yesterday. Safe to call often (unique index, nothing twice). */
export async function syncFines(teamId: Types.ObjectId | string, u: Who, deal: TeamTdm, today = todayIST()) {
  if (!deal.on || !deal.startDate || !finesApply(deal, u)) return { streak: 0, base: deal.base };
  const ctl = await playerControl(teamId, u._id);
  const base = ctl?.base || deal.base;
  const first = firstDay(deal, u);
  const from = ctl?.countFrom && ctl.countFrom > first ? ctl.countFrom : first;
  const [doneUpToToday, fines] = await Promise.all([
    TdmDay.find({ teamId, userId: u._id, date: { $gte: from, $lte: today }, done: true }).distinct('date') as Promise<string[]>,
    TdmFine.find({ teamId, userId: u._id, date: { $gte: from, $lt: today } }).distinct('date'),
  ]);
  // A day that was played and proved has no due, even if "not playing today" was tapped first (unless already paid).
  if (doneUpToToday.length) await TdmFine.deleteMany({ teamId, userId: u._id, status: 'owed', date: { $in: doneUpToToday } });
  const done = doneUpToToday.filter((d) => d < today);
  const { make, streak } = finesToMake({ from, until: today, done: new Set(done as string[]), existing: new Set(fines as string[]), base, paused: (d) => pausedOn(ctl, d) });
  if (make.length) {
    await TdmFine.insertMany(make.map((f) => ({ teamId, userId: u._id, ...f })), { ordered: false }).catch((e) => {
      if ((e as { code?: number }).code !== 11000 && !/E11000/.test(String(e))) throw e;
    });
  }
  return { streak, base };
}

/** Everything one player's app needs: today's proof, fines, whether the app is locked. */
export async function myStatus(teamId: Types.ObjectId | string, u: Who, today = todayIST()) {
  const deal = await teamDeal(teamId);
  const receiver = deal.receiverId ? await User.findById(deal.receiverId).select('ign avatar').lean() : null;
  const base = {
    on: deal.on && Boolean(deal.startDate) && deal.startDate <= today, startDate: deal.startDate, today, minMatches: deal.minMatches,
    receiver: receiver ? { userId: String(receiver._id), ign: receiver.ign, avatar: receiver.avatar ?? '', upi: deal.upi } : { userId: '', ign: 'Receiver', avatar: '', upi: deal.upi },
  };
  const off = { ...base, plays: false, paused: false, paysFines: false, selfPay: false, day: null, streak: 0, todayFine: 0, owed: [], owedTotal: 0, overdueTotal: 0, pending: null, lastRejected: false, blocked: false };
  if (!base.on || !playsDeal(u)) return off;
  // Paused by the admin: no questions, no fines, no lock.
  if (pausedOn(await playerControl(teamId, u._id), today)) return { ...off, paused: true };
  const { streak, base: playerBase } = await syncFines(teamId, u, deal, today);
  const [day, fines, pending, last] = await Promise.all([
    TdmDay.findOne({ teamId, userId: u._id, date: today }).select('matches done').lean(),
    TdmFine.find({ teamId, userId: u._id, status: 'owed' }).sort({ date: 1 }).lean(),
    TdmPayment.findOne({ teamId, userId: u._id, status: 'pending' }).select('amount dates createdAt').lean(),
    TdmPayment.findOne({ teamId, userId: u._id }).sort({ createdAt: -1 }).select('status').lean(),
  ]);
  const owed = fines.map((f) => ({ date: f.date, streak: f.streak, amount: f.amount, payBy: payBy(f.date), overdue: isOverdue(f.date, today) }));
  const paysFines = finesApply(deal, u);
  return {
    ...base, plays: true, paused: false, paysFines,
    /** The receiver doesn't pay by UPI: he adds his fine to the money he holds and the admin confirms. */
    selfPay: isReceiver(deal, u),
    day: { matches: day?.matches ?? 0, done: Boolean(day?.done) },
    streak,
    /** What skipping today would cost. */
    todayFine: paysFines && !day?.done ? fineAmount(playerBase, streak + 1) : 0,
    owed, owedTotal: owed.reduce((s, f) => s + f.amount, 0),
    /** Dues not paid within GRACE_DAYS: the app warns and notifies every day. */
    overdueTotal: owed.filter((f) => f.overdue).reduce((s, f) => s + f.amount, 0),
    pending: pending ? { amount: pending.amount, dates: pending.dates, at: pending.createdAt } : null,
    lastRejected: last?.status === 'rejected',
    /** The app no longer locks: dues can be paid later, with a warning once they're overdue. */
    blocked: false,
  };
}

/* ------------------------------------------------------------------ reminders */

const shortIgn = (ign: string) => ign.replace(/^RARE\s*[|丨]\s*/i, '');

const dayMonth = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** IST clock as HH:MM. */
const istClock = (now: Date) => new Date(now.getTime() + 330 * 60_000).toISOString().slice(11, 16);

/**
 * 9 PM and 11 PM: players who haven't proved today's TDM get a nudge. 10 AM: players with an unpaid fine get
 * the amount. Each reminder goes once per day (an AppFlag records it), however often the loop runs.
 */
export async function runTdmReminders(now = new Date()) {
  const clock = istClock(now);
  const slot = clock >= '23:00' ? 'late' : clock >= '21:00' ? 'evening' : clock >= '10:00' && clock < '12:00' ? 'pay' : null;
  if (!slot) return;
  const today = todayIST(now);
  const teams = await Team.find({ 'tdm.on': true }).select('_id').lean();
  for (const t of teams) {
    const key = `tdm-remind:${t._id}:${today}:${slot}`;
    const taken = await AppFlag.updateOne({ key }, { $setOnInsert: { key, value: now.toISOString() } }, { upsert: true }).catch(() => null);
    if (!taken?.upsertedCount) continue;
    const deal = await teamDeal(t._id);
    if (!deal.startDate || deal.startDate > today) continue;
    const paused = new Set((await TdmPlayer.find({ teamId: t._id, pausedFrom: { $nin: ['', null] } }).distinct('userId')).map(String));
    const players = (await User.find({ teamId: t._id, status: { $ne: 'pending' } }).select('ign email status createdAt').lean())
      .filter((p) => playsDeal(p) && !paused.has(String(p._id)));
    if (slot === 'pay') {
      // Screenshots take space in the database: keep the last SHOT_DAYS days of them (the counts stay).
      await TdmDay.updateMany({ teamId: t._id, date: { $lt: addDays(today, -SHOT_DAYS) }, $or: [{ image: { $ne: '' } }, { 'images.0': { $exists: true } }] }, { $set: { image: '', images: [] } });
      const receiverName = deal.receiverId ? shortIgn((await User.findById(deal.receiverId).select('ign').lean())?.ign ?? 'the receiver') : 'the receiver';
      for (const p of players) {
        if (!finesApply(deal, p)) continue;
        await syncFines(t._id, p, deal, today);
        const owed = await TdmFine.find({ teamId: t._id, userId: p._id, status: 'owed', date: { $lt: today } }).select('date amount').lean();
        const total = owed.reduce((sum, f) => sum + f.amount, 0);
        if (!total) continue;
        const late = owed.filter((f) => isOverdue(f.date, today));
        const self = isReceiver(deal, p);
        const fresh = owed.some((f) => f.date === addDays(today, -1));
        if (late.length) {
          // Not paid within the grace days: warn every morning until it's paid.
          void notifyPeople([String(p._id)], {
            title: `⚠️ Pay your TDM due: ₹${total}`,
            body: `₹${late.reduce((sum, f) => sum + f.amount, 0)} is overdue (not paid within ${GRACE_DAYS} days). ${self ? 'Add it to the fine money' : `Pay ${receiverName}`} today.`,
            url: '/', tag: `tdm-pay-${today}`, kind: 'tdm', button: 'Pay now',
          });
        } else if (fresh) {
          void notifyPeople([String(p._id)], {
            title: `You owe ₹${total} for missed TDM`,
            body: `${self ? 'Add it to the fine money' : `Pay ${receiverName}`} within ${GRACE_DAYS} days, by ${dayMonth(owed.map((f) => payBy(f.date)).sort()[0])}.`,
            url: '/', tag: `tdm-pay-${today}`, kind: 'tdm', button: 'Pay now',
          });
        }
      }
      continue;
    }
    const done = new Set((await TdmDay.find({ teamId: t._id, date: today, done: true }).distinct('userId')).map(String));
    const left = players.filter((p) => !done.has(String(p._id)));
    if (!left.length) continue;
    void notifyPeople(left.map((p) => String(p._id)), {
      title: slot === 'late' ? 'Last call: TDM before midnight' : 'TDM today?',
      body: `Play ${deal.minMatches} TDM matches and send the Career Results screenshot${slot === 'late' ? ', or the fine starts at midnight' : ''}.`,
      url: '/', tag: `tdm-remind-${today}`, kind: 'tdm', button: 'Send screenshot',
    });
    console.log(`[tdm] ${slot} reminder → ${left.map((p) => shortIgn(p.ign)).join(', ')}`);
  }
}

export function startTdmLoop(everyMs = 60_000) {
  const tick = () => { runTdmReminders().catch((e) => console.warn('[tdm] reminder failed:', (e as Error).message)); };
  const timer = setInterval(tick, everyMs);
  timer.unref?.();
  tick();
  return () => clearInterval(timer);
}

