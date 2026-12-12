import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NotificationProvider, NotificationPayload, Recipient, SendResult } from './types.js';
import { config } from '../config.js';
import { fetchRetry } from '../lib/network.js';

/**
 * WhatsApp through Twilio's free WhatsApp Sandbox (no Meta business account needed).
 *
 * - Each player joins once by sending "join <code>" to +1 415 523 8886 from WhatsApp, and again every 3 days.
 * - Alerts are started by us, so outside a 24-hour chat window they must use one of the Sandbox's pre-approved
 *   templates. We use "Your appointment is coming up on {{1}} at {{2}}" with {{1}} = match + room details and
 *   {{2}} = the IDP time, then send the full alert as normal text (that one arrives while the window is open).
 * - Messages people send to the Sandbox number come to /api/whatsapp/twilio (routes/twilio.ts).
 */

export const twilioReady = () => Boolean(config.twilio.accountSid && config.twilio.authToken);

/** "919391065691" → "whatsapp:+919391065691" */
export const waAddress = (digits: string) => `whatsapp:+${digits.replace(/\D/g, '')}`;

type TwilioAnswer = { sid?: string; code?: number; message?: string; more_info?: string };

/** Send one WhatsApp message. Either `body` (free text) or `contentSid` + `vars` (template). Returns the message SID. */
export async function twilioSend(msg: { to: string; body?: string; contentSid?: string; vars?: Record<string, string> }): Promise<string> {
  const { accountSid, authToken, from, publicUrl } = config.twilio;
  const form = new URLSearchParams({ From: from, To: waAddress(msg.to) });
  if (msg.contentSid) {
    form.set('ContentSid', msg.contentSid);
    form.set('ContentVariables', JSON.stringify(msg.vars ?? {}));
  } else {
    form.set('Body', (msg.body ?? '').slice(0, 1550));
  }
  if (publicUrl) form.set('StatusCallback', `${publicUrl}/api/whatsapp/twilio/status`);
  const res = await fetchRetry(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
    timeoutMs: 10_000,
  });
  const json = (await res.json().catch(() => ({}))) as TwilioAnswer;
  if (!res.ok) {
    const hint = json.code === 63015 || json.code === 63016 ? ' (the player has not joined the Sandbox in the last 3 days)'
      : json.code === 20003 ? ' (wrong TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN)' : '';
    throw new Error(`Twilio ${json.code ?? res.status}: ${json.message ?? 'request failed'}${hint}`);
  }
  return json.sid ?? '';
}

/** Template values: {{1}} "EG Daily Scrims M1 (Erangel, Room 123 / Pass abc)", {{2}} "10:50 PM". */
export function alertVars(p: NotificationPayload): Record<string, string> {
  const parts = p.body.split(' · ');
  const time = /\d{1,2}:\d{2}\s?[AP]M/i.exec(p.body)?.[0] ?? 'the scheduled time';
  const room = /Room(?: ID)?: .*?(?=\. |\.?$)/.exec(p.body)?.[0];
  const title = p.title.replace(/^[^\w]+/, '').trim() || 'your match';
  // The map is the first " · " part that is neither the title nor the time.
  const map = parts.slice(0, 2).find((x) => x && !/\d:\d/.test(x) && !title.includes(x.trim())) ?? '';
  const what = [title, map, room ?? '']
    .filter(Boolean).join(', ');
  return { 1: what.replace(/\s+/g, ' ').slice(0, 200), 2: time };
}

export class TwilioWhatsAppProvider implements NotificationProvider {
  readonly channel = 'whatsapp' as const;

  isConfigured() {
    return twilioReady();
  }

  canReach(r: Recipient) {
    return r.notifyPrefs.whatsapp !== false && Boolean(r.whatsappNumber);
  }

  async send(r: Recipient, p: NotificationPayload): Promise<SendResult> {
    const to = r.whatsappNumber!;
    try {
      // 1. Template: reaches anyone who joined the Sandbox in the last 3 days.
      await twilioSend({ to, contentSid: config.twilio.alertContentSid, vars: alertVars(p) });
      // 2. The real alert text: arrives while their 24-hour chat window is open (joining or messaging opens it).
      const joinHint = /^match-/.test(p.tag ?? '') ? '\n\nReply *joining* to tell the captain you\'re on the way.' : '';
      await twilioSend({ to, body: `🎮 *${p.title}*\n${p.body}${joinHint}` }).catch(() => undefined);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}

/**
 * Twilio signs each webhook: HMAC-SHA1 of the full URL followed by every POST field (sorted by name, key then value),
 * with the auth token, base64. https://www.twilio.com/docs/usage/security#validating-requests
 */
export function twilioSignatureOk(url: string, params: Record<string, string>, header: string | undefined, token = config.twilio.authToken): boolean {
  if (!header) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const want = Buffer.from(createHmac('sha1', token).update(data).digest('base64'));
  const got = Buffer.from(header);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Download a photo someone sent to the Sandbox number (Twilio media needs the account login), as a data URL. */
export async function downloadTwilioMedia(url: string, contentType = 'image/jpeg'): Promise<string> {
  const { accountSid, authToken } = config.twilio;
  const res = await fetchRetry(url, {
    headers: { authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}` },
    timeoutMs: 20_000,
  });
  if (!res.ok) throw new Error(`Could not download the photo (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 6_000_000) throw new Error('That photo is too big. Send a screenshot instead.');
  const mime = (res.headers.get('content-type') ?? contentType).split(';')[0].trim();
  return `data:${mime};base64,${buf.toString('base64')}`;
}
