import { Team, User, type DayChoice } from '../models/index.js';
import { FcmProvider } from '../notifications/fcm.js';
import { sharesCaptainChat, telegramApi, withBot } from '../notifications/telegram.js';
import { mongoDispatchRepo } from '../scheduler/repo.js';
import { config } from '../config.js';
import { todayIST } from './schedule.js';
import type { Recipient } from '../notifications/types.js';

/**
 * Daily availability → everyone else on the team hears about it: "BITTU · EG 9–11 PM today · after 9:30".
 * Push first; teammates with no push device get it on Telegram (through the player bot where they share the
 * captain's chat). A player who taps around is only announced once: we wait a short moment and send their final
 * choice. Members who turned off "Teammates' availability" in Settings get nothing.
 */

export const CHOICE_LABEL: Record<DayChoice, string> = {
  full: 'Full scrims', eg: 'EG 9–11 PM', late: 'Late scrims (11 PM+)', maybe: 'Maybe', off: 'Not available',
};
const EMOJI: Record<DayChoice, string> = { full: '🔥', eg: '🕘', late: '🌙', maybe: '🤔', off: '❌' };

const fcm = new FcmProvider();
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
const short = (ign: string) => ign.replace(/^RARE\s*[|丨]\s*/i, '');

export function dayWord(date: string, now = new Date()) {
  const today = todayIST(now);
  const tomorrow = new Date(new Date(`${today}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
  if (date === today) return 'today';
  if (date === tomorrow) return 'tomorrow';
  return `on ${new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))}`;
}

export interface AvailNote { title: string; body: string; url: string; tag: string; emoji: string }

export function availabilityNote(teamId: string, ign: string, date: string, choice: DayChoice, note: string, now = new Date()): AvailNote {
  const n = note.replace(/\s+/g, ' ').trim();
  return {
    title: `${short(ign) || 'Teammate'} · availability`,
    body: `${CHOICE_LABEL[choice]} ${dayWord(date, now)}${n ? ` · "${n.length > 80 ? `${n.slice(0, 77)}…` : n}"` : ''}`,
    url: '/',
    tag: `avail-${teamId}-${date}-${ign}`,
    emoji: EMOJI[choice],
  };
}

export interface AvailChannels {
  push: (r: Recipient, n: AvailNote) => Promise<boolean>;
  telegram: (r: Recipient, n: AvailNote) => Promise<boolean>;
}

export const availChannels: AvailChannels = {
  async push(r, n) {
    if (!fcm.isConfigured() || !fcm.canReach(r)) return false;
    try {
      const res = await fcm.send(r, { title: n.title, body: n.body, url: n.url, tag: n.tag, matchId: '', extra: { kind: 'availability' } });
      if (res.invalidTokens?.length) await mongoDispatchRepo.removeFcmTokens(r.id, res.invalidTokens);
      return res.ok;
    } catch (e) {
      console.warn('[availability] push failed:', (e as Error).message);
      return false;
    }
  },
  async telegram(r, n) {
    if (!config.telegram.botToken || !r.telegramChatId) return false;
    const url = new URL('/', config.clientUrl).toString();
    const send = () => telegramApi('sendMessage', {
      chat_id: r.telegramChatId,
      text: `${n.emoji} <b>${esc(n.title.replace(' · availability', ''))}</b>: ${esc(n.body)}`,
      parse_mode: 'HTML',
      ...(url.startsWith('https://') ? { reply_markup: { inline_keyboard: [[{ text: 'Open availability', url }]] } } : {}),
    });
    if (await sharesCaptainChat(r).catch(() => false)) await withBot('player', send); else await send();
    return true;
  },
};

/** Send now (tests call this directly). Never throws. */
export async function sendAvailability(teamId: string, senderId: string, ign: string, date: string, choice: DayChoice, note: string, ch: AvailChannels = availChannels) {
  try {
    const team = await Team.findById(teamId).select('captainId memberIds').lean();
    if (!team) return;
    const ids = [...new Set([team.captainId, ...team.memberIds].filter(Boolean).map(String))].filter((id) => id !== senderId);
    if (!ids.length) return;
    const wanting = await User.find({ _id: { $in: ids }, 'notifyPrefs.availability': { $ne: false }, status: { $ne: 'pending' } }).select('_id').lean();
    const recipients = await mongoDispatchRepo.getRecipients(wanting.map((u) => String(u._id)));
    const n = availabilityNote(teamId, ign, date, choice, note);
    const sentChats = new Set<string>();
    let pushed = 0;
    await Promise.all(recipients.map(async (r) => {
      if (await ch.push(r, n)) { pushed++; return; }
      const chat = r.telegramChatId;
      if (!chat || r.notifyPrefs.telegram === false || sentChats.has(chat)) return;
      sentChats.add(chat);
      await ch.telegram(r, n).catch((e) => console.warn('[availability] telegram failed:', (e as Error).message));
    }));
    console.log(`[availability] ${n.title.replace(' · availability', '')}: ${n.body} → ${pushed} push, ${sentChats.size} Telegram (${recipients.length} teammates)`);
  } catch (e) {
    console.error('[availability] notify failed:', (e as Error).message);
  }
}

/** Debounced: a player's last choice within the window is the one announced. */
const pending = new Map<string, NodeJS.Timeout>();
export const ANNOUNCE_DELAY_MS = 20_000;

export function notifyAvailability(teamId: string, senderId: string, ign: string, date: string, choice: DayChoice, note: string, delayMs = ANNOUNCE_DELAY_MS) {
  const key = `${senderId}:${date}`;
  clearTimeout(pending.get(key));
  const t = setTimeout(() => { pending.delete(key); void sendAvailability(teamId, senderId, ign, date, choice, note); }, delayMs);
  t.unref?.();
  pending.set(key, t);
}

export function cancelAvailabilityNotice(senderId: string, date: string) {
  const key = `${senderId}:${date}`;
  clearTimeout(pending.get(key));
  pending.delete(key);
}
