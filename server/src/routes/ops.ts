import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import mongoose from 'mongoose';
import { config } from '../config.js';
import { ah } from '../middleware/handlers.js';
import { recentErrors, workerRunning, type OpsError } from '../lib/opsLog.js';
import { getBullQueue } from '../scheduler/bull.js';
import { mongoQueue } from '../scheduler/mongoQueue.js';
import { telegramApi } from '../notifications/telegram.js';
import { ensurePlayerBotWebhook, ensureTelegramWebhook } from '../lib/telegramWebhook.js';

/**
 * Health details and safe repair actions for Sentinel (the AI SRE agent that watches SquadSync).
 * Protected by CRON_SECRET, sent as an "x-ops-key" header (or ?key=).
 *
 *   GET  /api/ops/health          database, Redis, alert queue, worker, Telegram webhook, recent errors
 *   POST /api/ops/retry-failed    retry alert jobs that failed in the last day
 *   POST /api/ops/telegram-webhook  set the Telegram webhooks again (same as on startup)
 */

export type Severity = 'critical' | 'warning';
export interface OpsProblem { code: string; severity: Severity; message: string; detail?: unknown }

export interface WebhookInfo { url?: string; pending_update_count?: number; last_error_date?: number; last_error_message?: string }
export interface FailedJob { id?: string; failedReason?: string; finishedOn?: number; attemptsMade?: number }

export interface OpsDeps {
  dbState(): number;
  redisPing(): Promise<number>;
  jobCounts(): Promise<Record<string, number>>;
  failedJobs(limit: number): Promise<FailedJob[]>;
  retryFailed(maxAgeMs: number, limit: number): Promise<number>;
  workerRunning(): boolean | null;
  inlineWorker: boolean;
  telegramConfigured: boolean;
  telegramWebhook(): Promise<WebhookInfo | null>;
  ensureWebhooks(): Promise<void>;
  errors(sinceMs: number): OpsError[];
}

const DB_STATES: Record<number, string> = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };
const HOUR = 3600_000;

async function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error(`${what} timed out after ${ms}ms`)), ms); })]);
  } finally {
    clearTimeout(t);
  }
}

/** Build the health report. Every probe has its own timeout so one slow part cannot hide the others. */
export async function buildOpsReport(deps: OpsDeps, now = Date.now()) {
  const problems: OpsProblem[] = [];

  const dbState = deps.dbState();
  const db = { state: DB_STATES[dbState] ?? String(dbState), ok: dbState === 1 };
  if (!db.ok) problems.push({ code: 'db_down', severity: 'critical', message: `MongoDB is ${db.state}` });

  const redis: { ok: boolean; latencyMs?: number; error?: string } = { ok: false };
  try {
    redis.latencyMs = await withTimeout(deps.redisPing(), 5000, 'Redis ping');
    redis.ok = true;
  } catch (e) {
    redis.error = (e as Error).message;
    problems.push({ code: 'redis_down', severity: 'critical', message: `Redis is not answering: ${redis.error}` });
  }

  let queue: Record<string, number> | null = null;
  const failedRecent: FailedJob[] = [];
  if (redis.ok) {
    try {
      queue = await withTimeout(deps.jobCounts(), 5000, 'queue counts');
      if ((queue.failed ?? 0) > 0) {
        const jobs = await withTimeout(deps.failedJobs(20), 5000, 'failed jobs');
        failedRecent.push(...jobs.filter((j) => j.finishedOn && now - j.finishedOn <= HOUR));
      }
    } catch (e) {
      problems.push({ code: 'queue_unreadable', severity: 'warning', message: `Could not read the alert queue: ${(e as Error).message}` });
    }
  }
  if (failedRecent.length) {
    problems.push({
      code: 'alerts_failing', severity: 'warning',
      message: `${failedRecent.length} alert job(s) failed in the last hour`,
      detail: failedRecent.slice(0, 5).map((j) => ({ id: j.id, reason: (j.failedReason ?? '').slice(0, 200), attempts: j.attemptsMade })),
    });
  }

  const running = deps.workerRunning();
  const worker = { mode: deps.inlineWorker ? 'inline' : 'separate', running };
  if (deps.inlineWorker && running === false) {
    problems.push({ code: 'worker_stopped', severity: 'critical', message: 'The alert worker inside the API is not running' });
  }
  if (queue && running && (queue.waiting ?? 0) >= 5 && (queue.active ?? 0) === 0) {
    problems.push({ code: 'queue_backlog', severity: 'warning', message: `${queue.waiting} alert jobs are waiting and none are running` });
  }

  let telegram: { configured: boolean; webhookSet?: boolean; pending?: number; lastError?: string; lastErrorAt?: string; error?: string } = { configured: deps.telegramConfigured };
  if (deps.telegramConfigured) {
    try {
      const info = await withTimeout(deps.telegramWebhook(), 6000, 'Telegram getWebhookInfo');
      telegram = {
        configured: true, webhookSet: Boolean(info?.url), pending: info?.pending_update_count ?? 0,
        lastError: info?.last_error_message,
        lastErrorAt: info?.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : undefined,
      };
      if (!telegram.webhookSet) {
        problems.push({ code: 'telegram_webhook_missing', severity: 'warning', message: 'The Telegram bot has no webhook, so replies and button taps never arrive' });
      } else if (info?.last_error_date && now - info.last_error_date * 1000 <= 30 * 60_000) {
        problems.push({ code: 'telegram_webhook_error', severity: 'warning', message: `Telegram could not deliver updates: ${info.last_error_message ?? 'unknown error'}` });
      }
    } catch (e) {
      telegram.error = (e as Error).message;
      problems.push({ code: 'telegram_unreachable', severity: 'warning', message: `Could not ask Telegram about the webhook: ${telegram.error}` });
    }
  }

  const errors10m = deps.errors(10 * 60_000);
  if (errors10m.length >= 5) {
    problems.push({ code: 'error_burst', severity: 'warning', message: `${errors10m.length} error lines in the last 10 minutes`, detail: errors10m.slice(-5) });
  }

  return {
    ok: problems.length === 0,
    healthy: problems.length === 0,
    checkedAt: new Date(now).toISOString(),
    problems,
    db, redis, queue, worker, telegram,
    errors: { last10m: errors10m.length, lastHour: deps.errors(HOUR).length, recent: deps.errors(HOUR).slice(-10) },
  };
}

