import { Types } from 'mongoose';
import { Availability, ClassicInvite, MAP_TBD, Match, Squad } from '../models/index.js';
import type { QueueLike } from '../scheduler/queue.js';
import { markJoining } from './availability.js';
import { liveInvite, respondToInvite } from './invites.js';
import { setRoom } from './roomUpdate.js';
import { touchTeam } from './liveSync.js';
import { formatTimeIST } from './time.js';

/**
 * Text commands for the Telegram bot and the WhatsApp number, so players and the captain can act from the chat
 * and the app updates straight away (it is the same database the app reads).
 *
 *   joining            I'm joining my next match (after the alert)
 *   in / out           answer the latest classic-match invite
 *   matches            upcoming matches, and whether I'm picked
 *   ID 1234567 PASS ab (captain) set the room for the next match; the squad is alerted like from the app
 *   help               this list
 */

type BotUser = { _id: unknown; role: string; teamId?: unknown; ign?: string; name?: string };
export type Channel = 'telegram' | 'whatsapp';

export type Command =
  | { kind: 'joining' }
  | { kind: 'invite'; response: 'in' | 'out' }
  | { kind: 'matches' }
  | { kind: 'room'; roomId: string; roomPassword?: string; slot?: string; matchNo?: number }
  | { kind: 'help' };

