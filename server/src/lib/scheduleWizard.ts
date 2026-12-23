import { Types } from 'mongoose';
import { DayAvailability, timeRange, Match, ScheduleDraft, Squad, SQUAD_SIZE, Team, User, MAP_TBD, type DayChoice, type ScheduleDraftDoc } from '../models/index.js';
import { enqueueImmediate, type QueueLike } from '../scheduler/queue.js';
import { config } from '../config.js';
import { createMatchBatch, planFromSchedule, type NewMatch } from './scheduleImport.js';
import { parseScheduleDate, todayIST, type ParsedSchedule } from './schedule.js';
import { touchTeam } from './liveSync.js';
import { formatTimeIST } from './time.js';

/**
 * The chat version of the app's "Add several matches from an image" form. The captain sends a schedule photo to
 * the Telegram bot or WhatsApp; we read it and then, step by step in the chat:
 *   1. review: check name, type, date, alert time and slot (buttons, or type a new value), or open it in the app
 *   2. squad:  tap 4 players
 *   3. done:   the matches are created with that squad, the picked players are told, and every app updates
 * Screens are channel-neutral: Telegram shows buttons as an inline keyboard, WhatsApp as reply buttons or a list.
 * Button data is `w:<draftId>:<action>[:<arg>]` (fits Telegram's 64-byte limit).
 */

export interface Button { label: string; data?: string; url?: string }
export interface Screen { text: string; buttons: Button[][] }
type Captain = { _id: unknown; role: string; teamId?: unknown };

const ALERT_STEPS = [1, 2, 3, 5, 10];
const btn = (label: string, id: string, action: string, arg?: string | number): Button =>
  ({ label, data: `w:${id}:${action}${arg !== undefined ? `:${arg}` : ''}` });

/** The app page that opens this draft in the bulk form, or null when the app has no https address (local dev). */
export function appDraftUrl(id: string) {
  const url = new URL(`/matches/bulk?draft=${id}`, config.clientUrl).toString();
  return url.startsWith('https://') ? url : null;
}

const dayLabel = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' })
  .format(new Date(`${iso}T12:00:00+05:30`));

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00+05:30`) + n * 864e5 + 330 * 60_000).toISOString().slice(0, 10);

/** The schedule with the captain's changes applied. */
export function effectiveSchedule(d: Pick<ScheduleDraftAttrsLike, 'schedule' | 'name' | 'type' | 'date'>): ParsedSchedule {
  const s = d.schedule as ParsedSchedule;
  return { ...s, name: d.name || s.name, type: (d.type as ParsedSchedule['type']) || s.type, date: d.date || s.date };
}
type ScheduleDraftAttrsLike = { schedule: unknown; name: string; type: string; date: string; notifyOffsetMin: number };

/** The matches this draft will create. */
export function draftPlan(d: ScheduleDraftAttrsLike): NewMatch[] {
  return planFromSchedule(effectiveSchedule(d), d.notifyOffsetMin);
}

/**
 * A date read from the image that has already gone (organisers' bots print the post date, often in another
 * format) is moved to today so the matches aren't skipped as past. The captain sees the note and can change it.
 */
export function startDate(s: ParsedSchedule, now = new Date()): { date: string; note: string } {
  const today = todayIST(now);
  if (s.date < today) return { date: today, note: s.dateNote || s.date };
  return { date: s.date, note: s.dateNote };
}

/** Date typed by the captain: "today", "tomorrow", "12/12", "12 Dec", "2026-12-12". */
export function parseTypedDate(raw: string, now = new Date()): string | null {
  const t = raw.trim().toLowerCase();
  const today = todayIST(now);
  if (/^(today|tonight|aaj)$/.test(t)) return today;
  if (/^(tomorrow|tmrw|tmr|kal)$/.test(t)) return addDays(today, 1);
  const { date, note } = parseScheduleDate(raw, now);
  if (note || (date === today && !/\d/.test(t))) return null;
  return date;
}

// ---------- screens ----------

export function reviewScreen(d: ScheduleDraftDoc): Screen {
  const id = String(d._id);
  const plan = draftPlan(d);
  const now = Date.now();
  const lines = [
    '📋 Schedule from your photo. Check the details:',
    '',
    `🏷 Name: ${d.name}`,
    `🎮 Type: ${d.type === 'tournament' ? 'Tournament' : 'Scrim'}`,
    `📅 Date: ${dayLabel(d.date)}${d.dateNote ? ` (image said "${d.dateNote}")` : ''}`,
    `⏰ Alert: ${d.notifyOffsetMin} min before IDP`,
    `#️⃣ Slot: ${d.slot || 'not set'}`,
    '',
    `Matches (IDP time):`,
    ...plan.map((p) => {
      const istDay = new Date(p.startAt.getTime() + 330 * 60_000).toISOString().slice(0, 10);
      const past = p.startAt.getTime() <= now;
      return `• ${p.title.replace(/^.* (M\d+)$/, '$1')} ${formatTimeIST(p.startAt)}${istDay !== d.date ? ' (after midnight)' : ''}${p.map !== MAP_TBD ? ` · ${p.map}` : ''}${past ? ' ⚠️ passed, will be skipped' : ''}`;
    }),
    '',
    'Change anything with the buttons, or type it. Then tap Next to pick the squad.',
  ];
  const url = appDraftUrl(id);
  return {
    text: lines.join('\n'),
    buttons: [
      [btn('📅 Today', id, 'dt', 0), btn('📅 Tomorrow', id, 'dt', 1), btn('📅 Other date', id, 'date')],
      [btn('🏷 Name', id, 'name'), btn(d.type === 'tournament' ? '🎮 → Scrim' : '🎮 → Tournament', id, 'type')],
      [btn(`⏰ Alert ${d.notifyOffsetMin} min`, id, 'alert'), btn('#️⃣ Slot', id, 'slot')],
      [btn('✅ Next: pick squad', id, 'next')],
      [...(url ? [{ label: '🖥 Edit in app', url }] : []), btn('❌ Cancel', id, 'cancel')],
    ],
  };
}

