import { Router, type Request } from 'express';
import { z } from 'zod';
import { ah, parse } from '../middleware/handlers.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { isAdmin, Team, TdmDay, TdmFine, TdmPayment, TdmPlayer, User } from '../models/index.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { todayIST } from '../lib/schedule.js';
import { notifyPeople } from '../lib/notifyPeople.js';
import { touchTeam } from '../lib/liveSync.js';
import { scorecardReaderReady } from '../lib/scorecard.js';
import { getScorecardJob, startScorecardJob } from '../lib/scorecardJobs.js';
import {
  DEFAULT_TDM_UPI, fineAmount, finesApply, isOverdue, isReceiver, myStatus, pausedOn, playerControl, playsDeal, readCareerResults, syncFines, tdmMatchesByDay, teamDeal,
} from '../lib/tdm.js';

/** The daily TDM deal: proof screenshots, fines, UPI payments and the receiver's approvals. */
export const tdmRouter = Router();
tdmRouter.use(requireAuth);

function teamIdOf(req: Request) {
  const id = req.user!.teamId;
  if (!id) throw notFound('You are not on a team yet');
  return id;
}

const shortIgn = (ign: string) => ign.replace(/^RARE\s*[|丨]\s*/i, '');
const niceDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
/** Screenshots kept per player per day. */
const MAX_SHOTS = 3;
const image = z.string().max(6_000_000).regex(/^data:image\/(jpeg|png|webp);base64,/, 'Upload a JPG, PNG or WebP screenshot');

tdmRouter.get('/me', ah(async (req, res) => {
  res.json(await myStatus(teamIdOf(req), req.user!));
}));

/**
 * Today's Career Results screenshot. Matches from several screenshots add up; each match counts once.
 * Reading can take longer than the proxy keeps a request open, so this starts a job; poll GET /proof-job/:id.
 */
tdmRouter.post('/proof', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const { image: img, small } = parse(z.object({ image, small: image.optional() }), req.body);
  const deal = await teamDeal(teamId);
  if (!deal.on) throw badRequest('The TDM deal is not on');
  if (!playsDeal(req.user!)) throw forbidden('The admin is not part of the TDM deal');
  if (!scorecardReaderReady()) throw badRequest('Screenshot reading is not set up on the server yet.');
  const user = req.user!;
  const jobId = startScorecardJob(`tdm:${user._id}`, async () => {
    const today = todayIST();
    const rows = await readCareerResults(img);
    const byDay = tdmMatchesByDay(rows, today);
    const keys = byDay.get(today) ?? [];
    // Earlier days of the deal count too: a screenshot showing 2+ TDM on a missed day clears that day's unpaid fine.
    const pastDone: string[] = [];
    for (const [d, k] of byDay) {
      if (d === today || !deal.startDate || d < deal.startDate) continue;
      const old = await TdmDay.findOne({ teamId, userId: user._id, date: d }).lean();
      const merged = [...new Set([...(old?.matchKeys ?? []), ...k])];
      const ok = merged.length >= deal.minMatches;
      await TdmDay.updateOne(
        { teamId, userId: user._id, date: d },
        { $set: { matchKeys: merged, matches: merged.length, done: ok, ...(small ? { image: small } : {}) }, ...(small ? { $push: { images: { $each: [small], $slice: -MAX_SHOTS } } } : {}) },
        { upsert: true },
      );
      if (ok && !old?.done) {
        const gone = await TdmFine.deleteOne({ teamId, userId: user._id, date: d, status: 'owed' });
        pastDone.push(d);
        console.log(`[tdm] ${shortIgn(user.ign)} proved ${d} late (${merged.length} matches${gone.deletedCount ? ', fine removed' : ''})`);
      }
    }
    const otherDays = [...byDay.keys()].filter((d) => d !== today).sort().reverse();
    const prev = await TdmDay.findOne({ teamId, userId: user._id, date: today }).lean();
    const all = [...new Set([...(prev?.matchKeys ?? []), ...keys])];
    const done = all.length >= deal.minMatches;
    if (keys.length || !prev) {
      await TdmDay.updateOne(
        { teamId, userId: user._id, date: today },
        {
          $set: { matchKeys: all, matches: all.length, done, ...(keys.length && small ? { image: small } : {}) },
          ...(keys.length && small ? { $push: { images: { $each: [small], $slice: -MAX_SHOTS } } } : {}),
        },
        { upsert: true },
      );
    }
    // Played after all: today's unpaid "not playing today" due goes away.
    const cleared = done ? (await TdmFine.findOneAndDelete({ teamId, userId: user._id, date: today, status: 'owed' }))?.amount ?? 0 : 0;
    await touchTeam(teamId);
    let message: string;
    if (done) message = `${all.length} TDM matches today. You're done for today!${cleared ? ` Today's ₹${cleared} due is removed.` : ''}`;
    else if (all.length > 0) message = `Only ${all.length} TDM match${all.length > 1 ? 'es' : ''} today. Play ${deal.minMatches - all.length} more and send a new screenshot.`;
    else if (pastDone.length) message = `${pastDone.map(niceDay).join(', ')} counted ✓. Now play today's TDM and send today's screenshot.`;
    else if (otherDays.length) message = `No TDM from today in this screenshot (it shows ${otherDays.slice(0, 2).map(niceDay).join(', ')}). Play today and send a new one.`;
    else message = 'No TDM matches found in this screenshot. Play TDM and send the Career Results screen.';
    if (done && !prev?.done) console.log(`[tdm] ${shortIgn(user.ign)} done for ${today} (${all.length} matches)`);
    return { matches: all.length, added: all.length - (prev?.matchKeys.length ?? 0), done, needed: deal.minMatches, otherDays, pastDone, message };
  });
  res.status(202).json({ jobId });
}));

