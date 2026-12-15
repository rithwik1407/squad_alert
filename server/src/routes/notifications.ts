import { Router } from 'express';
import { ah } from '../middleware/handlers.js';
import { requireAuth } from '../middleware/auth.js';
import { Match, NotificationLog } from '../models/index.js';
import { serializeLog } from './matches.js';
import { config } from '../config.js';
import { dayKey, dayRange } from '../lib/dailySummary.js';
import { twilioReady } from '../notifications/twilioWhatsApp.js';

/** WhatsApp is only shown when it is switched on (Meta with WHATSAPP_ENABLED=true, or Twilio). */
const whatsappOn = () => Boolean((config.whatsapp.enabled && config.whatsapp.token && config.whatsapp.phoneNumberId) || twilioReady());

/** With WhatsApp off, drop it from a delivery row: "WhatsApp + Push" shows as "Push", a WhatsApp-only row is hidden. */
export function withoutWhatsApp<T extends { channel: string; alsoVia: string[] }>(rows: T[]): T[] {
  return rows.flatMap((r) => {
    const via = [r.channel, ...r.alsoVia].filter((c) => c !== 'whatsapp');
    if (r.channel !== 'whatsapp' && via.length === r.alsoVia.length + 1) return [r];
    if (!via.length) return [];
    return [{ ...r, channel: via[0], alsoVia: via.slice(1) }];
  });
}

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

/**
 * Captain: every attempt for the team. Player: their own delivered notifications (the inbox).
 * Only today's (team time zone) are listed; older ones aren't shown.
 */
notificationsRouter.get('/', ah(async (req, res) => {
  const user = req.user!;
  const limit = Math.min(Number(req.query.limit ?? 100), 300);
  let filter: Record<string, unknown>;
  if (user.role === 'captain') {
    const ids = await Match.find({ teamId: user.teamId }).distinct('_id');
    filter = { matchId: { $in: ids } };
  } else {
    filter = { userId: user._id, status: 'sent' };
  }
  filter.sentAt = { $gte: dayRange(dayKey(new Date(), config.displayTimeZone), config.displayTimeZone).start };
  const logs = await NotificationLog.find(filter)
    .sort({ sentAt: -1 })
    .limit(limit)
    .populate('userId', 'name ign')
    .populate('matchId', 'title map startAt')
    .lean();
  const rows = logs.map(serializeLog);
  res.json({ logs: whatsappOn() ? rows : withoutWhatsApp(rows) });
}));
