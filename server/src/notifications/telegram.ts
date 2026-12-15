import type { NotificationProvider, NotificationPayload, Recipient, SendResult } from './types.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from '../config.js';
import { fetchRetry } from '../lib/network.js';
import { User } from '../models/index.js';

/**
 * Two bots: the main one, and an optional player bot (TELEGRAM_PLAYER_BOT_TOKEN) for player messages on a chat
 * that is also the captain's. Code running inside withBot('player', ...) talks through the player bot: its
 * webhook handler, and sends to that shared chat.
 */
export type BotRole = 'main' | 'player';
const botScope = new AsyncLocalStorage<BotRole>();
export const withBot = <T>(role: BotRole, fn: () => Promise<T>) => botScope.run(role, fn);
export const currentBot = (): BotRole => (botScope.getStore() === 'player' && config.telegram.playerBotToken ? 'player' : 'main');
export const botToken = () => (currentBot() === 'player' ? config.telegram.playerBotToken : config.telegram.botToken);

/**
 * Does this account get its messages from the player bot? Yes when it was linked through the player bot, or when
 * it is a player sharing the captain's Telegram chat (so the captain's chat only has captain messages).
 * Cached for a minute.
 */
const sharedCache = new Map<string, { at: number; shared: boolean }>();
export async function sharesCaptainChat(r: { id: string; telegramChatId: string | null }): Promise<boolean> {
  if (!config.telegram.playerBotToken || !r.telegramChatId) return false;
  const key = `${r.id}:${r.telegramChatId}`;
  const hit = sharedCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.shared;
  const me = await User.findById(r.id).select('role telegramBot').lean();
  const shared = me?.role !== 'captain' && (me?.telegramBot === 'player'
    || Boolean(await User.exists({ _id: { $ne: r.id }, role: 'captain', telegramChatId: r.telegramChatId })));
  sharedCache.set(key, { at: Date.now(), shared });
  return shared;
}

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

/** Room ID / password / slot in tap-to-copy monospace, so players can copy them straight from Telegram. */
export function copyableRoom(html: string) {
  return html.replace(/\b(Room(?: ID)?|Pass|Slot): ([^\s/]+?)(?=\.?(?:\s|$))/g, (all, k: string, v: string) => (v === '-' || v === 'TBA' ? all : `${k}: <code>${v}</code>`));
}

/** "Open BGMI" button: a page in the app that copies the room details and launches the game. */
export function bgmiButton(matchId?: string) {
  const url = new URL(matchId ? `/bgmi?match=${matchId}` : '/bgmi', config.clientUrl).toString();
  return url.startsWith('https://') ? [{ text: '🎮 Open BGMI', url }] : [];
}

export class TelegramError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfter?: number) { super(message); }
}

export async function telegramApi(method: string, body: unknown) {
  // Network hiccups are retried; Telegram's own answers (errors, flood limits) are not.
  const res = await fetchRetry(`https://api.telegram.org/bot${botToken()}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs: 10_000,
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string; parameters?: { retry_after?: number } };
  if (!res.ok || !json.ok) throw new TelegramError(`Telegram ${method}: ${json.description ?? res.status}`, res.status, json.parameters?.retry_after);
  return json;
}

/** Telegram says this chat can never get messages again until the player links it afresh. */
export function isGoneChat(e: unknown) {
  const msg = (e as Error).message ?? '';
  return e instanceof TelegramError && (e.status === 403 || (e.status === 400 && /chat not found|user is deactivated/i.test(msg)));
}

/** One retry for flood limits, Telegram hiccups and network timeouts (Render free instances wake up slowly). */
async function sendWithRetry(body: unknown) {
  try {
    return await telegramApi('sendMessage', body);
  } catch (e) {
    if (isGoneChat(e)) throw e;
    const wait = e instanceof TelegramError && e.retryAfter ? Math.min(e.retryAfter, 10) * 1000 : 1500;
    if (e instanceof TelegramError && e.status >= 400 && e.status < 500 && e.status !== 429) throw e;
    await new Promise((r) => setTimeout(r, wait));
    return telegramApi('sendMessage', body);
  }
}

export class TelegramProvider implements NotificationProvider {
  readonly channel = 'telegram' as const;

  isConfigured() {
    return Boolean(config.telegram.botToken);
  }

  canReach(r: Recipient) {
    return r.notifyPrefs.telegram !== false && Boolean(r.telegramChatId);
  }

  async send(r: Recipient, p: NotificationPayload): Promise<SendResult> {
    const url = new URL(p.url, config.clientUrl).toString();
    try {
      const body = {
        chat_id: r.telegramChatId,
        text: `🎮 <b>${esc(p.title)}</b>\n${copyableRoom(esc(p.body))}`,
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: [[
            // Captain alerts get no "joining" button.
            ...(p.tag.startsWith('match-') ? [{ text: "✅ I'm joining", callback_data: `join:${p.matchId}` }] : []),
            // Telegram rejects localhost URLs in buttons.
            ...(url.startsWith('https://') ? [{ text: 'Open match', url }] : []),
          ],
          // Room ID alerts and updates: jump straight into the game.
          ...(p.tag.startsWith('match-') ? [bgmiButton(p.matchId)] : [])],
        },
      };
      // A player sharing the captain's chat gets it from the player bot; if they never pressed Start there,
      // Telegram refuses, so fall back to the main bot rather than losing the alert.
      if (await sharesCaptainChat(r).catch(() => false)) {
        try { await withBot('player', () => sendWithRetry(body)); return { ok: true }; }
        catch (e) { console.warn(`[telegram] player bot could not reach ${r.ign || r.name} (${(e as Error).message}); using the main bot`); }
      }
      await sendWithRetry(body);
      return { ok: true };
    } catch (e) {
      if (isGoneChat(e)) {
        return {
          ok: false,
          telegramGone: true,
          error: `${(e as Error).message}. ${r.ign || r.name} blocked or deleted the bot chat, so Telegram was unlinked. Link it again in Settings.`,
        };
      }
      return { ok: false, error: (e as Error).message };
    }
  }
}

/**
 * Which bot an account should link Telegram with: the player bot for a player who shares the captain's phone
 * (same WhatsApp number or same Telegram chat), so their player messages stay out of the captain's bot chat.
 */
export async function linkBotFor(u: { _id: unknown; role: string; whatsappNumber?: string | null; telegramChatId?: string | null }): Promise<BotRole> {
  if (!config.telegram.playerBotToken || !config.telegram.playerBotUsername || u.role === 'captain') return 'main';
  const same = [
    ...(u.whatsappNumber ? [{ whatsappNumber: u.whatsappNumber }] : []),
    ...(u.telegramChatId ? [{ telegramChatId: u.telegramChatId }] : []),
  ];
  if (!same.length) return 'main';
  return (await User.exists({ _id: { $ne: u._id }, role: 'captain', $or: same })) ? 'player' : 'main';
}