tdmRouter.get('/proof-job/:jobId', ah(async (req, res) => {
  const job = getScorecardJob(String(req.params.jobId), `tdm:${req.user!._id}`);
  if (!job) throw notFound('That upload expired. Send the screenshot again.');
  if (job.status === 'done') res.json({ status: 'done', result: job.rows });
  else if (job.status === 'failed') res.json({ status: 'failed', error: job.error });
  else res.json({ status: 'reading', seconds: Math.round((Date.now() - job.startedAt) / 1000) });
}));

/** "Not playing today": today's fine is added now so it can be paid straight away. */
tdmRouter.post('/skip', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const deal = await teamDeal(teamId);
  if (!deal.on || !finesApply(deal, req.user!)) throw badRequest('You have no fine to pay');
  const today = todayIST();
  if (await TdmDay.exists({ teamId, userId: req.user!._id, date: today, done: true })) throw conflict("You've already played today");
  const { streak, base } = await syncFines(teamId, req.user!, deal, today);
  await TdmFine.updateOne(
    { teamId, userId: req.user!._id, date: today },
    { $setOnInsert: { streak: streak + 1, amount: fineAmount(base, streak + 1), status: 'owed' } },
    { upsert: true },
  );
  res.json(await myStatus(teamId, req.user!));
}));

