import { Router, type Request } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ah } from '../middleware/handlers.js';
import { config } from '../config.js';
import type { QueueLike } from '../scheduler/queue.js';
import { downloadWhatsAppMedia, graph } from '../notifications/whatsapp.js';
import { firstTime, handleSchedulePhoto, handleUndo, userByWhatsApp } from '../lib/botSchedule.js';
import { helpText, parseCommand, runCommand } from '../lib/botCommands.js';

/**
 * WhatsApp webhook (Meta Cloud API). Lets the captain send a scrim / tournament schedule photo to the
 * SquadSync WhatsApp number; the matches are added straight away, like the Telegram bot.
 *
 * Connect it once: Meta app > WhatsApp > Configuration > Webhook > Edit:
 *   Callback URL  https://<your-render-service>.onrender.com/api/whatsapp/webhook
 *   Verify token  the same word as WHATSAPP_VERIFY_TOKEN
 * then Manage > subscribe to "messages".
 */

type WaMessage = {
  id: string; from: string; type: string;
  image?: { id: string; mime_type?: string };
  document?: { id: string; mime_type?: string };
  text?: { body?: string };
  interactive?: { type?: string; button_reply?: { id?: string } };
  button?: { payload?: string; text?: string };
};

/** Pull the incoming messages out of a webhook body (status updates are ignored). */
export function waMessagesOf(body: unknown): WaMessage[] {
  const entries = (body as { entry?: { changes?: { field?: string; value?: { messages?: WaMessage[] } }[] }[] })?.entry ?? [];
  return entries.flatMap((e) => (e.changes ?? []).filter((c) => c.field === 'messages').flatMap((c) => c.value?.messages ?? []));
}

type WaStatus = { id?: string; status?: string; recipient_id?: string; errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[] };

/** Delivery reports for messages we sent (sent / delivered / read / failed). */
export function waStatusesOf(body: unknown): WaStatus[] {
  const entries = (body as { entry?: { changes?: { field?: string; value?: { statuses?: WaStatus[] } }[] }[] })?.entry ?? [];
  return entries.flatMap((e) => (e.changes ?? []).filter((c) => c.field === 'messages').flatMap((c) => c.value?.statuses ?? []));
}

/** The photo in a message: an image, or an image sent as a document. */
export function waImageOf(m: WaMessage): string | null {
  if (m.type === 'image' && m.image?.id) return m.image.id;
  if (m.type === 'document' && m.document?.id && /^image\/(jpeg|png|webp)/.test(m.document.mime_type ?? '')) return m.document.id;
  return null;
}

/** Undo: the button under our reply, or the word "undo". */
export function waUndoOf(m: WaMessage): string | null {
  const id = m.interactive?.button_reply?.id ?? m.button?.payload ?? '';
  const hit = /^undo:([0-9a-f-]{36})$/.exec(id);
  return hit ? hit[1] : null;
}

/** True when the body was signed by Meta with our app secret (or no secret is set). */
export function signedByMeta(raw: Buffer | undefined, header: string | undefined, secret = config.whatsapp.appSecret): boolean {
  if (!secret) return true;
  if (!raw || !header?.startsWith('sha256=')) return false;
  const want = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
  const got = Buffer.from(header);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Remembered per sender so the word "undo" undoes their latest photo. */
const lastBatch = new Map<string, string>();

export function whatsappRouter(getQueue: () => QueueLike) {
  const r = Router();

  // Meta checks the URL once when you save it.
  r.get('/webhook', (req, res) => {
    const ok = req.query['hub.mode'] === 'subscribe' && config.whatsapp.verifyToken
      && req.query['hub.verify_token'] === config.whatsapp.verifyToken;
    if (ok) res.type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
    else res.sendStatus(403);
  });

  r.post('/webhook', ah(async (req: Request, res) => {
    if (!signedByMeta((req as unknown as { rawBody?: Buffer }).rawBody, req.get('x-hub-signature-256'))) return res.sendStatus(401);
    res.sendStatus(200); // ack fast so Meta does not resend
    if (!config.whatsapp.token || !config.whatsapp.phoneNumberId) { console.warn('[whatsapp] webhook received but WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID are not set'); return; }

    // Meta accepts a reply first and reports later if it could not be delivered: log those failures.
    for (const st of waStatusesOf(req.body)) {
      if (st.status === 'failed') {
        const e = st.errors?.[0];
        console.warn(`[whatsapp] message to …${String(st.recipient_id ?? '').slice(-4)} failed: ${e?.code ?? ''} ${e?.title ?? ''} ${e?.error_data?.details ?? e?.message ?? ''}`.trim());
      }
    }
    const incoming = waMessagesOf(req.body);
    // One line per delivery, so Render's logs show whether Meta is reaching us.
    if (incoming.length) console.log(`[whatsapp] webhook: ${incoming.map((x) => `${x.type} from …${x.from.slice(-4)}`).join(', ')}`);
    for (const m of incoming) {
      if (!firstTime(`wa:${m.id}`)) continue;
      const to = m.from;
      const text = (body: string) => graph({
        to, type: 'text', context: { message_id: m.id }, text: { preview_url: false, body: body.slice(0, 4000) },
      }).then((r) => console.log(`[whatsapp] reply accepted for …${to.slice(-4)} (${(r as { messages?: { id: string }[] }).messages?.[0]?.id ?? 'no id'})`))
        .catch((e) => console.error('[whatsapp] reply failed:', (e as Error).message));

      const undoId = waUndoOf(m) ?? (/^\s*undo\s*$/i.test(m.text?.body ?? '') ? lastBatch.get(to) ?? null : null);
      if (undoId) {
        await text(await handleUndo(getQueue(), await userByWhatsApp(to), undoId));
        lastBatch.delete(to);
        continue;
      }

      const mediaId = waImageOf(m);
      if (!mediaId) {
        // Chat commands (joining, in / out, matches, room ID) or a tap on a template quick-reply button.
        const said = m.text?.body ?? m.button?.payload ?? '';
        if (!said.trim()) continue;
        const who = await userByWhatsApp(to);
        const cmd = parseCommand(said);
        await text(cmd ? await runCommand(getQueue(), who, cmd, 'whatsapp').catch((e) => `⚠️ ${(e as Error).message}`) : helpText(who));
        continue;
      }
      const user = await userByWhatsApp(to);
      await handleSchedulePhoto({
        queue: getQueue(),
        user,
        channel: 'whatsapp',
        getImage: () => downloadWhatsAppMedia(mediaId),
        reply: {
          text,
          withUndo: async (body, batchId) => {
            lastBatch.set(to, batchId);
            // Reply buttons allow 1024 characters of text; longer lists go as plain text + "reply undo".
            if (body.length > 1000) return text(`${body}\n\nReply "undo" to remove these matches.`);
            return graph({
              to, type: 'interactive', context: { message_id: m.id },
              interactive: {
                type: 'button',
                body: { text: body },
                action: { buttons: [{ type: 'reply', reply: { id: `undo:${batchId}`, title: '↩️ Undo' } }] },
              },
            }).catch(() => text(`${body}\n\nReply "undo" to remove these matches.`));
          },
        },
      });
    }
  }));

  return r;
}
