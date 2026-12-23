import { Router, type Request } from 'express';
import { z } from 'zod';
import { ah, parse } from '../middleware/handlers.js';
import { requireAuth } from '../middleware/auth.js';
import { DAY_CHOICES, DayAvailability, isAdmin, timeRange, User } from '../models/index.js';
import { badRequest, notFound } from '../lib/errors.js';
import { todayIST } from '../lib/schedule.js';
import { notifyAvailability } from '../lib/availabilityNotify.js';

/**
 * Daily scrim availability: every player says, for each day, whether they can play full scrims, only EG
 * (9–11 PM), late scrims, maybe, or not at all. Everyone on the team sees the whole board.
 */
export const availabilityRouter = Router();
availabilityRouter.use(requireAuth);

const DAYS_AHEAD = 6;

function teamIdOf(req: Request) {
  const id = req.user!.teamId;
  if (!id) throw notFound('You are not on a team yet');
  return id;
}

/** Today (IST) plus the next few days, so players can answer ahead. */
export function allowedDays(now = new Date()) {
  const base = new Date(`${todayIST(now)}T00:00:00Z`).getTime();
  return Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => new Date(base + i * 86_400_000).toISOString().slice(0, 10));
}

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

availabilityRouter.get('/', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const days = allowedDays();
  const date = req.query.date ? parse(dateSchema, req.query.date) : days[0];
  const [players, rows] = await Promise.all([
    User.find({ teamId, status: { $ne: 'pending' } }).select('ign avatar role email').sort({ createdAt: 1 }).lean(),
    DayAvailability.find({ teamId, date }).lean(),
  ]);
  const byUser = new Map(rows.map((r) => [String(r.userId), r]));
  // Players are on the board; an admin only shows up if they answered (an admin who also plays).
  const board = players
    .filter((p) => !isAdmin(p) || byUser.has(String(p._id)))
    .map((p) => {
      const r = byUser.get(String(p._id));
      return {
        userId: String(p._id), ign: p.ign, avatar: p.avatar ?? '', choice: r?.choice ?? null, note: r?.note ?? '',
        from: r?.from ?? '', to: r?.to ?? '', time: timeRange(r?.from, r?.to), updatedAt: r?.updatedAt ?? null,
      };
    });
  const mine = byUser.get(String(req.user!._id));
  // My answers for the coming days, so the day tabs can show a tick.
  const myDays = await DayAvailability.find({ teamId, userId: req.user!._id, date: { $in: days } }).select('date choice').lean();
  res.json({
    date, days, choices: DAY_CHOICES,
    mine: mine ? { choice: mine.choice, note: mine.note, from: mine.from ?? '', to: mine.to ?? '' } : null,
    myDays: Object.fromEntries(myDays.map((d) => [d.date, d.choice])),
    board,
  });
}));

const hhmm = z.string().regex(/^(|[01]\d:[0-5]\d|2[0-3]:[0-5]\d)$/, 'Time must be HH:MM');
const putSchema = z.object({
  date: dateSchema,
  choice: z.enum(DAY_CHOICES),
  note: z.string().trim().max(80).optional(),
  from: hhmm.optional(),
  to: hhmm.optional(),
});

availabilityRouter.put('/', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const body = parse(putSchema, req.body);
  if (!allowedDays().includes(body.date)) throw badRequest('You can set availability for today and the next 6 days');
  const before = await DayAvailability.findOne({ teamId, date: body.date, userId: req.user!._id }).lean();
  const doc = await DayAvailability.findOneAndUpdate(
    { teamId, date: body.date, userId: req.user!._id },
    {
      $set: {
        choice: body.choice,
        ...(body.note !== undefined ? { note: body.note } : {}),
        // "Not available" has no time window.
        ...(body.choice === 'off' ? { from: '', to: '' } : { ...(body.from !== undefined ? { from: body.from } : {}), ...(body.to !== undefined ? { to: body.to } : {}) }),
      },
    },
    { upsert: true, new: true },
  ).lean();
  // Tell the team (once, after the player settles), only when something actually changed.
  if (!before || before.choice !== doc.choice || (before.note ?? '') !== (doc.note ?? '') || (before.from ?? '') !== (doc.from ?? '') || (before.to ?? '') !== (doc.to ?? '')) {
    notifyAvailability(String(teamId), String(req.user!._id), req.user!.ign, doc.date, doc.choice, timeRange(doc.from, doc.to) || (doc.note ?? ''));
  }
  res.json({ date: doc.date, choice: doc.choice, note: doc.note, from: doc.from ?? '', to: doc.to ?? '' });
}));

availabilityRouter.delete('/', ah(async (req, res) => {
  const teamId = teamIdOf(req);
  const date = parse(dateSchema, req.query.date);
  await DayAvailability.deleteOne({ teamId, date, userId: req.user!._id });
  res.json({ ok: true });
}));