function keyOk(given: unknown) {
  const want = config.dailySummary.cronSecret;
  if (!want || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

let webhookCache: { at: number; info: WebhookInfo | null } | null = null;

export function defaultOpsDeps(): OpsDeps {
  const q = () => getBullQueue();
  if (config.queueDriver === 'mongo') {
    const bull = defaultBullDeps();
    return {
      ...bull,
      // The queue lives in MongoDB: "redis" here reports the database the queue uses.
      redisPing: async () => { const t = Date.now(); await mongoose.connection.db?.admin().ping(); return Date.now() - t; },
      jobCounts: () => mongoQueue.counts(),
      failedJobs: (limit) => mongoQueue.failed(limit),
      retryFailed: (maxAgeMs, limit) => mongoQueue.retryFailed(maxAgeMs, limit),
    };
  }
  return defaultBullDeps(q);
}

function defaultBullDeps(q: () => ReturnType<typeof getBullQueue> = () => getBullQueue()): OpsDeps {
  return {
    dbState: () => mongoose.connection.readyState,
    redisPing: async () => {
      const client = await q().client;
      const t = Date.now();
      await (client as unknown as { ping(): Promise<string> }).ping();
      return Date.now() - t;
    },
    jobCounts: () => q().getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed'),
    failedJobs: async (limit) => (await q().getFailed(0, limit - 1)).map((j) => ({ id: j.id, failedReason: j.failedReason, finishedOn: j.finishedOn, attemptsMade: j.attemptsMade })),
    retryFailed: async (maxAgeMs, limit) => {
      const now = Date.now();
      const jobs = await q().getFailed(0, limit - 1);
      let n = 0;
      for (const j of jobs) {
        if (!j.finishedOn || now - j.finishedOn > maxAgeMs) continue;
        await j.retry();
        n++;
      }
      return n;
    },
    workerRunning,
    inlineWorker: config.runWorkerInApi,
    telegramConfigured: Boolean(config.telegram.botToken),
    telegramWebhook: async () => {
      if (webhookCache && Date.now() - webhookCache.at < 60_000) return webhookCache.info;
      const res = (await telegramApi('getWebhookInfo', {})) as { result?: WebhookInfo };
      webhookCache = { at: Date.now(), info: res.result ?? null };
      return webhookCache.info;
    },
    ensureWebhooks: async () => {
      webhookCache = null;
      await ensureTelegramWebhook();
      await ensurePlayerBotWebhook();
    },
    errors: (sinceMs) => recentErrors(sinceMs),
  };
}

export function opsRouter(deps: () => OpsDeps = defaultOpsDeps) {
  const r = Router();
  r.use((req, res, next) => {
    if (!config.dailySummary.cronSecret) return res.status(503).json({ error: 'Set CRON_SECRET on the server to use the ops endpoints' });
    if (!keyOk(req.get('x-ops-key') ?? req.query.key)) return res.status(401).json({ error: 'Wrong key' });
    next();
  });

  r.get('/health', ah(async (_req, res) => {
    const report = await buildOpsReport(deps());
    res.json({
      ...report,
      version: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null,
      uptimeSec: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      channels: {
        telegram: Boolean(config.telegram.botToken),
        push: Boolean(config.firebase.projectId && config.firebase.privateKey),
        whatsapp: config.whatsapp.enabled || Boolean(config.twilio.accountSid && config.twilio.authToken),
      },
    });
  }));

  r.post('/retry-failed', ah(async (_req, res) => {
    const retried = await deps().retryFailed(24 * HOUR, 50);
    console.log(`[ops] retried ${retried} failed alert job(s)`);
    res.json({ ok: true, retried });
  }));

  r.post('/telegram-webhook', ah(async (_req, res) => {
    const d = deps();
    if (!d.telegramConfigured) return res.status(409).json({ error: 'TELEGRAM_BOT_TOKEN is not set' });
    await d.ensureWebhooks();
    const info = await d.telegramWebhook();
    console.log('[ops] Telegram webhooks checked again');
    res.json({ ok: Boolean(info?.url), webhookSet: Boolean(info?.url) });
  }));

  return r;
}
