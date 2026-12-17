import { describe, expect, it } from 'vitest';
import { buildOpsReport, type OpsDeps } from '../src/routes/ops.js';
import { clearErrors, recentErrors, recordError } from '../src/lib/opsLog.js';

const NOW = Date.parse('2026-12-17T10:00:00Z');

function deps(over: Partial<OpsDeps> = {}): OpsDeps {
  return {
    dbState: () => 1,
    redisPing: async () => 3,
    jobCounts: async () => ({ waiting: 0, active: 0, delayed: 2, failed: 0, completed: 40 }),
    failedJobs: async () => [],
    retryFailed: async () => 0,
    workerRunning: () => true,
    inlineWorker: true,
    telegramConfigured: true,
    telegramWebhook: async () => ({ url: 'https://x.onrender.com/api/telegram/webhook', pending_update_count: 0 }),
    ensureWebhooks: async () => {},
    errors: () => [],
    ...over,
  };
}

const codes = (r: { problems: { code: string }[] }) => r.problems.map((p) => p.code);

describe('buildOpsReport', () => {
  it('is healthy when every part answers', async () => {
    const r = await buildOpsReport(deps(), NOW);
    expect(r.healthy).toBe(true);
    expect(r.problems).toEqual([]);
    expect(r.redis).toEqual({ ok: true, latencyMs: 3 });
  });

  it('reports a disconnected database and a dead Redis as critical', async () => {
    const r = await buildOpsReport(deps({ dbState: () => 0, redisPing: async () => { throw new Error('ERR max requests limit exceeded'); } }), NOW);
    expect(codes(r)).toEqual(['db_down', 'redis_down']);
    expect(r.problems.every((p) => p.severity === 'critical')).toBe(true);
    expect(r.problems[1].message).toContain('max requests limit exceeded');
    expect(r.queue).toBeNull();
  });

  it('lists alert jobs that failed in the last hour only', async () => {
    const r = await buildOpsReport(deps({
      jobCounts: async () => ({ waiting: 0, active: 0, delayed: 0, failed: 2, completed: 0 }),
      failedJobs: async () => [
        { id: 'm1', failedReason: 'Telegram sendMessage: Unauthorized', finishedOn: NOW - 5 * 60_000, attemptsMade: 3 },
        { id: 'm0', failedReason: 'old', finishedOn: NOW - 3 * 3600_000, attemptsMade: 3 },
      ],
    }), NOW);
    expect(codes(r)).toEqual(['alerts_failing']);
    expect(r.problems[0].detail).toEqual([{ id: 'm1', reason: 'Telegram sendMessage: Unauthorized', attempts: 3 }]);
  });

  it('notices a stopped worker and a stuck queue', async () => {
    expect(codes(await buildOpsReport(deps({ workerRunning: () => false }), NOW))).toEqual(['worker_stopped']);
    const stuck = await buildOpsReport(deps({ jobCounts: async () => ({ waiting: 7, active: 0, delayed: 0, failed: 0, completed: 0 }) }), NOW);
    expect(codes(stuck)).toEqual(['queue_backlog']);
  });

  it('checks the Telegram webhook', async () => {
    expect(codes(await buildOpsReport(deps({ telegramWebhook: async () => ({ url: '' }) }), NOW))).toEqual(['telegram_webhook_missing']);
    const failing = await buildOpsReport(deps({
      telegramWebhook: async () => ({ url: 'https://x', last_error_date: (NOW - 60_000) / 1000, last_error_message: 'Wrong response from the webhook: 502 Bad Gateway' }),
    }), NOW);
    expect(codes(failing)).toEqual(['telegram_webhook_error']);
    const old = await buildOpsReport(deps({ telegramWebhook: async () => ({ url: 'https://x', last_error_date: (NOW - 2 * 3600_000) / 1000 }) }), NOW);
    expect(old.healthy).toBe(true);
    expect((await buildOpsReport(deps({ telegramConfigured: false }), NOW)).telegram).toEqual({ configured: false });
  });

  it('reports a burst of error lines', async () => {
    const lines = Array.from({ length: 6 }, (_, i) => ({ at: new Date(NOW - i * 1000).toISOString(), message: `[worker] job ${i} failed` }));
    const r = await buildOpsReport(deps({ errors: () => lines }), NOW);
    expect(codes(r)).toEqual(['error_burst']);
  });

  it('does not hang when a probe never answers', async () => {
    const r = await buildOpsReport(deps({ redisPing: () => new Promise(() => {}) }), NOW);
    expect(codes(r)).toEqual(['redis_down']);
    expect(r.redis.error).toContain('timed out');
  }, 10_000);
});

describe('error buffer', () => {
  it('keeps recent lines and filters by age', () => {
    clearErrors();
    recordError('old', new Date(Date.now() - 2 * 3600_000));
    recordError('new');
    expect(recentErrors(3600_000).map((e) => e.message)).toEqual(['new']);
    expect(recentErrors().length).toBe(2);
  });
});
