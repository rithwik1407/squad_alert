import { Router, type Request, type Response } from 'express';
import { ah } from '../middleware/handlers.js';
import { User } from '../models/index.js';
import { config } from '../config.js';
import { fetchRetry } from '../lib/network.js';
import { bgmiButton, botToken, currentBot, telegramApi, withBot } from '../notifications/telegram.js';
import { markJoining } from '../lib/availability.js';
import { Match } from '../models/index.js';
import { respondToInvite } from '../lib/invites.js';
import { answerChallenge, begunText, doneKeyboard, doneText } from '../lib/challenges.js';
import { challengeByKey } from '../lib/challengeCatalog.js';
import { ChallengeRun } from '../models/index.js';
import type { QueueLike } from '../scheduler/queue.js';
import { firstTime, handleSchedulePhoto, handleUndo, refuseReason, userByTelegram } from '../lib/botSchedule.js';
import { askPhotoKind, photoAction, photoText } from '../lib/botPhotos.js';
import { helpText, parseCommand, runCommand } from '../lib/botCommands.js';
import { setDraftMessage, wizardAction, wizardText, type Screen } from '../lib/scheduleWizard.js';

/**
 * Telegram webhook. Set it once with:
 *   curl "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook?url=$API_URL/api/telegram/webhook&secret_token=$TELEGRAM_WEBHOOK_SECRET"
 * A user taps the deep link from Settings, Telegram sends "/start <token>", and we store their chat id.
 */
export const telegramRouter = Router();

let getQueue: () => QueueLike = () => { throw new Error('Alert queue is not ready yet'); };
/** The router, with the alert queue it needs for matches added from schedule photos. */
export function telegramRouterWith(queue: () => QueueLike) {
  getQueue = queue;
  return telegramRouter;
}

type TgPhoto = { file_id: string; file_size?: number; width?: number };
type TgMessage = {
  message_id: number; chat: { id: number }; from?: { id: number };
  photo?: TgPhoto[]; document?: { file_id: string; mime_type?: string; file_size?: number };
};

/** The schedule image in a message: a photo (largest size) or an image sent as a file. */
export function tgImageOf(msg: TgMessage | undefined): { fileId: string; mime: string } | null {
  if (!msg) return null;
  if (msg.photo?.length) return { fileId: msg.photo[msg.photo.length - 1].file_id, mime: 'image/jpeg' };
  const d = msg.document;
  if (d && /^image\/(jpeg|png|webp)$/.test(d.mime_type ?? '')) return { fileId: d.file_id, mime: d.mime_type! };
  return null;
}