/** "I paid": the UPI screenshot for everything owed. The receiver (and the admin) are asked to confirm. */
tdmRouter.post('/pay', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const { image: img } = parse(z.object({ image: image.optional() }), req.body);
  const deal = await teamDeal(teamId);
  const self = isReceiver(deal, req.user!);
  if (!img && !self) throw badRequest('Upload the payment screenshot');
  await syncFines(teamId, req.user!, deal);
  const fines = await TdmFine.find({ teamId, userId: req.user!._id, status: 'owed' }).sort({ date: 1 }).lean();
  if (!fines.length) throw badRequest('You have nothing to pay');
  const amount = fines.reduce((s, f) => s + f.amount, 0);
  const pay = await TdmPayment.create({ teamId, userId: req.user!._id, fineIds: fines.map((f) => f._id), dates: fines.map((f) => f.date), amount, image: img ?? '' });
  await TdmFine.updateMany({ _id: { $in: fines.map((f) => f._id) } }, { $set: { status: 'pending', paymentId: pay._id } });
  const admins = (await User.find({ teamId }).select('email').lean()).filter(isAdmin).map((u) => String(u._id));
  // The receiver's own fine goes to the admin only.
  const to = [...new Set([...(self ? [] : [String(deal.receiverId ?? '')]), ...admins].filter((id) => id && id !== String(req.user!._id)))];
  void notifyPeople(to, {
    title: self ? `${shortIgn(req.user!.ign)} added ₹${amount}?` : `${shortIgn(req.user!.ign)} paid ₹${amount}?`,
    body: self
      ? `His own TDM fine for ${fines.map((f) => niceDay(f.date)).join(', ')}, added to the fine money he collects. Confirm it in SquadSync.`
      : `TDM fine for ${fines.map((f) => niceDay(f.date)).join(', ')}. Check the payment came and confirm it in SquadSync.`,
    url: '/', tag: `tdm-paid-${pay._id}`, kind: 'tdm', button: 'Check payment',
  });
  console.log(`[tdm] ${shortIgn(req.user!.ign)} sent a ₹${amount} payment to check`);
  res.json(await myStatus(teamId, req.user!));
}));

/** Today's board for everyone: who has played, how many matches, who owes what. */
tdmRouter.get('/board', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const deal = await teamDeal(teamId);
  const today = todayIST();
  const players = (await User.find({ teamId, status: { $ne: 'pending' } }).select('ign avatar email status createdAt').sort({ createdAt: 1 }).lean()).filter(playsDeal);
  if (deal.on) await Promise.all(players.map((p) => syncFines(teamId, p, deal, today)));
  const controls = new Map((await TdmPlayer.find({ teamId }).lean()).map((c) => [String(c.userId), c]));
  const [days, owed, pending] = await Promise.all([
    TdmDay.find({ teamId, date: today }).select('userId matches done image').lean(),
    TdmFine.find({ teamId, status: 'owed' }).select('userId date amount').lean(),
    TdmPayment.find({ teamId, status: 'pending' }).select('userId').lean(),
  ]);
  const dayOf = new Map(days.map((d) => [String(d.userId), d]));
  const owedOf = new Map<string, number>();
  const lateOf = new Set<string>();
  for (const f of owed) {
    const id = String(f.userId);
    owedOf.set(id, (owedOf.get(id) ?? 0) + f.amount);
    if (isOverdue(f.date, today)) lateOf.add(id);
  }
  const pendingOf = new Set(pending.map((p) => String(p.userId)));
  res.json({
    on: deal.on && Boolean(deal.startDate) && deal.startDate <= today, startDate: deal.startDate, today, minMatches: deal.minMatches,
    receiverId: String(deal.receiverId ?? ''),
    players: players.map((p) => {
      const d = dayOf.get(String(p._id));
      return {
        userId: String(p._id), ign: p.ign, avatar: p.avatar ?? '', matches: d?.matches ?? 0, done: Boolean(d?.done), hasImage: Boolean(d?.image),
        owed: owedOf.get(String(p._id)) ?? 0, paying: pendingOf.has(String(p._id)), receiver: String(p._id) === String(deal.receiverId ?? ''),
        paused: Boolean(controls.get(String(p._id))?.pausedFrom), overdue: lateOf.has(String(p._id)),
      };
    }),
  });
}));

/** The screenshot a player sent today (opened from the board). */
tdmRouter.get('/proof/:userId', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : todayIST();
  const d = await TdmDay.findOne({ teamId, userId: req.params.userId, date }).select('image images').lean();
  const shots = d?.images?.length ? d.images : d?.image ? [d.image] : [];
  if (!shots.length) throw notFound('No screenshot for that day');
  res.json({ images: shots, image: shots[shots.length - 1] });
}));

