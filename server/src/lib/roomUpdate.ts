import { Match, type MatchDoc } from '../models/index.js';
import { enqueueImmediate, type QueueLike } from '../scheduler/queue.js';
import { config } from '../config.js';
import { batchSlotTargets } from './matchGroups.js';

/** Copy `match`'s slot to the other unfinished matches from the same bulk add and scrim night. Returns their ids. */
export async function shareSlot(queue: QueueLike, match: MatchDoc): Promise<string[]> {
  if (!match.batchId) return [];
  const slot = match.slot ?? '';
  const siblings = await Match.find({ teamId: match.teamId, batchId: match.batchId, _id: { $ne: match._id } })
    .select('batchId startAt status slot roomId notifiedAt').lean();
  const targets = batchSlotTargets(
    { id: String(match._id), batchId: match.batchId, startAt: match.startAt, status: match.status, slot },
    siblings.map((m) => ({ id: String(m._id), batchId: m.batchId, startAt: m.startAt, status: m.status ?? 'scheduled', slot: m.slot })),
    slot,
    config.displayTimeZone,
  );
  if (!targets.length) return [];
  const ids = targets.map((t) => t.id);
  await Match.updateMany({ _id: { $in: ids } }, { $set: { slot } });
  // A squad that already got its room details hears about the new slot; the rest get it in their normal alert.
  const told = siblings.filter((m) => ids.includes(String(m._id)) && m.roomId && m.notifiedAt);
  await Promise.all(told.map((m) => enqueueImmediate(queue, { matchId: String(m._id), trigger: 'room' })
    .catch((e) => console.error('[room] could not queue slot update alert:', (e as Error).message))));
  return ids;
}

/** Set a match's room ID / password / slot like the app's edit form: the squad is told right away when they change. */
export async function setRoom(queue: QueueLike, match: MatchDoc, room: { roomId?: string; roomPassword?: string; slot?: string }) {
  const key = () => `${match.roomId ?? ''}\u0000${match.roomPassword ?? ''}\u0000${match.slot ?? ''}`;
  const before = key();
  const oldSlot = match.slot ?? '';
  for (const [k, v] of Object.entries(room)) if (v !== undefined) match.set(k, v);
  await match.save();
  if (match.roomId && key() !== before) {
    await enqueueImmediate(queue, { matchId: String(match._id), trigger: 'room' })
      .catch((e) => console.error('[room] could not queue room update alert:', (e as Error).message));
  }
  const shared = (match.slot ?? '') !== oldSlot ? await shareSlot(queue, match) : [];
  return { changed: key() !== before, slotShared: shared.length };
}
