import { Team, User } from '../models/index.js';
import { FcmProvider } from '../notifications/fcm.js';
import { telegramApi } from '../notifications/telegram.js';
import { mongoDispatchRepo } from '../scheduler/repo.js';
import { config } from '../config.js';
import type { Recipient } from '../notifications/types.js';

/**
 * Team chat → a notification for everyone else on the team: the sender's name as the title, the message as the
 * text (like any messaging app). Push first; teammates with no push device get it on Telegram instead (at most
 * one chat message a minute, so a busy chat doesn't flood the bot). Members who turned off "Chat messages" in
 * Settings get nothing. Tapping it opens SquadSync with the chat open.
 */

const fcm = new FcmProvider();
const lastTelegram = new Map<string, number>();
const TELEGRAM_GAP_MS = 60_000;

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

export interface ChatNote { title: string; body: string; url: string; tag: string }

/** What the notification says. */
export function chatNote(teamId: string, sender: string, text: string): ChatNote {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return {
    title: sender || 'Teammate',
    body: oneLine.length > 180 ? `${oneLine.slice(0, 177)}…` : oneLine,
    url: '/?chat=1',
    tag: `chat-${teamId}`,
  };
}

export interface ChatChannels {
  push: (r: Recipient, n: ChatNote) => Promise<boolean>;
  telegram: (chatId: string, n: ChatNote) => Promise<boolean>;
}

export const chatChannels: ChatChannels = {
  async push(r, n) {
    if (!fcm.isConfigured() || !fcm.canReach(r)) return false;
    try {
      const res = await fcm.send(r, { ...n, matchId: '', extra: { kind: 'chat' } });
      if (res.invalidTokens?.length) await mongoDispatchRepo.removeFcmTokens(r.id, res.invalidTokens);
      return res.ok;
    } catch (e) {
      console.warn('[chat] push failed:', (e as Error).message);
      return false;
    }
  },
  async telegram(chatId, n) {
    if (!config.telegram.botToken) return false;
    const url = new URL(n.url, config.clientUrl).toString();
    await telegramApi('sendMessage', {
      chat_id: chatId,
      text: `💬 <b>${esc(n.title)}</b>: ${esc(n.body)}`,
      parse_mode: 'HTML',
      disable_notification: false,
      ...(url.startsWith('https://') ? { reply_markup: { inline_keyboard: [[{ text: 'Open chat', url }]] } } : {}),
    });
    return true;
  },
};

/** Notify everyone on the team except the sender. Never throws. */
export async function notifyChat(teamId: string, senderId: string, sender: string, text: string, ch: ChatChannels = chatChannels) {
  try {
    const team = await Team.findById(teamId).select('captainId memberIds').lean();
    if (!team) return;
    const ids = [...new Set([team.captainId, ...team.memberIds].filter(Boolean).map(String))].filter((id) => id !== senderId);
    if (!ids.length) return;
    const wanting = await User.find({ _id: { $in: ids }, 'notifyPrefs.chat': { $ne: false }, status: { $ne: 'pending' } }).select('_id').lean();
    const recipients = await mongoDispatchRepo.getRecipients(wanting.map((u) => String(u._id)));
    const n = chatNote(teamId, sender, text);
    const sentChats = new Set<string>();
    await Promise.all(recipients.map(async (r) => {
      if (await ch.push(r, n)) return;
      // No push on this person's phone: Telegram, once per chat (shared phones) and at most once a minute.
      const chat = r.telegramChatId;
      if (!chat || r.notifyPrefs.telegram === false || sentChats.has(chat)) return;
      if (Date.now() - (lastTelegram.get(chat) ?? 0) < TELEGRAM_GAP_MS) return;
      sentChats.add(chat);
      lastTelegram.set(chat, Date.now());
      await ch.telegram(chat, n).catch((e) => console.warn('[chat] telegram failed:', (e as Error).message));
    }));
  } catch (e) {
    console.error('[chat] notify failed:', (e as Error).message);
  }
}