/** Month view for the TDM calendar: how many players proved each day. */
tdmRouter.get('/month', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const today = todayIST();
  const month = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : today.slice(0, 7);
  const deal = await teamDeal(teamId);
  const players = (await User.find({ teamId, status: { $ne: 'pending' } }).select('email status').lean()).filter(playsDeal);
  const ids = new Set(players.map((p) => String(p._id)));
  const [days, fines] = await Promise.all([
    TdmDay.find({ teamId, date: { $gte: `${month}-01`, $lte: `${month}-31` } }).select('userId date done matches image images').lean(),
    TdmFine.find({ teamId, date: { $gte: `${month}-01`, $lte: `${month}-31` }, status: { $ne: 'waived' } }).select('date').lean(),
  ]);
  const per = new Map<string, { done: number; shots: number; missed: number }>();
  const row = (d: string) => per.get(d) ?? per.set(d, { done: 0, shots: 0, missed: 0 }).get(d)!;
  for (const d of days) {
    if (!ids.has(String(d.userId))) continue;
    if (d.done) row(d.date).done += 1;
    if (d.images?.length || d.image) row(d.date).shots += 1;
  }
  for (const f of fines) row(f.date).missed += 1;
  res.json({
    month, today, startDate: deal.on ? deal.startDate : '', players: players.length, minMatches: deal.minMatches,
    days: [...per].map(([date, v]) => ({ date, ...v })).sort((a, b) => a.date.localeCompare(b.date)),
  });
}));

/** One day for everyone: status, matches, the fine and the first screenshot (the rest load on tap). */
tdmRouter.get('/day', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const today = todayIST();
  const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date) ? req.query.date : today;
  if (date > today) throw badRequest('That day has not come yet');
  const deal = await teamDeal(teamId);
  const players = (await User.find({ teamId, status: { $ne: 'pending' } }).select('ign avatar email status createdAt').sort({ createdAt: 1 }).lean()).filter(playsDeal);
  const [days, fines, controls] = await Promise.all([
    TdmDay.find({ teamId, date }).select('userId matches done image images').lean(),
    TdmFine.find({ teamId, date }).select('userId amount status').lean(),
    TdmPlayer.find({ teamId }).lean(),
  ]);
  const dayOf = new Map(days.map((d) => [String(d.userId), d]));
  const fineOf = new Map(fines.map((f) => [String(f.userId), f]));
  const ctlOf = new Map(controls.map((c) => [String(c.userId), c]));
  res.json({
    date, today, startDate: deal.on ? deal.startDate : '', minMatches: deal.minMatches, receiverId: String(deal.receiverId ?? ''),
    players: players.map((p) => {
      const d = dayOf.get(String(p._id));
      const f = fineOf.get(String(p._id));
      const c = ctlOf.get(String(p._id));
      const shots = d?.images?.length ? d.images : d?.image ? [d.image] : [];
      const paused = c ? pausedOn({ pausedFrom: c.pausedFrom ?? '', pauses: (c.pauses ?? []).map((x) => ({ from: x.from ?? '', to: x.to ?? '' })), countFrom: '', base: 0 }, date) : false;
      return {
        userId: String(p._id), ign: p.ign, avatar: p.avatar ?? '', matches: d?.matches ?? 0, done: Boolean(d?.done),
        shots: shots.length, cover: shots[shots.length - 1] ?? '', paused,
        fine: f && f.status !== 'waived' ? { amount: f.amount, status: f.status } : null,
      };
    }),
  });
}));

/** The receiver and the admin check payments. */
async function canReview(req: Request) {
  const deal = await teamDeal(teamIdOf(req));
  if (!isAdmin(req.user!) && String(req.user!._id) !== String(deal.receiverId ?? '')) throw forbidden('Only the receiver or the admin can check payments');
  return deal;
}

