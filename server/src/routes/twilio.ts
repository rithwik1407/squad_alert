import { Router, type Request } from 'express';
import { ah } from '../middleware/handlers.js';
import { config } from '../config.js';
import type { QueueLike } from '../scheduler/queue.js';
import { downloadTwilioMedia, twilioReady, twilioSend, twilioSignatureOk } from '../notifications/twilioWhatsApp.js';
import { telegramApi } from '../notifications/telegram.js';
import { firstTime, handleSchedulePhoto, handleUndo, userByWhatsApp } from '../lib/botSchedule.js';
import { helpText, parseCommand, runCommand } from '../lib/botCommands.js';
import { wizardAction, wizardText, type Screen } from '../lib/scheduleWizard.js';
import { User } from '../models/index.js';

/**
 * WhatsApp through Twilio's test number (TWILIO_WHATSAPP_FROM, e.g. +1 737 250 8034): messages people send it after "join <code>".
 * Same bot as the Telegram one and Meta's WhatsApp: schedule photos with the details + squad steps, joining,
 * in / out, matches, room ID. The Sandbox has no buttons, so each screen's choices are numbered and the
 * person replies with the number.
 *
 * In Twilio: Messaging > Try it out > WhatsApp Sandbox settings:
 *   When a message comes in   https://<render-service>.onrender.com/api/whatsapp/twilio   (HTTP POST)
 *   Status callback URL       https://<render-service>.onrender.com/api/whatsapp/twilio/status
 */

/** The numbered choices last shown to each number: reply "3" = the 3rd choice. */
const menus = new Map<string, string[]>();

/** A wizard screen as text with numbered choices (links written out). */
export function numberedScreen(screen: Screen): { text: string; choices: string[] } {
  const taps = screen.buttons.flat().filter((b) => b.data);
  const links = screen.buttons.flat().filter((b) => b.url);
  const lines = [screen.text];
  if (taps.length) {
    lines.push('', 'Reply with a number:');
    taps.forEach((b, i) => lines.push(`${i + 1} · ${b.label}`));
  }
  for (const l of links) lines.push('', `${l.label}: ${l.url}`);
  return { text: lines.join('\n'), choices: taps.map((b) => b.data!) };
}

/** A reply that is just a menu number. */
export const menuPick = (text: string, choices: string[] | undefined) => {
  const n = /^\s*(\d{1,2})\s*$/.exec(text)?.[1];
  return n && choices && choices[Number(n) - 1] ? choices[Number(n) - 1] : null;
};

/** Players whose 3 Sandbox days ran out: told once a day on Telegram how to re-join. */
const rejoinToldAt = new Map<string, number>();

async function tellToRejoin(number: string) {
  const last = rejoinToldAt.get(number) ?? 0;
  if (Date.now() - last < 12 * 3600_000) return;
  rejoinToldAt.set(number, Date.now());
  const users = await User.find({ whatsappNumber: number, telegramChatId: { $nin: [null, ''] } }).select('telegramChatId ign').lean();
  const chats = [...new Set(users.map((u) => u.telegramChatId!))];
  const join = config.twilio.joinCode || 'join <code from the captain>';
  const sender = config.twilio.from.replace(/^whatsapp:/, '');
  console.log(`[twilio] …${number.slice(-4)} has not joined the WhatsApp Sandbox in the last 3 days`);
  await Promise.all(chats.map((chat) => telegramApi('sendMessage', {
    chat_id: chat,
    text: `📵 SquadSync can't reach you on WhatsApp: the 3-day WhatsApp link ran out.\n\nOpen WhatsApp and send\n${join}\nto ${sender} to get WhatsApp alerts again. (Alerts still come here meanwhile.)`,
  }).catch(() => undefined)));
}

const fields = (req: Request) => req.body as Record<string, string>;

/** Full public URL Twilio called, for the signature check. */
function calledUrl(req: Request) {
  const base = config.twilio.publicUrl || `${req.get('x-forwarded-proto') ?? req.protocol}://${req.get('host')}`;
  return `${base}${req.originalUrl}`;
}

