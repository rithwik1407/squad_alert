import { User } from '../models/index.js';
import type { QueueLike } from '../scheduler/queue.js';
import { NotScheduleError, readSchedule } from './schedule.js';
import { undoBatch } from './scheduleImport.js';
import { networkReason } from './network.js';
import { currentBot } from '../notifications/telegram.js';
import { startDraft, type Screen } from './scheduleWizard.js';

/**
 * Schedule photos sent to the Telegram bot or the WhatsApp number: the captain sends the scrim / tournament
 * schedule there instead of uploading it in the app. We read it with the same reader as the app, then walk them
 * through the details and the squad in the chat (lib/scheduleWizard.ts) before anything is scheduled.
 */

type Sender = { _id: unknown; role: string; teamId?: unknown; ign?: string } | null;

export interface BotReply {
  /** Plain text reply. */
  text(body: string): Promise<unknown>;
  /** A wizard screen (text + buttons). Resolves to the sent message's id where the channel has one. */
  screen(screen: Screen, draftId: string): Promise<unknown>;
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
  /** Telegram chat id or WhatsApp number: where the wizard continues. */
  chatId: string;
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
    const { draft, screen } = await startDraft(user!, opts.channel, opts.chatId, schedule);
    await reply.screen(screen, String(draft._id));
    console.log(`[bot] ${opts.channel}: ${user!.ign ?? 'captain'} sent "${schedule.name}" (${schedule.matches.length} matches), waiting for details`);
  } catch (e) {
    const err = e as Error;
    console.warn(`[bot] ${opts.channel} schedule photo failed:`, networkReason(err));
    await reply.text(err instanceof NotScheduleError
      ? "🤔 That doesn't look like a match schedule. Send the scrim or tournament schedule that shows each match's IDP time."
      : `⚠️ Couldn't read that photo: ${networkReason(err)}\nSend it again, or add the matches in the app.`).catch(() => {});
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

/**
 * Find the SquadSync user behind a chat. One phone can belong to two accounts (the admin who also plays, e.g. the
 * admin account and Bittu share a WhatsApp number and Telegram). Then pick by what the message asks for:
 * captain actions (schedule photos, room ID, undo) use the captain account, player actions (joining, in / out,
 * challenge answers) use the player account.
 */
export type Prefer = 'captain' | 'player';

export function pickAccount<T extends { role?: string | null }>(users: T[], prefer: Prefer): T | null {
  if (users.length <= 1) return users[0] ?? null;
  return users.find((u) => (prefer === 'captain' ? u.role === 'captain' : u.role !== 'captain')) ?? users[0];
}

/** On the player bot (TELEGRAM_PLAYER_BOT_TOKEN) the sender is always the player account. */
export const userByTelegram = async (chatId: string | number, prefer: Prefer = 'captain') =>
  pickAccount(await User.find({ telegramChatId: String(chatId) }).lean(), currentBot() === 'player' ? 'player' : prefer);

export const userByWhatsApp = async (from: string, prefer: Prefer = 'captain') =>
  pickAccount(await User.find({ whatsappNumber: from.replace(/\D/g, '') }).lean(), prefer);
