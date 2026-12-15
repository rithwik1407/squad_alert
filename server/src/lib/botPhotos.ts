import { randomBytes } from 'node:crypto';
import { Match, Stats } from '../models/index.js';
import type { QueueLike } from '../scheduler/queue.js';
import { config } from '../config.js';
import { applyResultsImage } from './results.js';
import { scorecardReaderReady } from './scorecard.js';
import { formatTimeIST } from './time.js';
import { networkReason } from './network.js';
import type { Button, Screen } from './scheduleWizard.js';

/**
 * A photo the captain sent to the bot. First we ask what it is:
 *   📅 Schedule → the schedule steps (lib/scheduleWizard.ts)
 *   🏆 Results  → which match → what position → read the screenshot and save it like the app's results upload
 * Photos wait here (in memory, 30 minutes) while the captain taps. Button data: `ph:<key>:<what>[:<n>]`.
 */

type Pending = {
  chatId: string;
  userId: string;
  teamId: string;
  getImage: () => Promise<string>;
  createdAt: number;
  /** Matches offered in the list, so buttons carry an index instead of a 24-character id. */
  matchIds: string[];
  matchId?: string;
  /** Waiting for the captain to type the position. */
  awaitingPosition?: boolean;
};

const TTL_MS = 30 * 60_000;
const pending = new Map<string, Pending>();

function sweep() {
  const now = Date.now();
  for (const [k, p] of pending) if (now - p.createdAt > TTL_MS) pending.delete(k);
}

const b = (label: string, key: string, what: string, n?: number): Button => ({ label, data: `ph:${key}:${what}${n !== undefined ? `:${n}` : ''}` });

type Captain = { _id: unknown; role: string; teamId?: unknown };

/** A new photo: ask whether it is a schedule or match results. */
export function askPhotoKind(user: Captain, chatId: string, getImage: () => Promise<string>): Screen {
  sweep();
  // Only one photo waits per chat: a new one replaces it.
  for (const [k, p] of pending) if (p.chatId === chatId) pending.delete(k);
  const key = randomBytes(4).toString('hex');
  pending.set(key, { chatId, userId: String(user._id), teamId: String(user.teamId), getImage, createdAt: Date.now(), matchIds: [] });
  return {
    text: '📷 What is this photo?',
    buttons: [[b('📅 Schedule', key, 's'), b('🏆 Match results', key, 'r')], [b('❌ Cancel', key, 'x')]],
  };
}

type Outcome =
  | { kind: 'screen'; screen: Screen; toast?: string }
  /** Tapped "Schedule": run the schedule steps with this photo. */
  | { kind: 'schedule'; getImage: () => Promise<string> }
  /** Position chosen: show `reading`, then call `save()` and show its screen. */
  | { kind: 'save'; reading: Screen; save: () => Promise<Screen> }
  | { kind: 'toast'; toast: string };

const expired: Outcome = { kind: 'toast', toast: 'That photo has expired. Send it again.' };

async function matchList(p: Pending, key: string): Promise<Screen> {
  // Matches that have started in the last 18 hours, newest first.
  const now = Date.now();
  const matches = await Match.find({
    teamId: p.teamId, status: { $ne: 'cancelled' },
    startAt: { $lte: new Date(now + 10 * 60_000), $gte: new Date(now - 18 * 3600_000) },
  }).sort({ startAt: -1 }).limit(8).select('title startAt placement').lean();
  p.matchIds = matches.map((m) => String(m._id));
  if (!matches.length) {
    return { text: 'No match has started in the last 18 hours. Upload results from the match page in the app instead.', buttons: [[b('❌ Close', key, 'x')]] };
  }
  const withStats = new Set((await Stats.distinct('matchId', { matchId: { $in: matches.map((m) => m._id) } })).map(String));
  return {
    text: '🏆 Which match are these results for?',
    buttons: [
      ...matches.map((m, i) => [b(`${formatTimeIST(m.startAt)} · ${m.title}${withStats.has(String(m._id)) || m.placement ? ' ✓' : ''}`.slice(0, 60), key, 'm', i)]),
      [b('❌ Cancel', key, 'x')],
    ],
  };
}