/** Download a Telegram file as a data URL. */
async function tgDownload(fileId: string, mime: string): Promise<string> {
  const info = (await telegramApi('getFile', { file_id: fileId })) as { result?: { file_path?: string } };
  const path = info.result?.file_path;
  if (!path) throw new Error('Telegram did not give the photo. Send it again.');
  const res = await fetchRetry(`https://api.telegram.org/file/bot${botToken()}/${path}`, { timeoutMs: 20_000 });
  if (!res.ok) throw new Error(`Could not download the photo (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 6_000_000) throw new Error('That photo is too big. Send a screenshot instead.');
  return `data:${mime};base64,${buf.toString('base64')}`;
}

/** Telegram call with one retry: Render's network sometimes drops the first request ("fetch failed"). */
async function tg(method: string, body: unknown) {
  try {
    return await telegramApi(method, body);
  } catch (e) {
    const msg = (e as Error).message ?? '';
    const flood = /retry after|Too Many Requests/i.test(msg);
    if (!/fetch failed|timeout|aborted|ECONNRESET|ETIMEDOUT|socket/i.test(msg) && !flood) throw e;
    await new Promise((r) => setTimeout(r, flood ? 3000 : 1500));
    return telegramApi(method, body);
  }
}

/** A wizard screen as a Telegram inline keyboard. */
export function tgKeyboard(screen: Screen) {
  return {
    inline_keyboard: screen.buttons.map((row) => row.map((b) => (b.url ? { text: b.label, url: b.url } : { text: b.label, callback_data: b.data! }))),
  };
}

/** Send a wizard screen; returns the Telegram message id. */
async function sendScreen(chatId: number | string, screen: Screen, replyTo?: number): Promise<number | null> {
  const res = (await tg('sendMessage', {
    chat_id: chatId, text: screen.text.slice(0, 4000), disable_web_page_preview: true,
    ...(replyTo ? { reply_to_message_id: replyTo, allow_sending_without_reply: true } : {}),
    reply_markup: tgKeyboard(screen),
  }).catch((e) => { console.error('[telegram] reply failed:', (e as Error).message); return null; })) as { result?: { message_id?: number } } | null;
  return res?.result?.message_id ?? null;
}

/** Take the buttons off an older wizard message so only the newest one can be tapped. */
const clearButtons = (chatId: number | string, messageId: number | null) => messageId
  ? tg('editMessageReplyMarkup', { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } }).catch(() => {})
  : Promise.resolve();

/** Run the schedule steps for a photo (lib/scheduleWizard.ts). */
async function runSchedule(chatId: number, replyTo: number | undefined, user: Awaited<ReturnType<typeof userByTelegram>>, getImage: () => Promise<string>) {
  await handleSchedulePhoto({
    queue: getQueue(),
    user,
    channel: 'telegram',
    chatId: String(chatId),
    getImage,
    reply: {
      text: (body) => tg('sendMessage', {
        chat_id: chatId, text: body, disable_web_page_preview: true,
        ...(replyTo ? { reply_to_message_id: replyTo, allow_sending_without_reply: true } : {}),
      }).catch((e) => console.error('[telegram] reply failed:', (e as Error).message)),
      screen: async (screen, draftId) => setDraftMessage(draftId, await sendScreen(chatId, screen, replyTo)),
    },
  });
}

/** A photo from the captain: ask whether it is a schedule or match results (lib/botPhotos.ts). */
async function onPhoto(msg: TgMessage, image: { fileId: string; mime: string }) {
  if (!firstTime(`tg:${msg.chat.id}:${msg.message_id}`)) return;
  const chatId = msg.chat.id;
  const user = await userByTelegram(msg.from?.id ?? chatId);
  const refused = refuseReason(user, 'telegram');
  if (refused) {
    await tg('sendMessage', { chat_id: chatId, text: refused.replace('add matches by sending a schedule photo', 'send schedule or results photos'), reply_to_message_id: msg.message_id, allow_sending_without_reply: true }).catch(() => {});
    return;
  }
  await sendScreen(chatId, askPhotoKind(user!, String(chatId), () => tgDownload(image.fileId, image.mime)), msg.message_id);
}

/** Show a photo-step outcome: edit the tapped message (or send a new one), and run schedule / save steps. */
async function showPhotoOutcome(chatId: number, messageId: number | null, outcome: Awaited<ReturnType<typeof photoAction>>, user: Awaited<ReturnType<typeof userByTelegram>>) {
  const put = async (screen: Screen) => {
    if (messageId) {
      await tg('editMessageText', { chat_id: chatId, message_id: messageId, text: screen.text.slice(0, 4000), disable_web_page_preview: true, reply_markup: tgKeyboard(screen) })
        .catch((e) => { if (!/not modified/i.test((e as Error).message)) console.error('[telegram] could not update the photo message:', (e as Error).message); });
    } else {
      await sendScreen(chatId, screen);
    }
  };
  if (outcome.kind === 'screen') await put(outcome.screen);
  else if (outcome.kind === 'toast' && !messageId) await tg('sendMessage', { chat_id: chatId, text: `⚠️ ${outcome.toast}` }).catch(() => {});
  else if (outcome.kind === 'schedule') {
    await put({ text: '📅 Schedule photo', buttons: [] });
    await runSchedule(chatId, undefined, user, outcome.getImage);
  } else if (outcome.kind === 'save') {
    await put(outcome.reading);
    const done = await outcome.save();
    // A new message, so the captain gets a notification when reading finishes.
    await sendScreen(chatId, done);
  }
}

/** A tap on a wizard button: update the same message in place. */
async function onWizardButton(cb: { id: string; from?: { id?: number }; message?: { message_id?: number; chat: { id: number } } }, draftId: string, action: string, arg?: string) {
  const who = await userByTelegram(cb.from?.id ?? cb.message?.chat?.id ?? '');
  const { screen, toast } = await wizardAction(getQueue(), who, draftId, action, arg)
    .catch((e) => ({ screen: undefined, toast: `⚠️ ${(e as Error).message}`.slice(0, 190) }));
  // A ⚠️ heads-up (e.g. picking a player who said not available) is a pop-up the captain has to dismiss.
  await tg('answerCallbackQuery', { callback_query_id: cb.id, ...(toast ? { text: toast.slice(0, 190), show_alert: toast.startsWith('⚠️') && Boolean(screen) } : {}) }).catch(() => {});
  if (!screen || !cb.message?.message_id) return;
  await tg('editMessageText', {
    chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: screen.text.slice(0, 4000),
    disable_web_page_preview: true, reply_markup: tgKeyboard(screen),
  }).catch((e) => {
    // "message is not modified" is harmless (same screen tapped twice).
    if (!/not modified/i.test((e as Error).message)) console.error('[telegram] could not update the schedule message:', (e as Error).message);
  });
  await setDraftMessage(draftId, cb.message.message_id);
}

/**
 * Send the SquadSync alert sound so the player can set it as this chat's notification sound
 * (Telegram: long-press → Save for notifications; then chat → Notifications → Sound).
 */
async function sendAlertSound(chatId: number | string) {
  const url = new URL('/sounds/squadsync-alert.mp3', config.clientUrl).toString();
  if (!url.startsWith('https://')) return;
  await telegramApi('sendAudio', {
    chat_id: chatId,
    audio: url,
    title: 'squadsync-alert',
    performer: 'SquadSync',
    caption: '🔊 Make match alerts loud and different: long-press this sound → "Save for notifications". Then tap this chat\'s name → Notifications → Sound → squadsync-alert.',
  }).catch((e) => console.error('[telegram] could not send alert sound:', (e as Error).message));
}

const secretOk = (req: Request) => !config.telegram.webhookSecret || req.get('x-telegram-bot-api-secret-token') === config.telegram.webhookSecret;

telegramRouter.post('/webhook', ah(async (req, res) => {
  if (!secretOk(req)) return res.sendStatus(401);
  await handleUpdate(req, res);
}));

/** The player bot (TELEGRAM_PLAYER_BOT_TOKEN): same handling, replies go out through that bot, sender = player account. */
telegramRouter.post('/player-webhook', ah(async (req, res) => {
  if (!config.telegram.playerBotToken) return res.sendStatus(404);
  if (!secretOk(req)) return res.sendStatus(401);
  await withBot('player', () => handleUpdate(req, res));
}));

async function handleUpdate(req: Request, res: Response) {
  // Inline "I'm joining" button under a match alert.
  const cb = req.body?.callback_query;
  if (cb) {
    res.sendStatus(200);
    // Photo: schedule or results → match → position.
    const ph = String(cb.data ?? '').match(/^ph:([a-f0-9]{8}):(\w)(?::(\d+))?$/);
    if (ph) {
      const who = await userByTelegram(cb.from?.id ?? cb.message?.chat?.id ?? '');
      const outcome = await photoAction(getQueue(), who, ph[1], ph[2], ph[3] !== undefined ? Number(ph[3]) : undefined)
        .catch((e) => ({ kind: 'toast' as const, toast: `⚠️ ${(e as Error).message}` }));
      await tg('answerCallbackQuery', { callback_query_id: cb.id, ...(outcome.kind === 'toast' ? { text: outcome.toast.slice(0, 190) } : {}) }).catch(() => {});
      if (cb.message?.chat?.id) await showPhotoOutcome(cb.message.chat.id, cb.message.message_id ?? null, outcome, who);
      return;
    }
    // Schedule photo steps: details, squad, confirm.
    const wz = String(cb.data ?? '').match(/^w:([a-f0-9]{24}):(\w+)(?::(\d+))?$/);
    if (wz) { await onWizardButton(cb, wz[1], wz[2], wz[3]); return; }
    // Undo under a "matches added from your photo" reply.
    const undo = String(cb.data ?? '').match(/^undo:([0-9a-f-]{36})$/);
    if (undo) {
      const who = await userByTelegram(cb.from?.id ?? cb.message?.chat?.id);
      const text = await handleUndo(getQueue(), who, undo[1]);
      await telegramApi('answerCallbackQuery', { callback_query_id: cb.id, text }).catch(() => {});
      if (cb.message?.message_id) {
        await telegramApi('editMessageText', {
          chat_id: cb.message.chat.id, message_id: cb.message.message_id,
          text: `${cb.message.text ?? ''}\n\n${text}`, reply_markup: { inline_keyboard: [] }, disable_web_page_preview: true,
        }).catch(() => {});
      }
      return;
    }
    // I'm in / I'm out under a classic-match invite.
    const ci = String(cb.data ?? '').match(/^ci:([a-f0-9]{24}):(in|out)$/);
    if (ci) {
      const who = await userByTelegram(cb.from?.id ?? cb.message?.chat?.id ?? '', 'player');
      const invite = who ? await respondToInvite(ci[1], String(who._id), ci[2] as 'in' | 'out', 'telegram') : null;
      const answer = !who ? 'This Telegram is not linked to SquadSync. Link it in Settings.'
        : !invite ? 'That invite has expired or was not for you.'
        : ci[2] === 'in' ? "You're in ✅" : "You're out ❌";
      await telegramApi('answerCallbackQuery', { callback_query_id: cb.id, text: answer }).catch(() => {});
      // Show the answer under the invite so the chat reads clearly.
      if (invite && cb.message?.message_id) {
        const base: string = cb.message.text ?? '';
        await telegramApi('editMessageText', {
          chat_id: cb.message.chat.id, message_id: cb.message.message_id,
          text: `${base.split('\n\nYour answer:')[0]}\n\nYour answer: ${ci[2] === 'in' ? "I'm in ✅" : "I'm out ❌"}`,
          // Keep I'm in / I'm out (to change the answer); once in, add Open BGMI.
          reply_markup: { inline_keyboard: [
            ...((cb.message.reply_markup?.inline_keyboard ?? []) as { url?: string }[][]).filter((row) => !row.some((b) => b.url?.includes('/bgmi'))),
            ...(ci[2] === 'in' && bgmiButton().length ? [bgmiButton()] : []),
          ] },
        }).catch(() => {});
      }
      return;
    }
    // After-match challenge check: "Did the match begin?" then "Was the challenge completed?".
    const chk = String(cb.data ?? '').match(/^ch([bd]):([a-f0-9]{24}):([yn])$/);
    if (chk) {
      await handleChallengeButton(cb, chk[1] === 'b' ? 'begun' : 'done', chk[2], chk[3] === 'y');
      return;
    }
    const m = String(cb.data ?? '').match(/^join:([a-f0-9]{24})$/);
    const user = m ? await userByTelegram(cb.from?.id ?? cb.message?.chat?.id ?? '', 'player') : null;
    let text = 'Could not record that. Open SquadSync instead.';
    if (m && user && (await markJoining(m[1], String(user._id), 'telegram'))) {
      const match = await Match.findById(m[1]).lean();
      text = `Got it, ${user.ign}. Captain knows you're joining${match ? ` ${match.title}` : ''}.`;
    }
    await telegramApi('answerCallbackQuery', { callback_query_id: cb.id, text }).catch(() => {});
    return;
  }

  const msg = req.body?.message;
  const text: string = msg?.text ?? '';
  const chatId = msg?.chat?.id;
  res.sendStatus(200); // always ack fast so Telegram does not retry

  if (!chatId) return;
  // A schedule photo (or image file) from the captain adds its matches.
  const image = tgImageOf(msg);
  if (image) { await onPhoto(msg, image); return; }
  // "/start <code>" from the deep link, "/start@Bot <code>", or the code pasted on its own.
  const m = text.trim().match(/^(?:\/start(?:@\w+)?\s+)?([a-f0-9]{32})$/i);
  if (m) {
    const user = await User.findOneAndUpdate(
      { telegramLinkToken: m[1].toLowerCase() },
      // Remember which bot they linked with: its messages to them go through the same bot.
      { $set: { telegramChatId: String(chatId), telegramLinkToken: null, telegramBot: currentBot() } },
      { new: true },
    );
    const reply = user
      ? `✅ Linked to SquadSync as ${user.ign}. You'll get match alerts here when push isn't available.`
      : '⚠️ That link has expired. Open SquadSync → Settings → Link Telegram again.';
    await telegramApi('sendMessage', { chat_id: chatId, text: reply }).catch(() => {});
    if (user) await sendAlertSound(chatId);
  } else if (/^\/sound(@\w+)?$/i.test(text.trim())) {
    await sendAlertSound(chatId);
  } else if (text.startsWith('/start')) {
    const who = await userByTelegram(msg.from?.id ?? chatId);
    await telegramApi('sendMessage', {
      chat_id: chatId,
      text: who ? helpText(who) : 'Hi! Open SquadSync → Settings → Link Telegram, then send me the code shown there to connect this chat.',
    }).catch(() => {});
  } else if (text.trim()) {
    // Chat commands: joining, in / out, matches, and for the captain the room ID (see lib/botCommands.ts).
    const cmd = parseCommand(text);
    const isPrivate = msg.chat?.type === 'private';
    if (!cmd && !isPrivate) return; // don't answer every message in a group
    if (!firstTime(`tg:${chatId}:${msg.message_id}`)) return;
    const who = await userByTelegram(msg.from?.id ?? chatId);
    // Typed position for a results photo.
    const typed = photoText(getQueue(), who, String(chatId), text);
    if (typed) { await showPhotoOutcome(chatId, null, typed, who); return; }
    // Typed answer for a schedule photo (date, name or slot).
    const wiz = await wizardText(who, String(chatId), text).catch(() => null);
    if (wiz) {
      await clearButtons(chatId, wiz.messageId);
      const id = await sendScreen(chatId, wiz.toast ? { ...wiz.screen, text: `⚠️ ${wiz.toast}\n\n${wiz.screen.text}` } : wiz.screen, msg.message_id);
      await setDraftMessage(wiz.draftId, id);
      return;
    }
    // Room ID is a captain action; joining, in / out and matches are the player's.
    const actor = cmd && cmd.kind !== 'room' && cmd.kind !== 'help' ? await userByTelegram(msg.from?.id ?? chatId, 'player') : who;
    const reply = cmd
      ? await runCommand(getQueue(), actor, cmd, 'telegram').catch((e) => `⚠️ ${(e as Error).message}`)
      : helpText(who);
    await tg('sendMessage', { chat_id: chatId, text: reply, reply_to_message_id: msg.message_id, allow_sending_without_reply: true, disable_web_page_preview: true }).catch(() => {});
  }
}

