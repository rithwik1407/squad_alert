import type { BotDraft, BadgeBoard, Challenge, ChallengeRun, Availability, ChatMessage, ChatMode, ChatMute, ChatState, CalendarMonth, CheckinMatch, ClassicInvite, InboxItem, JoinRequest, Match, GuestStat, MatchReport, MyStats, NotificationLog, ParsedSchedule, TeamStats, ScorecardRow, ScrimSeries, ScrimSeriesInput, ScrimSeriesList, Team, User, DayBoard, DayChoice, TdmBoard, TdmDayView, TdmHistory, TdmMonth, TdmPaymentItem, TdmProofResult, TdmSettings, TdmStatus } from './types';

/** Empty in production: Vercel rewrites /api/* to the Render backend so the auth cookie stays first-party. */
const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: { path: string; message: string }[], public retryAfterMs?: number) {
    super(message);
  }
}

/** Errors worth trying again: no connection, server busy (429) or waking up / overloaded (5xx gateway). */
export function isTransient(e: unknown) {
  return e instanceof ApiError && (e.status === 0 || e.status === 408 || e.status === 429 || e.status === 502 || e.status === 503 || e.status === 504);
}

/** How long to wait before retry number `attempt` (0-based): the server's Retry-After if it sent one, else backoff with jitter. */
export function retryDelay(attempt: number, e?: unknown) {
  const hinted = e instanceof ApiError ? e.retryAfterMs : undefined;
  const base = hinted ?? Math.min(1500 * 2 ** attempt, 15_000);
  return Math.min(base, 20_000) + Math.random() * 500;
}

