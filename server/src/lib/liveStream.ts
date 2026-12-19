import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { User } from '../models/index.js';
import { teamRevision, teamTouched } from './liveSync.js';

/**
 * Instant live updates. Each open app keeps one Server-Sent Events stream (GET /api/live) and gets the
 * team's revision pushed the moment it moves; the app then refetches what's on screen (client useLiveSync).
 *
 *  - Changes through the API call touchTeam(), which emits on `liveBus` straight away.
 *  - The alert worker runs in this same process but writes matches directly, so while anyone is
 *    listening we also re-check each listening team's revision every few seconds.
 *
 * The stream goes straight to this API (not through the Vercel rewrite, which isn't made for streams),
 * so it's authorised by a short-lived signed token from GET /api/live/token instead of the auth cookie.
 */

export const liveBus = new EventEmitter();
liveBus.setMaxListeners(0);

const TOKEN_TTL = '12h';
const HEARTBEAT_MS = 20_000;
const RECHECK_MS = 4_000;
/** Streams are recycled now and then; EventSource reconnects by itself and gets the current revision. */
const MAX_STREAM_MS = 30 * 60_000;

export function liveToken(userId: string, teamId: string) {
  return jwt.sign({ sub: userId, team: teamId, aud: 'live' }, config.jwtSecret, { expiresIn: TOKEN_TTL } as jwt.SignOptions);
}

export function readLiveToken(token: string): { userId: string; teamId: string } | null {
  try {
    const p = jwt.verify(token, config.jwtSecret, { audience: 'live' }) as jwt.JwtPayload;
    return typeof p.sub === 'string' && typeof p.team === 'string' ? { userId: p.sub, teamId: p.team } : null;
  } catch {
    return null;
  }
}

/** Where the app should open the stream: this API's own public address, or the same origin when unknown. */
export function liveStreamUrl() {
  return `${config.twilio.publicUrl}/api/live`;
}

/** Teams with an open stream → how many streams, and the last revision we pushed. */
const listening = new Map<string, { streams: number; rev: string | null }>();
let recheckTimer: NodeJS.Timeout | null = null;

async function recheck() {
  for (const [teamId, t] of listening) {
    const rev = await teamRevision(teamId).catch(() => null);
    if (rev && rev !== t.rev) { t.rev = rev; liveBus.emit(teamId, rev); }
  }
}

function listen(teamId: string) {
  const t = listening.get(teamId) ?? { streams: 0, rev: null };
  t.streams += 1;
  listening.set(teamId, t);
  if (!recheckTimer) {
    recheckTimer = setInterval(() => void recheck(), RECHECK_MS);
    recheckTimer.unref();
  }
}

function unlisten(teamId: string) {
  const t = listening.get(teamId);
  if (!t) return;
  t.streams -= 1;
  if (t.streams <= 0) listening.delete(teamId);
  if (!listening.size && recheckTimer) { clearInterval(recheckTimer); recheckTimer = null; }
}

/** Called by touchTeam after any change: work out the new revision and push it to that team's streams. */
export async function announce(teamId: string) {
  const t = listening.get(teamId);
  if (!t) return;
  const rev = await teamRevision(teamId).catch(() => null);
  if (rev && rev !== t.rev) { t.rev = rev; liveBus.emit(teamId, rev); }
}

teamTouched.on('team', (teamId: string) => void announce(teamId));

export async function liveStreamHandler(req: Request, res: Response) {
  // The stream is authorised by its token, never by cookies, so any page that holds a token may read it.
  // (CLIENT_URL can differ from the address the app is opened at; that must not block live updates.)
  res.set('Access-Control-Allow-Origin', '*');
  res.removeHeader('Access-Control-Allow-Credentials');
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  const who = readLiveToken(String(req.query.t ?? ''));
  // 204 tells EventSource to stop retrying; the app then asks for a fresh token.
  if (!who) { res.status(204).end(); return; }
  const user = await User.findById(who.userId).select('teamId status').lean();
  if (!user || user.status === 'pending' || String(user.teamId ?? '') !== who.teamId) { res.status(204).end(); return; }
  const teamId = who.teamId;

  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const send = (chunk: string) => { if (!res.writableEnded) res.write(chunk); };
  send('retry: 2000\n\n');

  const onRev = (rev: string) => send(`event: rev\ndata: ${rev}\n\n`);
  liveBus.on(teamId, onRev);
  listen(teamId);
  // Current revision first, so a reconnect catches anything missed while it was away.
  const now = await teamRevision(teamId).catch(() => null);
  if (now) { const t = listening.get(teamId); if (t && !t.rev) t.rev = now; onRev(now); }

  console.log(`[live] stream open · team ${teamId} · ${listening.get(teamId)?.streams ?? 0} open`);
  const beat = setInterval(() => send(': ping\n\n'), HEARTBEAT_MS);
  const recycle = setTimeout(() => res.end(), MAX_STREAM_MS);
  const close = () => {
    clearInterval(beat);
    clearTimeout(recycle);
    liveBus.off(teamId, onRev);
    unlisten(teamId);
  };
  req.on('close', close);
}

/** For tests. */
export function listeningTeams() {
  return [...listening.keys()];
}
