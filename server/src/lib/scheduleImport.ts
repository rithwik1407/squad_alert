import { randomUUID } from 'node:crypto';
import { MAP_TBD, Match, Team, type MatchDoc } from '../models/index.js';
import { upsertMatchJob, removeMatchJob, type QueueLike } from '../scheduler/queue.js';
import { deleteMatchData } from './deleteMatches.js';
import { touchTeam } from './liveSync.js';
import { formatTimeIST } from './time.js';
import type { ParsedSchedule } from './schedule.js';
import type { Types } from 'mongoose';

/** One match to create, as the bulk-add form sends it. */
export interface NewMatch {
  title: string;
  type: 'scrim' | 'tournament' | string;
  map: string;
  startAt: Date;
  notifyOffsetMin: number;
  tournamentName: string;
  roomId?: string;
  roomPassword?: string;
  slot?: string;
  drop?: string;
}

/**
 * Create several matches for a team as one batch and set each one's alert. Used by the app's bulk add and by the
 * schedule photos sent to the Telegram / WhatsApp bot, so both behave exactly the same.
 */
export async function createMatchBatch(queue: QueueLike, teamId: Types.ObjectId | string, items: NewMatch[]) {
  const team = await Team.findById(teamId);
  const batchId = randomUUID();
  const docs = await Match.insertMany(items.map((m) => ({
    ...m,
    drop: m.drop || (m.map !== MAP_TBD ? team?.drops.get(m.map) : '') || '',
    teamId,
    batchId,
  })));
  const created = await Match.find({ _id: { $in: docs.map((d) => d._id) } }).sort({ startAt: 1 });
  // A queue hiccup must never stop the matches from being saved: the catch-up sweep still sends their alerts.
  await Promise.all(created.map((m) => upsertMatchJob(queue, { id: String(m._id), ...m.toObject() })
    .catch((e) => console.error(`[schedule] could not queue the alert for ${m._id}:`, (e as Error).message))));
  return { created, batchId };
}

/** Match titles as the bulk form makes them from an image: "EG Daily Scrims M1". */
export const scheduleTitle = (s: ParsedSchedule, n: number) => `${s.name.slice(0, 52)} M${n}`;

/**
 * The matches a schedule image stands for, at their IDP times on the schedule's date (IST).
 * Times before 6 AM count as after midnight of that evening, like the bulk form.
 */
export function planFromSchedule(s: ParsedSchedule, notifyOffsetMin = 2): NewMatch[] {
  return s.matches.map((m) => {
    const base = Date.parse(`${s.date}T00:00:00+05:30`) + (Number(m.time.slice(0, 2)) < 6 ? 864e5 : 0);
    const day = new Date(base + 330 * 60_000).toISOString().slice(0, 10);
    return {
      title: scheduleTitle(s, m.number),
      type: s.type,
      map: m.map,
      startAt: new Date(`${day}T${m.time}:00+05:30`),
      notifyOffsetMin,
      tournamentName: s.name.slice(0, 60),
    };
  }).sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

export interface ImportResult {
  schedule: ParsedSchedule;
  created: MatchDoc[];
  batchId: string | null;
  /** Already in the app (same time and name), e.g. the photo was sent twice. */
  duplicates: NewMatch[];
  /** Their time has already passed. */
  past: NewMatch[];
}

/**
 * Add a read schedule to the team: skip matches whose time has passed or that are already in the app,
 * create the rest with their alerts, and refresh everyone's app.
 */
export async function importSchedule(queue: QueueLike, teamId: Types.ObjectId | string, schedule: ParsedSchedule, now = new Date()): Promise<ImportResult> {
  // Same alert lead time as the captain's latest match, else 2 minutes.
  const last = await Match.findOne({ teamId }).sort({ createdAt: -1 }).select('notifyOffsetMin').lean();
  const plan = planFromSchedule(schedule, last?.notifyOffsetMin ?? 2);
  const past = plan.filter((p) => p.startAt.getTime() <= now.getTime());
  const future = plan.filter((p) => p.startAt.getTime() > now.getTime());
  const existing = future.length
    ? await Match.find({ teamId, status: { $ne: 'cancelled' }, startAt: { $in: future.map((p) => p.startAt) } }).select('startAt').lean()
    : [];
  const taken = new Set(existing.map((m) => m.startAt.getTime()));
  const duplicates = future.filter((p) => taken.has(p.startAt.getTime()));
  const fresh = future.filter((p) => !taken.has(p.startAt.getTime()));
  if (!fresh.length) return { schedule, created: [], batchId: null, duplicates, past };
  const { created, batchId } = await createMatchBatch(queue, teamId, fresh);
  await touchTeam(teamId);
  return { schedule, created, batchId, duplicates, past };
}

/** Remove matches added from one photo, except any whose alert already went out. Returns how many were removed. */
export async function undoBatch(queue: QueueLike, teamId: Types.ObjectId | string, batchId: string): Promise<number> {
  const matches = await Match.find({ teamId, batchId, notifiedAt: null }).select('_id').lean();
  if (!matches.length) return 0;
  await Promise.all(matches.map((m) => removeMatchJob(queue, String(m._id)).catch(() => undefined)));
  await deleteMatchData(matches.map((m) => m._id as Types.ObjectId));
  await touchTeam(teamId);
  return matches.length;
}

const dayLabel = (d: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }).format(d);

/** The bot's reply after a schedule photo, as plain text (fits Telegram and WhatsApp). */
export function importSummary(r: ImportResult, appUrl?: string): string {
  const s = r.schedule;
  const lines: string[] = [];
  if (r.created.length) {
    lines.push(`✅ Added ${r.created.length} match${r.created.length === 1 ? '' : 'es'} from ${s.name} (${s.type})`);
    lines.push(`📅 ${dayLabel(r.created[0].startAt)}`);
    for (const m of r.created) lines.push(`• ${formatTimeIST(m.startAt)} · ${m.title}${m.map && m.map !== MAP_TBD ? ` · ${m.map}` : ''}`);
    lines.push('');
    lines.push(`🔔 Alerts go ${r.created[0].notifyOffsetMin} min before each IDP time to the squad you pick. Pick the squad and add the room ID in the app.`);
  } else {
    lines.push(`ℹ️ Nothing new to add from ${s.name}.`);
  }
  if (r.duplicates.length) lines.push(`Already in the app: ${r.duplicates.map((p) => formatTimeIST(p.startAt)).join(', ')}.`);
  if (r.past.length) lines.push(`Skipped, time already passed: ${r.past.map((p) => formatTimeIST(p.startAt)).join(', ')}.`);
  if (s.dateNote) lines.push(`The image said "${s.dateNote}", so I used ${s.date}. Change it in the app if that's wrong.`);
  if (appUrl && r.created.length) lines.push(`\n${appUrl}`);
  return lines.join('\n');
}
