import { User } from '../models/index.js';
import type { QueueLike } from '../scheduler/queue.js';
import { config } from '../config.js';
import { NotScheduleError, readSchedule } from './schedule.js';
import { importSchedule, importSummary, undoBatch } from './scheduleImport.js';

/**
 * Schedule photos sent to the Telegram bot or the WhatsApp number: the captain sends the scrim / tournament
 * schedule there instead of uploading it in the app. We read it with the same reader as the app, add the matches
 * straight away (alerts set as usual) and reply with what was added and an Undo button.
 */

type Sender = { _id: unknown; role: string; teamId?: unknown; ign?: string } | null;

export interface BotReply {
  /** Plain text reply. */
  text(body: string): Promise<unknown>;
  /** Reply with an Undo button that sends back `undo:<batchId>`. */
  withUndo(body: string, batchId: string): Promise<unknown>;
}

/** Each chat message is handled once, even if the platform delivers it twice. */
const seen = new Map<string, number>();
export function firstTime(id: string): boolean {
  const now = Date.now();
  if (seen.size > 500) for (const [k, t] of seen) if (now - t > 3600_000) seen.delete(k);
  if (seen.has(id)) return false;
  seen.set(id, now);
  return true;
}

/** Only one photo per team is read at a time, so two quick photos don't race each other. */
const busy = new Set<string>();

const appLink = () => {
  const url = new URL('/matches', config.clientUrl).toString();
  return url.startsWith('https://') ? url : undefined;
};

/** Why this sender can't add matches, or null when they can. */
export function refuseReason(user: Sender, channel: 'telegram' | 'whatsapp'): string | null {
  if (!user) {
    return channel === 'telegram'
      ? 'This Telegram chat is not linked to SquadSync. Open SquadSync > Settings > Link Telegram first.'
      : 'This WhatsApp number is not on any SquadSync account. Save it in SquadSync > Settings > WhatsApp first.';
  }
  if (user.role !== 'captain') return 'Only the captain can add matches by sending a schedule photo.';
  if (!user.teamId) return 'Join or create a team in SquadSync first.';
  return null;
}

/**
 * Read a schedule photo and add its matches. `getImage` downloads the photo as a data URL
 * (data:image/jpeg;base64,...). Any failure is answered in the chat, never thrown.
 */
export async function handleSchedulePhoto(opts: {
  queue: QueueLike;
  user: Sender;
  channel: 'telegram' | 'whatsapp';
  getImage: () => Promise<string>;
  reply: BotReply;
}) {
  const { user, reply } = opts;
  const refused = refuseReason(user, opts.channel);
  if (refused) { await reply.text(refused); return; }
  const teamId = String(user!.teamId);
  if (busy.has(teamId)) { await reply.text('⏳ Still reading your last photo. Send this one again in a minute.'); return; }
  busy.add(teamId);
  try {
    await reply.text('📥 Got it, reading the schedule. This takes up to a minute.');
    const image = await opts.getImage();
    const schedule = await readSchedule(image);
    const result = await importSchedule(opts.queue, teamId, schedule);
    const body = importSummary(result, appLink());
    if (result.batchId) await reply.withUndo(body, result.batchId);
    else await reply.text(body);
    console.log(`[bot] ${opts.channel}: ${user!.ign ?? 'captain'} added ${result.created.length} match(es) from "${schedule.name}"`);
  } catch (e) {
    const err = e as Error;
    console.warn(`[bot] ${opts.channel} schedule photo failed:`, err.message);
    await reply.text(err instanceof NotScheduleError
      ? "🤔 That doesn't look like a match schedule. Send the scrim or tournament schedule that shows each match's IDP time."
      : `⚠️ Couldn't read that photo: ${err.message}\nTry again, or add the matches in the app.`).catch(() => {});
  } finally {
    busy.delete(teamId);
  }
}

/** The Undo button under a bot reply. Only the team's captain can use it. */
export async function handleUndo(queue: QueueLike, user: Sender, batchId: string): Promise<string> {
  const refused = refuseReason(user, 'telegram');
  if (refused) return refused.startsWith('This Telegram') ? 'Not linked to SquadSync.' : refused;
  const n = await undoBatch(queue, String(user!.teamId), batchId);
  return n ? `↩️ Removed ${n} match${n === 1 ? '' : 'es'} added from that photo.` : 'Nothing to undo: those matches are gone or their alerts already went out.';
}

/** Find the SquadSync user behind a chat. */
export const userByTelegram = (chatId: string | number) => User.findOne({ telegramChatId: String(chatId) }).lean();
export const userByWhatsApp = (from: string) => User.findOne({ whatsappNumber: from.replace(/\D/g, '') }).lean();