type Member = { id: string; label: string; avail?: DayChoice | null; note?: string };

const AVAIL_TAG: Record<DayChoice, string> = { full: '🔥', eg: '🕘 EG', late: '🌙 late', maybe: '🤔 maybe', off: '❌ not available' };

/** The team's players, with their daily scrim availability for `date` when given (YYYY-MM-DD, IST). */
export async function teamMembers(teamId: unknown, date?: string): Promise<Member[]> {
  const team = await Team.findById(teamId).lean();
  const ids = (team?.memberIds ?? []).map(String);
  const [users, avail] = await Promise.all([
    User.find({ _id: { $in: ids } }).select('ign name').lean(),
    date ? DayAvailability.find({ teamId, date, userId: { $in: ids } }).select('userId choice note from to').lean() : Promise.resolve([]),
  ]);
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const av = new Map(avail.map((a) => [String(a.userId), a]));
  return ids.filter((x) => byId.has(x)).map((x) => ({
    id: x, label: byId.get(x)!.ign || byId.get(x)!.name || 'Player',
    avail: av.get(x)?.choice ?? null, note: timeRange(av.get(x)?.from, av.get(x)?.to) || (av.get(x)?.note ?? ''),
  }));
}

export function squadScreen(d: ScheduleDraftDoc, members: Member[]): Screen {
  const id = String(d._id);
  const picked = new Set(d.squadIds.map(String));
  const plan = draftPlan(d).filter((p) => p.startAt.getTime() > Date.now());
  const rows: Button[][] = members.map((m, i) => [btn(`${picked.has(m.id) ? '✅' : '⬜'} ${m.label}${m.avail ? ` · ${AVAIL_TAG[m.avail]}` : ''}${m.avail && m.avail !== 'off' && m.note ? ` ${m.note}` : ''}`.slice(0, 60), id, 'p', i)]);
  const out = members.filter((m) => m.avail === 'off');
  return {
    text: [
      `👥 Pick up to ${SQUAD_SIZE} players for ${d.name}`,
      `${plan.length} match${plan.length === 1 ? '' : 'es'} on ${dayLabel(d.date)} · ${picked.size}/${SQUAD_SIZE} picked`,
      '',
      'Tap players to pick or unpick them. 2 or 3 is fine if you play short. The same squad plays every match; you can change it per match in the app.',
      ...(out.length ? ['', `❌ Not available ${dayLabel(d.date)}: ${out.map((m) => `${m.label}${m.note ? ` ("${m.note}")` : ''}`).join(', ')}. You can still pick them.`] : []),
    ].join('\n'),
    buttons: [
      ...rows,
      [btn('⬅️ Back', id, 'back'), btn(`✅ Confirm (${picked.size}/${SQUAD_SIZE})`, id, 'ok')],
      [btn('⏭ Skip, pick in app later', id, 'skip')],
    ],
  };
}