type Callback = { id: string; from?: { id?: number }; message?: { message_id?: number; chat: { id: number } } };

async function handleChallengeButton(cb: Callback, step: 'begun' | 'done', runId: string, yes: boolean) {
  const reply = (text: string) => telegramApi('answerCallbackQuery', { callback_query_id: cb.id, text }).catch(() => {});
  const edit = (text: string, keyboard?: unknown) => cb.message?.message_id
    ? telegramApi('editMessageText', {
        chat_id: cb.message.chat.id, message_id: cb.message.message_id, text, parse_mode: 'HTML',
        reply_markup: keyboard ?? { inline_keyboard: [] },
      }).catch(() => {})
    : Promise.resolve();
  const who = await userByTelegram(cb.from?.id ?? cb.message?.chat?.id ?? '', 'player');
  if (!who) return reply('This Telegram is not linked to SquadSync. Link it in Settings.');
  const run = await answerChallenge(runId, String(who._id), step, yes);
  const c = challengeByKey((run ?? (await ChallengeRun.findById(runId).lean()))?.challengeKey);
  if (!run) {
    // A teammate answered first: show where the check is now.
    const cur = await ChallengeRun.findById(runId).lean();
    if (cur?.status === 'begun' && c && cur.playerIds.some((p) => String(p) === String(who._id))) {
      await edit(doneText(c), doneKeyboard(runId));
      return reply('A teammate said the match began.');
    }
    await edit(c ? `${begunText(c).split('\n\n')[0]}\n\nAlready answered${cur ? `: ${statusLine(cur.status)}` : ''}.` : 'This check is closed.');
    return reply('This check was already answered.');
  }
  if (!c) return reply('Saved.');
  if (run.status === 'begun') {
    await edit(doneText(c), doneKeyboard(runId));
    return reply('Nice. Now: was the challenge completed?');
  }
  await edit(`${begunText(c).split('\n\n')[0]}\n\n${statusLine(run.status, c.badge)}`);
  return reply(run.status === 'completed' ? `🏅 ${c.badge.name} badge earned!` : 'Saved. Next time!');
}

function statusLine(status: string, badge?: { name: string; emoji: string }) {
  if (status === 'completed') return badge ? `🏅 Completed! Badge earned: ${badge.emoji} ${badge.name}` : '🏅 Completed!';
  if (status === 'failed') return '😤 Not completed this time.';
  if (status === 'not_played') return "❌ The match didn't happen.";
  if (status === 'expired') return 'Closed without an answer.';
  return status;
}
