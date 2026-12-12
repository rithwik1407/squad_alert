import { AppFlag, User } from '../models/index.js';
import { config } from '../config.js';
import { graph } from '../notifications/whatsapp.js';
import { telegramApi } from '../notifications/telegram.js';

/**
 * Tell the captain when Meta unlocks the WhatsApp account (error 131031 "Business account locked").
 *
 * Every 15 minutes (WHATSAPP_WATCH_MIN), until it works once, we send Meta's hello_world template to the captain's own WhatsApp number.
 * While the account is locked Meta rejects it (failed messages are not charged) and nothing arrives. The first one
 * Meta reports as delivered IS the notification on WhatsApp; we then also say so on Telegram and stop checking.
 * Delivery is reported later in a status webhook (routes/whatsapp.ts calls onWhatsAppStatus).
 */

const UNLOCKED = 'whatsapp-unlocked';
const PROBE = 'whatsapp-probe';
/** How often to check, in minutes (WHATSAPP_WATCH_MIN on Render; default 15, at least 5). */
export const watchEveryMs = () => Math.max(5, Number(process.env.WHATSAPP_WATCH_MIN) || 15) * 60_000;

type Status = { id?: string; status?: string; errors?: { code?: number }[] };

async function captain() {
  return User.findOne({ role: 'captain', whatsappNumber: { $nin: [null, ''] } }).select('whatsappNumber telegramChatId ign').lean();
}

/** One check: skipped once WhatsApp has worked, or when there is no captain number to send to. */
export async function probeWhatsApp(): Promise<'unlocked' | 'no-number' | 'sent' | 'off'> {
  if (!config.whatsapp.token || !config.whatsapp.phoneNumberId) return 'off';
  if (await AppFlag.exists({ key: UNLOCKED })) return 'unlocked';
  const cap = await captain();
  if (!cap?.whatsappNumber) return 'no-number';
  const res = await graph({ to: cap.whatsappNumber, type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } } }) as { messages?: { id: string }[] };
  const wamid = res.messages?.[0]?.id ?? null;
  await AppFlag.updateOne({ key: PROBE }, { $set: { value: { wamid, at: new Date() } } }, { upsert: true });
  console.log(`[whatsapp-watch] unlock check sent to captain …${cap.whatsappNumber.slice(-4)}`);
  return 'sent';
}

/** Delivery report for a message we sent: if it is our check and it arrived, WhatsApp is unlocked. */
export async function onWhatsAppStatus(st: Status) {
  if (!st.id || !['delivered', 'read', 'failed'].includes(st.status ?? '')) return;
  const probe = await AppFlag.findOne({ key: PROBE }).lean();
  if ((probe?.value as { wamid?: string } | null)?.wamid !== st.id) return;
  if (st.status === 'failed') {
    console.log(`[whatsapp-watch] still locked (${st.errors?.[0]?.code ?? 'unknown error'}); next check in ${watchEveryMs() / 60_000} min`);
    return;
  }
  const first = await AppFlag.updateOne({ key: UNLOCKED }, { $setOnInsert: { value: { at: new Date() } } }, { upsert: true });
  if (!first.upsertedCount) return;
  console.log('[whatsapp-watch] WhatsApp is unlocked: messages are being delivered again');
  const cap = await captain();
  if (cap?.telegramChatId && config.telegram.botToken) {
    await telegramApi('sendMessage', {
      chat_id: cap.telegramChatId,
      text: '✅ WhatsApp is unlocked! Meta is delivering messages from the SquadSync number again, so WhatsApp alerts, '
        + 'schedule photos and commands work there now. (You just got a test message on WhatsApp.)',
    }).catch((e) => console.error('[whatsapp-watch] Telegram note failed:', (e as Error).message));
  }
}

/** Check 2 minutes after start, then every 15 minutes, until WhatsApp has worked once. */
export function startWhatsAppWatch() {
  if (!config.whatsapp.token || !config.whatsapp.phoneNumberId) return () => undefined;
  const run = () => void probeWhatsApp().catch((e) => console.warn('[whatsapp-watch] check failed:', (e as Error).message));
  const first = setTimeout(run, 2 * 60_000);
  const timer = setInterval(run, watchEveryMs());
  first.unref?.();
  timer.unref?.();
  return () => { clearTimeout(first); clearInterval(timer); };
}