function promptScreen(d: ScheduleDraftDoc): Screen {
  const id = String(d._id);
  if (d.awaiting === 'date') {
    return { text: '📅 Type the match date, e.g. 12/12, 13 Dec or tomorrow.', buttons: [[btn('📅 Today', id, 'dt', 0), btn('📅 Tomorrow', id, 'dt', 1)], [btn('⬅️ Back', id, 'back')]] };
  }
  if (d.awaiting === 'name') {
    return {
      text: `🏷 Type the scrim or tournament name${d.nameOptions.length ? ', or pick one you used before' : ''}.`,
      buttons: [...d.nameOptions.map((n, i) => [btn(n.slice(0, 40), id, 'nm', i)]), [btn('⬅️ Back', id, 'back')]],
    };
  }
  return { text: '#️⃣ Type the slot number, e.g. 12.', buttons: [[btn('No slot', id, 'sl'), btn('⬅️ Back', id, 'back')]] };
}

function doneScreen(d: ScheduleDraftDoc, created: { startAt: Date; title: string; map: string }[], squadNames: string[]): Screen {
  const url = appDraftUrl(String(d._id))?.replace(/\/matches\/bulk\?draft=.*/, '/matches');
  const lines = [
    `✅ Scheduled ${created.length} match${created.length === 1 ? '' : 'es'} · ${d.name}`,
    `📅 ${dayLabel(d.date)} · ${d.type === 'tournament' ? 'Tournament' : 'Scrim'} · alert ${d.notifyOffsetMin} min before${d.slot ? ` · slot ${d.slot}` : ''}`,
    ...created.map((m) => `• ${formatTimeIST(m.startAt)} · ${m.title}${m.map && m.map !== MAP_TBD ? ` · ${m.map}` : ''}`),
    '',
    squadNames.length ? `👥 Squad: ${squadNames.join(', ')} (they've been told)` : '👥 No squad yet: pick it in the app before the alert.',
    ...(d.skipped.length ? [`Skipped: ${d.skipped.join(', ')}`] : []),
    '',
    'Everyone sees it in the app now. Send the room ID here when you have it (ID 1234567 PASS abc).',
  ];
  return {
    text: lines.join('\n'),
    buttons: [[...(d.batchId ? [{ label: '↩️ Undo', data: `undo:${d.batchId}` }] : []), ...(url ? [{ label: '🖥 Open in app', url }] : [])]].filter((r) => r.length),
  };
}

const closed = (d: ScheduleDraftDoc): Screen => ({
  text: d.step === 'done' ? '✅ Already scheduled.' : d.step === 'app' ? '🖥 This schedule was finished in the app.' : '❌ Cancelled.',
  buttons: [],
});

// ---------- flow ----------

/** A new photo was read: start a draft (and drop any unfinished one from this chat). */
export async function startDraft(user: Captain, channel: 'telegram' | 'whatsapp', chatId: string, schedule: ParsedSchedule): Promise<{ draft: ScheduleDraftDoc; screen: Screen }> {
  await ScheduleDraft.updateMany({ chatId, step: { $in: ['review', 'squad'] } }, { $set: { step: 'cancelled', awaiting: null } });
  const last = await Match.findOne({ teamId: user.teamId }).sort({ createdAt: -1 }).select('notifyOffsetMin').lean();
  const { date, note } = startDate(schedule);
  const draft = await ScheduleDraft.create({
    teamId: user.teamId, userId: user._id, channel, chatId, schedule,
    name: schedule.name.slice(0, 60), type: schedule.type, date, dateNote: note,
    notifyOffsetMin: last?.notifyOffsetMin ?? 2,
  });
  await touchTeam(String(user.teamId));
  return { draft, screen: reviewScreen(draft) };
}

async function loadFor(user: Captain | null, draftId: string): Promise<ScheduleDraftDoc | string> {
  if (!user) return 'This chat is not linked to SquadSync.';
  if (user.role !== 'captain') return 'Only the captain can do this.';
  if (!Types.ObjectId.isValid(draftId)) return 'That schedule has expired. Send the photo again.';
  const d = await ScheduleDraft.findById(draftId);
  if (!d || String(d.teamId) !== String(user.teamId)) return 'That schedule has expired. Send the photo again.';
  return d;
}