function positionScreen(title: string, key: string): Screen {
  const nums = Array.from({ length: 16 }, (_, i) => i + 1);
  return {
    text: `🏁 What position did you finish in ${title}?\nTap it, type it (e.g. 7), or let me read it from the screenshot.`,
    buttons: [
      ...[0, 4, 8, 12].map((s) => nums.slice(s, s + 4).map((n) => b(n === 1 ? '🍗 #1' : `#${n}`, key, 'p', n))),
      [b('📷 Read it from the photo', key, 'p', 0)],
      [b('⬅️ Other match', key, 'r'), b('❌ Cancel', key, 'x')],
    ],
  };
}

const appLink = (matchId: string) => {
  const url = new URL(`/matches/${matchId}`, config.clientUrl).toString();
  return url.startsWith('https://') ? url : null;
};

function saveOutcome(queue: QueueLike, key: string, p: Pending, placement: number | null): Outcome {
  pending.delete(key);
  const matchId = p.matchId!;
  return {
    kind: 'save',
    reading: { text: '📥 Reading the results. This takes up to a minute.', buttons: [] },
    save: async () => {
      const match = await Match.findById(matchId).select('title').lean();
      try {
        const image = await p.getImage();
        const res = await applyResultsImage({ queue, matchId, image, uploaderId: p.userId, placement });
        const ours = res.rows.filter((r) => r.userId);
        const lines = [
          `✅ Results saved · ${match?.title ?? 'match'}${res.placement ? ` · #${res.placement}${res.placement === 1 ? ' 🍗' : ''}` : ''}`,
          ...(res.readPlacement && placement && res.readPlacement !== placement ? [`(The screenshot looked like #${res.readPlacement}; I used #${placement} as you said.)`] : []),
          '',
          ...(ours.length
            ? ours.map((r) => `• ${r.name}: ${r.finishes} kill${r.finishes === 1 ? '' : 's'} · ${Math.round(r.damage)} dmg${r.assists ? ` · ${r.assists} ast` : ''}`)
            : ['No teammate names were found on the screenshot. Check the stats in the app.']),
          '',
          'The app is updated for everyone. Players get their stats in 5 minutes; fix any number in the app before that.',
        ];
        const url = appLink(matchId);
        return { text: lines.join('\n'), buttons: url ? [[{ label: '🖥 Open match', url }]] : [] };
      } catch (e) {
        return { text: `⚠️ Couldn't save the results: ${networkReason(e)}\nSend the photo again, or upload it on the match page in the app.`, buttons: [] };
      }
    },
  };
}

/** A tap on one of the photo buttons. */
export async function photoAction(queue: QueueLike, user: Captain | null, key: string, what: string, n?: number): Promise<Outcome> {
  const p = pending.get(key);
  if (!p) return expired;
  if (!user || String(user._id) !== p.userId) return { kind: 'toast', toast: 'Only the captain who sent the photo can do this.' };
  switch (what) {
    case 'x': pending.delete(key); return { kind: 'screen', screen: { text: '❌ Cancelled.', buttons: [] } };
    case 's': pending.delete(key); return { kind: 'schedule', getImage: p.getImage };
    case 'r':
      if (!scorecardReaderReady()) return { kind: 'toast', toast: 'Screenshot reading is not set up on the server.' };
      p.matchId = undefined; p.awaitingPosition = false;
      return { kind: 'screen', screen: await matchList(p, key) };
    case 'm': {
      const id = p.matchIds[n ?? -1];
      if (!id) return expired;
      const m = await Match.findById(id).select('title').lean();
      p.matchId = id;
      p.awaitingPosition = true;
      return { kind: 'screen', screen: positionScreen(m?.title ?? 'this match', key) };
    }
    case 'p':
      if (!p.matchId) return expired;
      return saveOutcome(queue, key, p, n && n > 0 ? n : null);
    default: return { kind: 'toast', toast: 'Unknown button' };
  }
}

/** Text typed while a results photo waits for its position. Null when nothing is waiting in this chat. */
export function photoText(queue: QueueLike, user: Captain | null, chatId: string, text: string): Outcome | null {
  sweep();
  const found = [...pending.entries()].find(([, p]) => p.chatId === chatId && p.awaitingPosition && p.matchId);
  if (!found || !user || String(user._id) !== found[1].userId) return null;
  const n = /^\s*#?\s*(\d{1,2})\s*(st|nd|rd|th)?\s*$/i.exec(text)?.[1];
  if (!n || Number(n) < 1 || Number(n) > 30) return { kind: 'toast', toast: 'Type just the position number, e.g. 7.' };
  return saveOutcome(queue, found[0], found[1], Number(n));
}

/** For tests. */
export const _pendingForTests = pending;