tdmRouter.get('/payments', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  await canReview(req);
  const [pending, recent] = await Promise.all([
    TdmPayment.find({ teamId, status: 'pending', ...(isAdmin(req.user!) ? {} : { userId: { $ne: req.user!._id } }) }).sort({ createdAt: 1 }).populate('userId', 'ign avatar').lean(),
    TdmPayment.find({ teamId, status: { $ne: 'pending' } }).sort({ reviewedAt: -1 }).limit(8).select('-image').populate('userId', 'ign avatar').lean(),
  ]);
  const shape = (p: (typeof pending)[number], withImage: boolean) => {
    const u = p.userId as unknown as { _id: unknown; ign: string; avatar?: string } | null;
    return {
      id: String(p._id), userId: String(u?._id ?? ''), ign: u?.ign ?? 'Player', avatar: u?.avatar ?? '', amount: p.amount, dates: p.dates,
      status: p.status, at: p.createdAt, reviewedAt: p.reviewedAt, ...(withImage ? { image: p.image } : {}),
    };
  };
  res.json({ pending: pending.map((p) => shape(p, true)), recent: recent.map((p) => shape(p as (typeof pending)[number], false)) });
}));

tdmRouter.post('/payments/:id', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  await canReview(req);
  const { ok } = parse(z.object({ ok: z.boolean() }), req.body);
  const pay = await TdmPayment.findOne({ _id: req.params.id, teamId, status: 'pending' });
  if (!pay) throw notFound('That payment was already checked');
  if (String(pay.userId) === String(req.user!._id) && !isAdmin(req.user!)) throw forbidden('The admin confirms your own fine');
  pay.status = ok ? 'ok' : 'rejected';
  pay.reviewedBy = req.user!._id;
  pay.reviewedAt = new Date();
  await pay.save();
  await TdmFine.updateMany({ _id: { $in: pay.fineIds } }, ok ? { $set: { status: 'paid' } } : { $set: { status: 'owed', paymentId: null } });
  void notifyPeople([String(pay.userId)], ok
    ? { title: `₹${pay.amount} received ✅`, body: `${shortIgn(req.user!.ign)} confirmed your TDM fine payment. Thanks!`, url: '/', tag: `tdm-paid-${pay._id}`, kind: 'tdm' }
    : { title: `₹${pay.amount} payment not received`, body: `${shortIgn(req.user!.ign)} couldn't find your payment. Pay again and send the new screenshot.`, url: '/', tag: `tdm-paid-${pay._id}`, kind: 'tdm', button: 'Pay now' });
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ admin settings */

tdmRouter.get('/settings', requireAdmin, ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const deal = await teamDeal(teamId);
  const players = (await User.find({ teamId, status: { $ne: 'pending' } }).select('ign avatar email').sort({ createdAt: 1 }).lean()).filter((u) => !isAdmin(u));
  // Not set yet: suggest Vasanth, the teammate the team pays.
  const guess = players.find((p) => /vasanth/i.test(p.ign));
  const today = todayIST();
  const states = await Promise.all(players.map(async (p) => {
    const full = await User.findById(p._id).select('email status createdAt').lean();
    const { streak } = full ? await syncFines(teamId, full, deal, today) : { streak: 0 };
    const [ctl, owed, pending] = await Promise.all([
      playerControl(teamId, p._id),
      TdmFine.find({ teamId, userId: p._id, status: 'owed' }).select('amount').lean(),
      TdmPayment.exists({ teamId, userId: p._id, status: 'pending' }),
    ]);
    return {
      userId: String(p._id), ign: p.ign, avatar: p.avatar ?? '', paused: pausedOn(ctl, today), pausedFrom: ctl?.pausedFrom ?? '', base: ctl?.base ?? 0,
      owed: owed.reduce((sum, f) => sum + f.amount, 0), streak, paying: Boolean(pending), receiver: String(p._id) === String(deal.receiverId ?? ''),
    };
  }));
  res.json({
    on: deal.on, startDate: deal.startDate || today, receiverId: String(deal.receiverId ?? guess?._id ?? ''),
    upi: deal.upi || DEFAULT_TDM_UPI, base: deal.base, minMatches: deal.minMatches, players: states,
  });
}));