/** A button tap. Returns the screen to show and a short toast. */
export async function wizardAction(queue: QueueLike, user: Captain | null, draftId: string, action: string, arg?: string): Promise<{ screen?: Screen; toast?: string }> {
  const d = await loadFor(user, draftId);
  if (typeof d === 'string') return { toast: d };
  if (!['review', 'squad'].includes(d.step)) return { screen: closed(d), toast: closed(d).text };

  switch (action) {
    case 'dt': d.date = addDays(todayIST(), Number(arg) || 0); d.dateNote = ''; d.awaiting = null; break;
    case 'date': d.awaiting = 'date'; break;
    case 'name': {
      d.awaiting = 'name';
      const names = await Match.distinct('tournamentName', { teamId: d.teamId, tournamentName: { $nin: ['', null] } });
      d.nameOptions = (names as string[]).filter((n) => n && n !== d.name).slice(-6);
      break;
    }
    case 'nm': if (d.nameOptions[Number(arg)]) d.name = d.nameOptions[Number(arg)]; d.awaiting = null; break;
    case 'type': d.type = d.type === 'tournament' ? 'scrim' : 'tournament'; break;
    case 'alert': d.notifyOffsetMin = ALERT_STEPS[(ALERT_STEPS.indexOf(d.notifyOffsetMin) + 1) % ALERT_STEPS.length]; break;
    case 'slot': d.awaiting = 'slot'; break;
    case 'sl': d.slot = ''; d.awaiting = null; break;
    case 'back': d.awaiting = null; d.step = 'review'; break;
    case 'cancel': d.step = 'cancelled'; d.awaiting = null; await d.save(); await touchTeam(String(d.teamId)); return { screen: closed(d), toast: 'Cancelled' };
    case 'next': {
      if (!draftPlan(d).some((p) => p.startAt.getTime() > Date.now())) return { toast: 'All these times have passed. Change the date first.' };
      d.step = 'squad'; d.awaiting = null;
      break;
    }
    case 'p': {
      const members = await teamMembers(d.teamId, d.date);
      const m = members[Number(arg)];
      if (!m) break;
      const has = d.squadIds.some((x) => String(x) === m.id);
      if (has) d.squadIds = d.squadIds.filter((x) => String(x) !== m.id) as typeof d.squadIds;
      else if (d.squadIds.length >= SQUAD_SIZE) return { toast: `Already ${SQUAD_SIZE} picked. Unpick someone first.` };
      else {
        d.squadIds.push(new Types.ObjectId(m.id));
        // Same as the app's pop-up: a heads-up, but the pick still goes through.
        if (m.avail === 'off') {
          await d.save();
          return { screen: squadScreen(d, members), toast: `⚠️ ${m.label} said not available${m.note ? ` ("${m.note}")` : ''}. Picked anyway; tap again to unpick.` };
        }
      }
      break;
    }
    case 'ok':
      if (!d.squadIds.length) return { toast: 'Pick at least 1 player, or tap Skip.' };
      return finish(queue, d);
    case 'skip': d.squadIds = [] as unknown as typeof d.squadIds; return finish(queue, d);
    default: return { toast: 'Unknown button' };
  }
  await d.save();
  return { screen: await current(d) };
}

async function current(d: ScheduleDraftDoc): Promise<Screen> {
  if (d.awaiting) return promptScreen(d);
  if (d.step === 'squad') return squadScreen(d, await teamMembers(d.teamId, d.date));
  if (d.step === 'review') return reviewScreen(d);
  return closed(d);
}

/** Text typed in the chat while a draft is waiting for a value. Returns null when no draft is waiting. */
export async function wizardText(user: Captain | null, chatId: string, text: string): Promise<{ screen: Screen; toast?: string; draftId: string; messageId: number | null } | null> {
  if (!user || user.role !== 'captain') return null;
  const d = await ScheduleDraft.findOne({ chatId, step: { $in: ['review', 'squad'] }, awaiting: { $ne: null } }).sort({ createdAt: -1 });
  if (!d) return null;
  const ids = { draftId: String(d._id), messageId: d.messageId ?? null };
  const t = text.trim();
  if (d.awaiting === 'date') {
    const date = parseTypedDate(t);
    if (!date) return { ...ids, screen: promptScreen(d), toast: `Couldn't read "${t}" as a date.` };
    d.date = date; d.dateNote = '';
  } else if (d.awaiting === 'name') {
    if (!t || t.length > 60) return { ...ids, screen: promptScreen(d), toast: 'Keep the name under 60 characters.' };
    d.name = t;
  } else if (d.awaiting === 'slot') {
    const slot = /^\D*(\d{1,3})\D*$/.exec(t)?.[1];
    if (!slot) return { ...ids, screen: promptScreen(d), toast: 'Type just the slot number, e.g. 12.' };
    d.slot = slot;
  }
  d.awaiting = null;
  await d.save();
  return { ...ids, screen: await current(d) };
}

