import { User } from '../models/index.js';
import { FcmProvider } from '../notifications/fcm.js';
import { sharesCaptainChat, telegramApi, withBot } from '../notifications/telegram.js';
import { mongoDispatchRepo } from '../scheduler/repo.js';
import { config } from '../config.js';

/**
 * A one-off notification to a few people (e.g. the admin about a request, or the player about the answer):
 * push first, Telegram for anyone without push. Never throws.
 */
export interface PersonalNote { title: string; body: string; url: string; tag: string; kind: string; button?: string }

const fcm = new FcmProvider();
const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

export async function notifyPeople(userIds: string[], n: PersonalNote) {
  try {
    const ids = [...new Set(userIds.map(String))];
    if (!ids.length) return;
    const recipients = await mongoDispatchRepo.getRecipients(ids);
    await Promise.all(recipients.map(async (r) => {
      if (fcm.isConfigured() && fcm.canReach(r)) {
        try {
          const res = await fcm.send(r, { title: n.title, body: n.body, url: n.url, tag: n.tag, matchId: '', extra: { kind: n.kind } });
          if (res.invalidTokens?.length) await mongoDispatchRepo.removeFcmTokens(r.id, res.invalidTokens);
          if (res.ok) return;
        } catch (e) { console.warn(`[${n.kind}] push failed:`, (e as Error).message); }
      }
      if (!config.telegram.botToken || !r.telegramChatId || r.notifyPrefs.telegram === false) return;
      const url = new URL(n.url, config.clientUrl).toString();
      const send = () => telegramApi('sendMessage', {
        chat_id: r.telegramChatId, text: `<b>${esc(n.title)}</b>\n${esc(n.body)}`, parse_mode: 'HTML',
        ...(url.startsWith('https://') ? { reply_markup: { inline_keyboard: [[{ text: n.button ?? 'Open SquadSync', url }]] } } : {}),
      });
      try {
        // The admin's own alerts come from the main bot; a player sharing the admin's chat hears from the player bot.
        const admin = await User.exists({ _id: r.id, email: config.adminEmail });
        if (!admin && await sharesCaptainChat(r).catch(() => false)) await withBot('player', send); else await send();
      } catch (e) { console.warn(`[${n.kind}] telegram failed:`, (e as Error).message); }
    }));
    console.log(`[${n.kind}] ${n.title}: ${n.body} → ${recipients.length} people`);
  } catch (e) {
    console.error(`[${n.kind}] notify failed:`, (e as Error).message);
  }
}