const upiId = z.string().trim().regex(/^[\w.-]{2,256}@[a-zA-Z][\w.-]{1,64}$/, 'Enter a UPI ID like name@bank');
tdmRouter.put('/settings', requireAdmin, ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const body = parse(z.object({
    on: z.boolean(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    receiverId: z.string().regex(/^[a-f\d]{24}$/i, 'Pick who gets the money'),
    upi: upiId,
    base: z.number().int().min(1).max(1000),
    minMatches: z.number().int().min(1).max(10),
  }), req.body);
  if (!await User.exists({ _id: body.receiverId, teamId })) throw badRequest('Pick a player from the team');
  await Team.updateOne({ _id: teamId }, { $set: { tdm: body } });
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ admin: per-player pause and reset */

async function teamPlayer(req: Request) {
  const teamId = teamIdOf(req);
  const u = await User.findOne({ _id: req.params.userId, teamId }).select('ign email').lean();
  if (!u) throw notFound('That player is not on the team');
  if (isAdmin(u)) throw badRequest('The admin is not part of the TDM deal');
  return { teamId, u };
}

/** Pause: the player isn't asked, fined or locked from today. Resume: from today it counts again, and what they owed stays. */
tdmRouter.post('/players/:userId/pause', requireAdmin, ah(async (req, res) => {
  const { teamId, u } = await teamPlayer(req);
  const { paused } = parse(z.object({ paused: z.boolean() }), req.body);
  const today = todayIST();
  const c = await TdmPlayer.findOneAndUpdate({ teamId, userId: u._id }, { $setOnInsert: { teamId, userId: u._id } }, { upsert: true, new: true });
  if (paused && !c.pausedFrom) {
    c.pausedFrom = today;
  } else if (!paused && c.pausedFrom) {
    if (c.pausedFrom < today) c.pauses.push({ from: c.pausedFrom, to: today });
    c.pausedFrom = '';
  } else {
    res.json({ ok: true, paused });
    return;
  }
  await c.save();
  await touchTeam(teamId);
  const owed = (await TdmFine.find({ teamId, userId: u._id, status: 'owed' }).select('amount').lean()).reduce((sum, f) => sum + f.amount, 0);
  void notifyPeople([String(u._id)], paused
    ? { title: 'TDM deal paused for you', body: 'The admin paused your daily TDM. No screenshots or fines until it is turned back on.', url: '/', tag: 'tdm-pause', kind: 'tdm' }
    : { title: 'TDM deal is back on', body: `Play ${(await teamDeal(teamId)).minMatches} TDM matches a day again.${owed ? ` You still owe ₹${owed}.` : ''}`, url: '/', tag: 'tdm-pause', kind: 'tdm', button: 'Open SquadSync' });
  console.log(`[tdm] admin ${paused ? 'paused' : 'resumed'} ${shortIgn(u.ign)}`);
  res.json({ ok: true, paused });
}));

/** Reset: what the player owes is waived and the count starts again from today (next fine is the first one). */
tdmRouter.post('/players/:userId/reset', requireAdmin, ah(async (req, res) => {
  const { teamId, u } = await teamPlayer(req);
  const today = todayIST();
  const owed = await TdmFine.find({ teamId, userId: u._id, status: 'owed' }).select('amount').lean();
  await TdmFine.updateMany({ teamId, userId: u._id, status: 'owed' }, { $set: { status: 'waived' } });
  await TdmPlayer.updateOne({ teamId, userId: u._id }, { $set: { countFrom: today }, $setOnInsert: { teamId, userId: u._id } }, { upsert: true });
  await touchTeam(teamId);
  const total = owed.reduce((sum, f) => sum + f.amount, 0);
  void notifyPeople([String(u._id)], {
    title: 'TDM fine reset', body: `The admin reset your TDM fine${total ? ` (₹${total} cleared)` : ''}. The count starts again from today.`,
    url: '/', tag: 'tdm-reset', kind: 'tdm',
  });
  console.log(`[tdm] admin reset ${shortIgn(u.ign)} (₹${total} waived)`);
  res.json({ ok: true, waived: total });
}));

/**
 * Set the amount for one player: missing today costs that amount, then it doubles the same way (×2 for each
 * further day in a row). What they already owe stays. amount null = back to the team's first fine.
 */
tdmRouter.post('/players/:userId/amount', requireAdmin, ah(async (req, res) => {
  const { teamId, u } = await teamPlayer(req);
  const { amount } = parse(z.object({ amount: z.number().int().min(1).max(100000).nullable() }), req.body);
  const deal = await teamDeal(teamId);
  const today = todayIST();
  const full = await User.findById(u._id).select('email status createdAt').lean();
  // Book every missed day up to yesterday first, at the old amount.
  if (full) await syncFines(teamId, full, deal, today);
  await TdmPlayer.updateOne(
    { teamId, userId: u._id },
    { $set: amount ? { base: amount, countFrom: today } : { base: 0 }, $setOnInsert: { teamId, userId: u._id } },
    { upsert: true },
  );
  // A "not playing today" fine already booked for today takes the new amount.
  if (amount) await TdmFine.updateOne({ teamId, userId: u._id, date: today, status: 'owed' }, { $set: { amount, streak: 1 } });
  await touchTeam(teamId);
  if (amount) {
    void notifyPeople([String(u._id)], {
      title: `Your TDM fine is now ₹${amount}`, body: `The admin set your amount: missing today costs ₹${amount}, then ₹${amount * 2}, ₹${amount * 4}… for days in a row.`,
      url: '/settings', tag: 'tdm-amount', kind: 'tdm',
    });
  }
  console.log(`[tdm] admin set ${shortIgn(u.ign)}'s amount to ${amount ? `₹${amount}` : 'the team amount'}`);
  res.json({ ok: true });
}));

/** Payment history: every fine and payment. Players see their own; the admin and the receiver can see anyone's. */
tdmRouter.get('/history', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const deal = await teamDeal(teamId);
  const who = typeof req.query.userId === 'string' && req.query.userId ? req.query.userId : String(req.user!._id);
  const mine = who === String(req.user!._id);
  if (!mine && !isAdmin(req.user!) && String(req.user!._id) !== String(deal.receiverId ?? '')) throw forbidden('You can only see your own payments');
  const u = await User.findOne({ _id: who, teamId }).select('ign avatar email status createdAt').lean();
  if (!u) throw notFound('That player is not on the team');
  await syncFines(teamId, u, deal);
  const [fines, payments, ctl] = await Promise.all([
    TdmFine.find({ teamId, userId: u._id }).sort({ date: -1 }).limit(90).lean(),
    TdmPayment.find({ teamId, userId: u._id }).sort({ createdAt: -1 }).limit(40).select('-image -fineIds').lean(),
    playerControl(teamId, u._id),
  ]);
  const sum = (st: string) => fines.filter((f) => f.status === st).reduce((s2, f) => s2 + f.amount, 0);
  res.json({
    userId: String(u._id), ign: u.ign, avatar: u.avatar ?? '',
    amount: ctl?.base || deal.base, customAmount: Boolean(ctl?.base),
    totals: { paid: sum('paid'), owed: sum('owed'), checking: sum('pending'), waived: sum('waived') },
    fines: fines.map((f) => ({ date: f.date, amount: f.amount, streak: f.streak, status: f.status })),
    payments: payments.map((p) => ({ id: String(p._id), amount: p.amount, dates: p.dates, status: p.status, at: p.createdAt, reviewedAt: p.reviewedAt })),
  });
}));