/** Remember which chat message shows the draft, so the next tap or typed answer can replace its buttons. */
export async function setDraftMessage(draftId: string, messageId: number | null) {
  if (Types.ObjectId.isValid(draftId)) await ScheduleDraft.updateOne({ _id: draftId }, { $set: { messageId } });
}

/** Create the matches (and the squad) like the app's bulk form + squad picker, then refresh every app. */
async function finish(queue: QueueLike, d: ScheduleDraftDoc): Promise<{ screen: Screen; toast: string }> {
  const plan = draftPlan(d).map((p) => ({ ...p, slot: d.slot }));
  const now = Date.now();
  const future = plan.filter((p) => p.startAt.getTime() > now);
  const existing = await Match.find({ teamId: d.teamId, status: { $ne: 'cancelled' }, startAt: { $in: future.map((p) => p.startAt) } }).select('startAt').lean();
  const taken = new Set(existing.map((m) => m.startAt.getTime()));
  const fresh = future.filter((p) => !taken.has(p.startAt.getTime()));
  d.skipped = [
    ...plan.filter((p) => p.startAt.getTime() <= now).map((p) => `${formatTimeIST(p.startAt)} (passed)`),
    ...future.filter((p) => taken.has(p.startAt.getTime())).map((p) => `${formatTimeIST(p.startAt)} (already in the app)`),
  ];
  if (!fresh.length) {
    d.step = 'done';
    await d.save();
    return { screen: { text: `Nothing new to schedule. ${d.skipped.join(', ')}.`, buttons: [] }, toast: 'Nothing new' };
  }
  const { created, batchId } = await createMatchBatch(queue, d.teamId, fresh);
  const squad = d.squadIds.map(String);
  let names: string[] = [];
  if (squad.length >= 1) {
    const team = await Team.findById(d.teamId).lean();
    const benched = (team?.memberIds ?? []).map(String).filter((m) => !squad.includes(m));
    await Promise.all(created.map((m) => Squad.findOneAndUpdate(
      { matchId: m._id },
      { selectedIds: squad, benchedId: benched[0] ?? null, confirmed: true },
      { upsert: true, new: true, runValidators: true },
    )));
    // One "you're in the squad" message for the first match; the rest come as their normal alerts.
    await enqueueImmediate(queue, { matchId: String(created[0]._id), trigger: 'selected', onlyUserIds: squad })
      .catch((e) => console.error('[wizard] could not queue squad-pick alert:', (e as Error).message));
    const members = await teamMembers(d.teamId);
    names = squad.map((id) => members.find((m) => m.id === id)?.label ?? 'Player');
  }
  d.step = 'done';
  d.batchId = batchId;
  d.matchIds = created.map((m) => m._id) as typeof d.matchIds;
  await d.save();
  await touchTeam(String(d.teamId));
  console.log(`[wizard] ${d.channel}: scheduled ${created.length} match(es) from "${d.name}"${names.length ? ' with squad' : ''}`);
  return { screen: doneScreen(d, created, names), toast: `Scheduled ${created.length}` };
}

/** For the app: what Home shows about schedules sent to the bot. */
export function serializeDraft(d: ScheduleDraftDoc | (ScheduleDraftAttrsLike & Record<string, unknown>)) {
  const x = d as ScheduleDraftDoc;
  return {
    id: String(x._id),
    channel: x.channel,
    name: x.name,
    type: x.type,
    date: x.date,
    step: x.step,
    notifyOffsetMin: x.notifyOffsetMin,
    slot: x.slot,
    matchCount: (x.schedule as ParsedSchedule).matches.length,
    createdCount: x.matchIds?.length ?? 0,
    squadPicked: (x.squadIds?.length ?? 0) > 0,
    firstMatchId: x.matchIds?.[0] ? String(x.matchIds[0]) : null,
    schedule: effectiveSchedule(x),
    createdAt: (x.createdAt as Date).toISOString(),
  };
}
