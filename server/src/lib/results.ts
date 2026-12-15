import type { Types } from 'mongoose';
import { Match, MatchScreenshot, Squad, Team, User } from '../models/index.js';
import { removeMatchJob, scheduleResults, type QueueLike } from '../scheduler/queue.js';
import { readScorecardWithPlacement, type ScorecardRow } from './scorecard.js';
import { saveScorecardStats } from './matchStats.js';
import { matchPlayer } from './mvp.js';
import { touchTeam } from './liveSync.js';
import type { GuestStat } from './played.js';

/** Players get their own stats this long after the upload (time for the admin to correct a misread number). */
export const RESULTS_DELAY_MS = 5 * 60_000;

export interface AppliedResults {
  rows: (ScorecardRow & { userId: string | null })[];
  /** The position saved: the one the admin gave, else the one read from the screenshot. */
  placement: number | null;
  /** Read from the screenshot (may differ from the one the admin gave). */
  readPlacement: number | null;
}

/**
 * Read a BGMI results screenshot and save it to a match, exactly like uploading it in the app: the screenshot,
 * the position, each matched player's kills / damage / survival / assists (MVP worked out), outside players as
 * guests, the match marked done, everyone's app refreshed and the players' stats alerts queued.
 * Used by the app's upload (routes/matches.ts) and by results photos sent to the Telegram bot.
 */
export async function applyResultsImage(opts: {
  queue: QueueLike;
  matchId: string;
  image: string;
  uploaderId: Types.ObjectId | string;
  /** Position given by the admin (1 = Chicken Dinner); wins over the one read from the screenshot. */
  placement?: number | null;
}): Promise<AppliedResults> {
  const { queue, matchId, image } = opts;
  const match = await Match.findById(matchId).select('teamId').lean();
  if (!match) throw new Error('That match no longer exists.');
  const teamId = match.teamId;
  const { rows, placement: readPlacement } = await readScorecardWithPlacement(image);
  const placement = opts.placement ?? readPlacement ?? null;
  // Keep the screenshot so the team can open it again later, and save the position.
  await MatchScreenshot.updateOne({ matchId }, { $set: { image, uploadedBy: opts.uploaderId } }, { upsert: true });
  if (placement) await Match.updateOne({ _id: matchId }, { $set: { placement } });
  const team = await Team.findById(teamId).lean();
  const squad = await Squad.findOne({ matchId }).lean();
  const memberIds = [...new Set([...(squad?.selectedIds ?? []), ...(team?.memberIds ?? [])].map(String))];
  const users = await User.find({ _id: { $in: memberIds } }).select('name ign').lean();
  const players = users.map((u) => ({ id: String(u._id), ign: u.ign, name: u.name }));
  const taken = new Set<string>();
  const matched = rows.map((r) => {
    const p = matchPlayer(r.name, players.filter((x) => !taken.has(x.id)));
    if (p) taken.add(p.id);
    return { ...r, userId: p?.id ?? null };
  });
  // Names that aren't on our team are outside players: keep them on this match's results only
  // (never a user, a Stats row or a roster spot). The admin can still say one of them is a teammate.
  const guests: GuestStat[] = matched.filter((r) => !r.userId).slice(0, 8).map((r) => ({
    name: r.name.slice(0, 40), kills: r.finishes, damage: r.damage, survivalMin: r.survivedMin, assists: r.assists,
  }));
  await Match.updateOne({ _id: matchId }, { $set: { guests } });
  await saveScorecardStats(matchId, matched.filter((r) => r.userId).map((r) => ({
    userId: r.userId!, kills: r.finishes, damage: r.damage, survivalMin: r.survivedMin, assists: r.assists,
  })));
  // Uploading the results screenshot means the match is over.
  await Match.updateOne({ _id: matchId, status: { $nin: ['cancelled', 'done'] } }, { $set: { status: 'done' } });
  await removeMatchJob(queue, matchId).catch(() => undefined);
  await touchTeam(teamId);
  await scheduleResults(queue, matchId, RESULTS_DELAY_MS)
    .catch((e) => console.error('[results] could not queue stats alerts:', (e as Error).message));
  return { rows: matched, placement, readPlacement };
}