/** What a chat message asks for, or null when it isn't a command. */
export function parseCommand(raw: string): Command | null {
  const t = raw.trim().replace(/^\/(\w+)(@\w+)?/, '$1').trim();
  const low = t.toLowerCase();
  if (/^(joining|i'?m joining|im joining|join|coming|on my way|omw)\b/.test(low)) return { kind: 'joining' };
  if (/^(in|i'?m in|im in|yes)$/.test(low)) return { kind: 'invite', response: 'in' };
  if (/^(out|i'?m out|im out|no)$/.test(low)) return { kind: 'invite', response: 'out' };
  if (/^(matches|next|schedule|upcoming|today)$/.test(low)) return { kind: 'matches' };
  if (/^(help|menu|commands|hi|hello|hey)$/.test(low)) return { kind: 'help' };
  // Room details, as organisers post them: "ID: 1234567 PASS: rare21", "Room ID 1234567 Password 77 Slot 12", "id 123 pw x m2".
  const id = /\b(?:room\s*)?id\s*[:=\-]?\s*(\d{4,12})\b/i.exec(t);
  if (id) {
    const pass = /\b(?:pass(?:word)?|pwd|pw|pass\s*code)\s*[:=\-]?\s*(\S{1,30})/i.exec(t);
    const slot = /\bslot\s*(?:no\.?)?\s*[:=\-#]?\s*(\d{1,3})\b/i.exec(t);
    const no = /\b(?:m|match\s*)(\d{1,2})\b/i.exec(t);
    return { kind: 'room', roomId: id[1], roomPassword: pass?.[1], slot: slot?.[1], matchNo: no ? Number(no[1]) : undefined };
  }
  return null;
}

export function helpText(user: BotUser | null) {
  const lines = [
    '🎮 SquadSync bot. Send:',
    '• joining: tell the captain you\'re joining your next match',
    '• in / out: answer the latest classic match invite',
    '• matches: upcoming matches and whether you\'re picked',
  ];
  if (user?.role === 'captain') {
    lines.push('', 'Captain:');
    lines.push('• a photo: a schedule (adds its matches) or match results (asks the match and position, then fills in the stats)');
    lines.push('• ID 1234567 PASS abc (SLOT 12, M2): sets the room for the next match (or match 2) and alerts the squad');
  }
  return lines.join('\n');
}

const notLinked = (c: Channel) => c === 'telegram'
  ? 'This Telegram chat is not linked to SquadSync. Open SquadSync > Settings > Link Telegram first.'
  : 'This WhatsApp number is not on any SquadSync account. Save it in SquadSync > Settings > WhatsApp first.';

const oid = (v: unknown) => new Types.ObjectId(String(v));

/** Matches that are next or still running (started up to 3 hours ago), soonest first. */
async function nextMatches(teamId: unknown, limit = 8) {
  return Match.find({ teamId: oid(teamId), status: { $in: ['scheduled', 'notified'] }, startAt: { $gte: new Date(Date.now() - 3 * 3600_000) } })
    .sort({ startAt: 1 }).limit(limit);
}

/** Run a command for a chat user. Returns the reply text. */
export async function runCommand(queue: QueueLike, user: BotUser | null, cmd: Command, channel: Channel): Promise<string> {
  if (cmd.kind === 'help') return helpText(user);
  if (!user) return notLinked(channel);
  if (!user.teamId) return 'Join or create a team in SquadSync first.';
  const uid = String(user._id);

  if (cmd.kind === 'joining') {
    // The match I'm picked for that is closest to now (just alerted, or the next one).
    const mine = await Squad.find({ confirmed: true, selectedIds: oid(uid) }).select('matchId').lean();
    const match = await Match.findOne({
      _id: { $in: mine.map((s) => s.matchId) }, status: { $in: ['scheduled', 'notified'] },
      startAt: { $gte: new Date(Date.now() - 2 * 3600_000), $lte: new Date(Date.now() + 12 * 3600_000) },
    }).sort({ startAt: 1 });
    if (!match) return 'You\'re not picked for any match in the next few hours.';
    await markJoining(String(match._id), uid, channel);
    await touchTeam(user.teamId as string);
    return `✅ Got it, ${user.ign ?? user.name ?? 'player'}. Captain knows you're joining ${match.title} (${formatTimeIST(match.startAt)}).`;
  }

  if (cmd.kind === 'invite') {
    const invite = await ClassicInvite.findOne({ 'recipients.userId': oid(uid), ...liveInvite() }).sort({ createdAt: -1 }).select('_id').lean();
    if (!invite) return 'No open classic match invite for you right now.';
    const done = await respondToInvite(String(invite._id), uid, cmd.response, channel);
    if (!done) return 'That invite has expired.';
    await touchTeam(user.teamId as string);
    return cmd.response === 'in' ? "You're in ✅ Open BGMI and get ready." : "You're out ❌";
  }

  if (cmd.kind === 'matches') {
    const matches = await nextMatches(user.teamId, 8);
    if (!matches.length) return 'No upcoming matches.';
    const squads = await Squad.find({ matchId: { $in: matches.map((m) => m._id) }, confirmed: true }).lean();
    const joined = await Availability.find({ matchId: { $in: matches.map((m) => m._id) }, userId: oid(uid), joiningAt: { $ne: null } }).select('matchId').lean();
    const picked = (id: unknown) => squads.some((s) => String(s.matchId) === String(id) && s.selectedIds.some((x) => String(x) === uid));
    const lines = matches.map((m) => {
      const day = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }).format(m.startAt);
      const me = user.role === 'captain' ? '' : picked(m._id) ? ' · ✅ you\'re picked' : squads.some((s) => String(s.matchId) === String(m._id)) ? ' · bench' : '';
      const room = (user.role === 'captain' || picked(m._id)) && m.roomId ? ` · Room ${m.roomId}${m.roomPassword ? ` / ${m.roomPassword}` : ''}` : '';
      const j = joined.some((a) => String(a.matchId) === String(m._id)) ? ' · joining' : '';
      return `• ${day} ${formatTimeIST(m.startAt)} · ${m.title}${m.map && m.map !== MAP_TBD ? ` · ${m.map}` : ''}${me}${room}${j}`;
    });
    return ['📅 Upcoming matches', ...lines].join('\n');
  }

  // Room details: captain only.
  if (user.role !== 'captain') return 'Only the captain can set the room ID and password.';
  const upcoming = await nextMatches(user.teamId, 30);
  const open = upcoming.filter((m) => m.status !== 'done');
  const target = cmd.matchNo
    // "M2": match 2 of the next night, by its title ("EG Daily Scrims M2", "Scrim 2").
    ? open.find((m) => new RegExp(`(?:\\bM|\\b(?:scrim|round|match)\\s*)${cmd.matchNo}$`, 'i').test(m.title.trim()))
    // Otherwise the next match that hasn't started yet, else the one running now.
    : open.find((m) => m.startAt.getTime() > Date.now()) ?? open[open.length - 1];
  if (!target) return cmd.matchNo ? `No upcoming match ${cmd.matchNo} found.` : 'No upcoming match to set the room for.';
  const { changed, slotShared } = await setRoom(queue, target, { roomId: cmd.roomId, roomPassword: cmd.roomPassword, slot: cmd.slot });
  await touchTeam(user.teamId as string);
  const squad = await Squad.findOne({ matchId: target._id, confirmed: true }).lean();
  const who = !squad ? 'No squad is picked yet: pick one in the app and they\'ll get it in their alert.'
    : target.notifiedAt ? 'The squad has been sent the new details.'
    : 'The squad gets it in their alert before the match.';
  return [
    `${changed ? '✅ Room set' : 'ℹ️ Room unchanged'} for ${target.title} (${formatTimeIST(target.startAt)})`,
    `Room: ${target.roomId}${target.roomPassword ? ` / Pass: ${target.roomPassword}` : ''}${target.slot ? ` / Slot: ${target.slot}` : ''}`,
    slotShared ? `Slot also set on ${slotShared} more match${slotShared === 1 ? '' : 'es'} from that night.` : '',
    who,
  ].filter(Boolean).join('\n');
}