export function twilioRouter(getQueue: () => QueueLike) {
  const r = Router();

  /** Only accept calls Twilio signed with our auth token. */
  const signed = (req: Request) => twilioSignatureOk(calledUrl(req), fields(req), req.get('x-twilio-signature'));

  r.post('/status', (req, res) => {
    if (!twilioReady() || !signed(req)) return res.sendStatus(403);
    res.sendStatus(204);
    const f = fields(req);
    if (f.MessageStatus === 'failed' || f.MessageStatus === 'undelivered') {
      const number = (f.To ?? '').replace(/\D/g, '');
      // 63015: not in the Sandbox (3 days ran out). 63016 is only the extra text outside the chat window: expected.
      if (f.ErrorCode === '63015') void tellToRejoin(number);
      else if (f.ErrorCode !== '63016') console.warn(`[twilio] message to …${number.slice(-4)} ${f.MessageStatus}: ${f.ErrorCode ?? ''} ${f.ErrorMessage ?? ''}`.trim());
    }
  });

  r.post('/', ah(async (req, res) => {
    if (!twilioReady()) return res.sendStatus(404);
    if (!signed(req)) return res.sendStatus(403);
    // Answer Twilio right away (empty TwiML); replies are sent through the API as they are ready.
    res.type('text/xml').send('<Response></Response>');

    const f = fields(req);
    const to = (f.From ?? '').replace(/\D/g, '');
    if (!to || !firstTime(`tw:${f.MessageSid}`)) return;
    const said = (f.ButtonPayload || f.Body || '').trim();
    console.log(`[twilio] webhook: ${Number(f.NumMedia) > 0 ? 'photo' : 'text'} from …${to.slice(-4)}`);

    const text = (body: string) => twilioSend({ to, body }).catch((e) => console.error('[twilio] reply failed:', (e as Error).message));
    const sendScreen = async (screen: Screen) => {
      const { text: body, choices } = numberedScreen(screen);
      if (choices.length) menus.set(to, choices); else menus.delete(to);
      await text(body);
    };

    // A photo: the schedule steps (captain account).
    if (Number(f.NumMedia) > 0 && /^image\//.test(f.MediaContentType0 ?? '')) {
      await handleSchedulePhoto({
        queue: getQueue(),
        user: await userByWhatsApp(to),
        channel: 'whatsapp',
        chatId: to,
        getImage: () => downloadTwilioMedia(f.MediaUrl0, f.MediaContentType0),
        reply: { text, screen: (screen) => sendScreen(screen) },
      });
      return;
    }
    if (!said || /^join\s+\S+/i.test(said)) return; // "join <code>" is handled by Twilio itself

    // Typed answer for a schedule photo (date, name or slot) comes before menu numbers ("12" can be a slot).
    const captain = await userByWhatsApp(to);
    const wiz = await wizardText(captain, to, said).catch(() => null);
    if (wiz) { await sendScreen(wiz.toast ? { ...wiz.screen, text: `⚠️ ${wiz.toast}\n\n${wiz.screen.text}` } : wiz.screen); return; }

    // A menu number = tapping that button.
    const tap = menuPick(said, menus.get(to));
    if (tap?.startsWith('undo:')) { menus.delete(to); await text(await handleUndo(getQueue(), captain, tap.slice(5))); return; }
    const wz = tap ? /^w:([a-f0-9]{24}):(\w+)(?::(\d+))?$/.exec(tap) : null;
    if (wz) {
      const { screen, toast } = await wizardAction(getQueue(), captain, wz[1], wz[2], wz[3])
        .catch((e) => ({ screen: undefined, toast: `⚠️ ${(e as Error).message}` }));
      if (screen) await sendScreen(screen); else if (toast) await text(toast);
      return;
    }
    if (/^\s*undo\s*$/i.test(said)) {
      const undo = menus.get(to)?.find((d) => d.startsWith('undo:'));
      await text(undo ? await handleUndo(getQueue(), captain, undo.slice(5)) : 'Nothing to undo.');
      return;
    }

    // Chat commands. Room ID is a captain action; joining, in / out and matches are the player's.
    const cmd = parseCommand(said);
    const actor = cmd && cmd.kind !== 'room' && cmd.kind !== 'help' ? await userByWhatsApp(to, 'player') : captain;
    await text(cmd ? await runCommand(getQueue(), actor, cmd, 'whatsapp').catch((e) => `⚠️ ${(e as Error).message}`) : helpText(captain));
  }));

  return r;
}