function parseRetryAfter(h: string | null): number | undefined {
  if (!h) return undefined;
  const secs = Number(h);
  if (Number.isFinite(secs)) return Math.max(0, secs) * 1000;
  const at = Date.parse(h);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

const BUSY_MESSAGE = 'The server is busy right now. Wait a few seconds and try again.';

async function request<T>(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
  try {
    return await send<T>(method, path, body, timeoutMs);
  } catch (e) {
    // Reads and sign-in are safe to repeat, so ride out one short "too many requests" blip
    // instead of showing an error. Polling queries get further retries from React Query.
    const repeatable = method === 'GET' || path === '/auth/login';
    if (!(repeatable && e instanceof ApiError && e.status === 429)) throw e;
    const wait = e.retryAfterMs ?? 0;
    if (wait > 8000) throw e;
    await new Promise((r) => setTimeout(r, Math.max(wait, 1200) + Math.random() * 600));
    return send<T>(method, path, body, timeoutMs);
  }
}

async function send<T>(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
    });
  } catch (e) {
    const timedOut = (e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError';
    throw new ApiError(0, timedOut ? 'The server took too long to answer. Check your connection and try again.' : 'Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 429) throw new ApiError(429, data.error ?? BUSY_MESSAGE, undefined, parseRetryAfter(res.headers.get('retry-after')));
  if (!res.ok) throw new ApiError(res.status, data.error ?? (res.status === 504 ? 'The server took too long to answer. Try again.' : `Request failed (${res.status})`), data.details);
  return data as T;
}

type Session = { user: User; team: Team | null };

export const api = {
  config: () => request<{ telegramBot: string | null; telegramPlayerBot?: string | null; pushServerReady: boolean; whatsappReady?: boolean; whatsappJoin?: { number: string; text: string } | null; timeZone: string }>('GET', '/config'),

  me: () => request<Session>('GET', '/auth/me'),
  login: (b: { email: string; password: string }) => request<Session>('POST', '/auth/login', b),
  /** Sends a join request. The account can't sign in until the admin approves it. */
  register: (b: Record<string, unknown>) => request<{ pending: true; message: string }>('POST', '/auth/register', b),
  logout: () => request<{ ok: true }>('POST', '/auth/logout'),

  team: () => request<{ team: Team | null }>('GET', '/team'),
  joinRequests: () => request<{ requests: JoinRequest[] }>('GET', '/team/requests'),
  approveRequest: (id: string) => request<{ ok: true; team: Team }>('POST', `/team/requests/${id}/approve`),
  rejectRequest: (id: string) => request<{ ok: true }>('POST', `/team/requests/${id}/reject`),
  updateTeam: (b: Partial<Pick<Team, 'name' | 'tag' | 'logo' | 'drops'>>) => request<{ team: Team }>('PATCH', '/team', b),
  updateMember: (id: string, b: { name?: string; ign?: string; bgmiId?: string; email?: string; password?: string; whatsappNumber?: string }) =>
    request<{ team: Team }>('PATCH', `/team/members/${id}`, b),
  removeMember: (id: string) => request<{ team: Team }>('DELETE', `/team/members/${id}`),

  matches: (scope: 'upcoming' | 'past' | 'all' = 'upcoming') => request<{ matches: Match[] }>('GET', `/matches?scope=${scope}`),
  matchHistory: (before?: string) => request<{ matches: Match[]; hasMore?: boolean }>('GET', `/matches?scope=past${before ? `&before=${encodeURIComponent(before)}` : ''}`),
  match: (id: string) => request<{ match: Match }>('GET', `/matches/${id}`),
  createMatch: (b: Record<string, unknown>) => request<{ match: Match }>('POST', '/matches', b),
  createMatches: (matches: Record<string, unknown>[]) => request<{ matches: Match[]; batchId: string }>('POST', '/matches/bulk', { matches }),
  checkin: () => request<{ matches: CheckinMatch[] }>('GET', '/matches/checkin'),
  dayAvailability: (date?: string) => request<DayBoard>('GET', `/availability${date ? `?date=${date}` : ''}`),
  setDayAvailability: (date: string, choice: DayChoice, time?: { from?: string; to?: string }) => request<{ date: string; choice: DayChoice; note: string; from: string; to: string }>('PUT', '/availability', { date, choice, ...time }),
  resetDayAvailability: (userId: string, date: string) => request<{ ok: true }>('DELETE', `/availability/${userId}?date=${date}`),
  setAvailability: (id: string, status: Availability, note = '') => request('PUT', `/matches/${id}/availability`, { status, note }),
  joining: (id: string) => request('POST', `/matches/${id}/joining`),
  /** slotShared: how many other matches from the same bulk add took the new slot. */
  updateMatch: (id: string, b: Record<string, unknown>) => request<{ match: Match; slotShared?: number }>('PATCH', `/matches/${id}`, b),
  /** Other unfinished matches added together with this one on the same night (they share its slot). */
  matchBatch: (id: string) => request<{ matches: { id: string; title: string; startAt: string; slot: string }[] }>('GET', `/matches/${id}/batch`),
  /** Live sync: changes when anything on the team changes. */
  pulse: () => request<{ rev: string }>('GET', '/team/pulse'),
  liveToken: () => request<{ token: string | null; url: string | null }>('GET', '/live/token'),
  cancelMatch: (id: string) => request<{ match: Match }>('POST', `/matches/${id}/cancel`),
  setStatus: (id: string, status: 'live' | 'done', placement?: number) =>
    request<{ match: Match }>('POST', `/matches/${id}/status`, { status, placement }),
  saveSquad: (id: string, selectedIds: string[], confirm: boolean) =>
    request<{ match: Match }>('PUT', `/matches/${id}/squad`, { selectedIds, confirm }),
  substitute: (id: string, outId: string, inId: string) => request<{ match: Match }>('POST', `/matches/${id}/substitute`, { outId, inId }),
  sendNow: (id: string) => request<{ jobId: string }>('POST', `/matches/${id}/send-now`),
  resendFailed: (id: string) => request<{ jobId: string }>('POST', `/matches/${id}/resend-failed`),
  matchLogs: (id: string) => request<{ logs: NotificationLog[] }>('GET', `/matches/${id}/notifications`),
  deleteMatch: (id: string) => request<{ ok: true }>('DELETE', `/matches/${id}`),
  report: (id: string) => request<MatchReport>('GET', `/matches/${id}/report`),
  /** image: a data: URL. Returns the numbers read from the screenshot; nothing is saved yet. */
  readScorecard: (id: string, image: string) => readScorecard(id, image),
  /** image: a data: URL of a schedule screenshot. Returns what it says; nothing is created. */
  readSchedule: (image: string, onWait?: (seconds: number) => void) => readSchedule(image, onWait),
  botDrafts: () => request<{ drafts: BotDraft[] }>('GET', '/matches/bot-drafts'),
  botDraft: (id: string) => request<{ draft: BotDraft }>('GET', `/matches/bot-drafts/${id}`),
  dismissBotDraft: (id: string) => request<{ ok: true }>('POST', `/matches/bot-drafts/${id}/dismiss`),
  finishBotDraftInApp: (id: string) => request<{ ok: true }>('POST', `/matches/bot-drafts/${id}/finished-in-app`),
  saveAttendance: (id: string, entries: { userId: string; joined: boolean }[]) => request('PUT', `/matches/${id}/attendance`, { entries }),
  saveStats: (id: string, entries: { userId: string; kills: number; damage: number; survivalMin: number; assists: number }[], placement?: number | null, guests?: GuestStat[]) =>
    request<{ ok: true; mvpUserId: string | null }>('PUT', `/matches/${id}/stats`, { entries, placement, guests }),
  /** The saved results screenshot as a data: URL. */
  screenshot: (id: string) => request<{ image: string; uploadedAt: string }>('GET', `/matches/${id}/screenshot`),

  notifications: () => request<{ logs: NotificationLog[] }>('GET', '/notifications'),
  inbox: () => request<{ items: InboxItem[]; unread: number }>('GET', '/inbox'),
  readInbox: () => request<{ ok: true }>('POST', '/inbox/read'),
  deleteInboxItem: (id: string) => request<{ ok: true }>('DELETE', `/inbox/${id}`),
  clearInbox: () => request<{ ok: true; deleted: number }>('DELETE', '/inbox'),

  updateAccount: (b: { currentPassword: string; email?: string; newPassword?: string }) => request<{ user: User }>('PATCH', '/me/account', b),
  updateMe: (b: Record<string, unknown>) => request<{ user: User }>('PATCH', '/me', b),
  setSoundsOff: (off: boolean) => request<{ user: User; pending: boolean }>('POST', '/me/sounds', { off }),
  tdmMe: () => request<TdmStatus>('GET', '/tdm/me'),
  tdmProof: (image: string, small: string, onWait?: (seconds: number) => void) => tdmProof(image, small, onWait),
  tdmSkip: () => request<TdmStatus>('POST', '/tdm/skip'),
  tdmPay: (image?: string) => request<TdmStatus>('POST', '/tdm/pay', image ? { image } : {}, 60_000),
  tdmBoard: () => request<TdmBoard>('GET', '/tdm/board'),
  tdmProofImage: (userId: string, date?: string) => request<{ image: string; images: string[] }>('GET', `/tdm/proof/${userId}${date ? `?date=${date}` : ''}`),
  tdmMonth: (month: string) => request<TdmMonth>('GET', `/tdm/month?month=${month}`),
  tdmDay: (date: string) => request<TdmDayView>('GET', `/tdm/day?date=${date}`),
  tdmPayments: () => request<{ pending: TdmPaymentItem[]; recent: TdmPaymentItem[] }>('GET', '/tdm/payments'),
  tdmReview: (id: string, ok: boolean) => request<{ ok: true }>('POST', `/tdm/payments/${id}`, { ok }),
  tdmSettings: () => request<TdmSettings>('GET', '/tdm/settings'),
  tdmPause: (userId: string, paused: boolean) => request<{ ok: true; paused: boolean }>('POST', `/tdm/players/${userId}/pause`, { paused }),
  tdmReset: (userId: string) => request<{ ok: true; waived: number }>('POST', `/tdm/players/${userId}/reset`),
  tdmAmount: (userId: string, amount: number | null) => request<{ ok: true }>('POST', `/tdm/players/${userId}/amount`, { amount }),
  tdmHistory: (userId?: string) => request<TdmHistory>('GET', `/tdm/history${userId ? `?userId=${userId}` : ''}`),
  saveTdmSettings: (b: Omit<TdmSettings, 'players'>) => request<{ ok: true }>('PUT', '/tdm/settings', b),
  soundRequests: () => request<{ requests: { userId: string; ign: string; avatar: string; requestedAt: string }[] }>('GET', '/team/sound-requests'),
  answerSoundRequest: (userId: string, approve: boolean) => request<{ ok: true; soundsOff: boolean }>('POST', `/team/sound-requests/${userId}`, { approve }),
  addFcmToken: (token: string) => request('POST', '/me/fcm-token', { token }),
  removeFcmToken: (token: string) => request('DELETE', '/me/fcm-token', { token }),
  testNotification: () => request<TestNotificationResult>('POST', '/me/test-notification'),
  telegramLink: () => request<{ url: string; bot: string }>('POST', '/me/telegram/link'),
  telegramUnlink: () => request('DELETE', '/me/telegram'),
  myStats: () => request<MyStats>('GET', '/me/stats'),
  teamStats: () => request<TeamStats>('GET', '/me/stats/team'),
  invites: () => request<{ invites: ClassicInvite[] }>('GET', '/invites'),
  invite: (id: string) => request<{ invite: ClassicInvite }>('GET', `/invites/${id}`),
  sendInvite: (b: { message: string; userIds: string[]; challengeKey?: string | null }) => request<{ invite: ClassicInvite }>('POST', '/invites', b),
  deleteInvite: (id: string) => request<{ ok: true }>('DELETE', `/invites/${id}`),
  respondInvite: (id: string, response: 'in' | 'out') => request<{ invite: ClassicInvite }>('POST', `/invites/${id}/respond`, { response }),
  challengeOptions: () => request<{ options: Challenge[] }>('GET', '/challenges/options'),
  challenges: () => request<{ runs: ChallengeRun[]; pending: ChallengeRun[] }>('GET', '/challenges'),
  answerChallenge: (id: string, step: 'begun' | 'done', yes: boolean) => request<{ run: ChallengeRun }>('POST', `/challenges/${id}/answer`, { step, yes }),
  badges: () => request<BadgeBoard>('GET', '/challenges/badges'),
  calendar: (month?: string) => request<CalendarMonth>('GET', `/matches/calendar${month ? `?month=${month}` : ''}`),

  chat: () => request<{ state: ChatState; messages: ChatMessage[]; mutes?: ChatMute[] }>('GET', '/chat'),
  chatUnread: (since: string) => request<{ count: number }>('GET', `/chat/unread?since=${encodeURIComponent(since)}`),
  sendChat: (text: string) => request<{ message: ChatMessage }>('POST', '/chat', { text }),
  deleteChat: (id: string) => request<{ ok: true }>('DELETE', `/chat/messages/${id}`),
  chatSettings: (b: { mode: ChatMode; openFrom?: string; openTo?: string }) => request<{ state: ChatState }>('PUT', '/chat/settings', b),
  muteChat: (userId: string, minutes: number) => request<{ mutes: ChatMute[] }>('POST', '/chat/mutes', { userId, minutes }),
  unmuteChat: (userId: string) => request<{ mutes: ChatMute[] }>('DELETE', `/chat/mutes/${userId}`),

  scrims: () => request<ScrimSeriesList>('GET', '/scrims'),
  createScrim: (b: ScrimSeriesInput) => request<{ series: ScrimSeries }>('POST', '/scrims', b),
  updateScrim: (id: string, b: ScrimSeriesInput) => request<{ series: ScrimSeries }>('PATCH', `/scrims/${id}`, b),
  deleteScrim: (id: string) => request<{ ok: true }>('DELETE', `/scrims/${id}`),
};

export interface TestNotificationResult {
  server: { push: boolean; telegram: boolean };
  pushDevices: number;
  telegramLinked: boolean;
  results: { channel: string; ok: boolean; error?: string }[];
}

/**
 * Upload the screenshot, then poll until the server has read it. Reading runs in the background on the
 * server because Google's free tier can be slow, longer than one web request may stay open.
 */
async function readScorecard(id: string, image: string, onWait?: (seconds: number) => void): Promise<{ rows: ScorecardRow[]; placement: number | null }> {
  const { jobId } = await request<{ jobId: string }>('POST', `/matches/${id}/scorecard`, { image }, 60_000);
  const started = Date.now();
  while (Date.now() - started < 230_000) {
    await new Promise((r) => setTimeout(r, 2500));
    const job = await request<{ status: 'reading' | 'done' | 'failed'; rows?: ScorecardRow[]; placement?: number | null; error?: string; notResults?: boolean; seconds?: number }>(
      'GET', `/matches/${id}/scorecard/${jobId}`, undefined, 20_000,
    ).catch((e: ApiError) => {
      if (e.status === 0 || e.status >= 500) return null; // a blip while polling: keep waiting
      throw e;
    });
    if (!job) continue;
    if (job.status === 'done') return { rows: job.rows ?? [], placement: job.placement ?? null };
    if (job.status === 'failed') {
      throw new ApiError(422, job.error ?? 'Could not read the screenshot', job.notResults ? [{ path: 'image', message: 'not_results' }] : undefined);
    }
    onWait?.(job.seconds ?? Math.round((Date.now() - started) / 1000));
  }
  throw new ApiError(0, 'Reading the screenshot took too long. Try again, or type the numbers in.');
}
export { readScorecard as readScorecardWithProgress };

/** Upload a schedule screenshot and poll until the server has read it (same background reading as results). */
async function tdmProof(image: string, small: string, onWait?: (seconds: number) => void): Promise<TdmProofResult> {
  const { jobId } = await request<{ jobId: string }>('POST', '/tdm/proof', { image, small }, 60_000);
  const started = Date.now();
  while (Date.now() - started < 230_000) {
    await new Promise((r) => setTimeout(r, 1000));
    const j = await request<{ status: 'reading' | 'done' | 'failed'; seconds?: number; result?: TdmProofResult; error?: string }>('GET', `/tdm/proof-job/${jobId}`);
    if (j.status === 'done' && j.result) return j.result;
    if (j.status === 'failed') throw new Error(j.error || 'Could not read the screenshot');
    onWait?.(j.seconds ?? Math.round((Date.now() - started) / 1000));
  }
  throw new Error('Reading took too long. Try again.');
}

async function readSchedule(image: string, onWait?: (seconds: number) => void): Promise<ParsedSchedule> {
  const { jobId } = await request<{ jobId: string }>('POST', '/matches/schedule-image', { image }, 60_000);
  const started = Date.now();
  while (Date.now() - started < 230_000) {
    await new Promise((r) => setTimeout(r, 2500));
    const job = await request<{ status: 'reading' | 'done' | 'failed'; schedule?: ParsedSchedule; error?: string; notSchedule?: boolean; seconds?: number }>(
      'GET', `/matches/schedule-image/${jobId}`, undefined, 20_000,
    ).catch((e: ApiError) => {
      if (e.status === 0 || e.status >= 500) return null;
      throw e;
    });
    if (!job) continue;
    if (job.status === 'done' && job.schedule) return job.schedule;
    if (job.status === 'failed') {
      throw new ApiError(422, job.error ?? 'Could not read the image', job.notSchedule ? [{ path: 'image', message: 'not_schedule' }] : undefined);
    }
    onWait?.(job.seconds ?? Math.round((Date.now() - started) / 1000));
  }
  throw new ApiError(0, 'Reading the image took too long. Try again, or fill the matches in by hand.');
}
