import { EventEmitter } from 'node:events';
import { Schema, model } from 'mongoose';
import type { NotifyJobData, QueueLike } from './queue.js';

/**
 * The alert job queue, kept in MongoDB.
 *
 * It replaced BullMQ on Redis: BullMQ polls Redis all the time even when idle, which used up the free
 * Upstash plan (500,000 requests a month), and then every alert, reminder and Telegram squad pick failed.
 * The database is already there and has no request cap, and a few jobs a day need nothing more.
 *
 * Same semantics the scheduler relies on: a jobId is unique (adding an existing id is a no-op), delayed jobs
 * run at runAt, failed jobs retry with exponential backoff, and an "active" job can't be removed.
 */

export type JobState = 'delayed' | 'active' | 'completed' | 'failed';

const queueJobSchema = new Schema(
  {
    jobId: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    data: { type: Schema.Types.Mixed, required: true },
    runAt: { type: Date, required: true },
    state: { type: String, enum: ['delayed', 'active', 'completed', 'failed'], default: 'delayed' },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 1 },
    backoffMs: { type: Number, default: 5_000 },
    lockedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    /** Kept until then (completed: 7 days, failed: 30 days), then MongoDB removes it. */
    expireAt: { type: Date, default: null },
    error: { type: String, default: '' },
  },
  { timestamps: true },
);
queueJobSchema.index({ state: 1, runAt: 1 });
queueJobSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });
export const QueueJob = model('QueueJob', queueJobSchema);

/** In-process wake-up: an immediate job is picked up at once instead of on the next poll. */
const wake = new EventEmitter();

type AddOpts = Parameters<QueueLike['add']>[2];

export const mongoQueue: QueueLike & {
  counts(): Promise<Record<string, number>>;
  failed(limit: number): Promise<{ id: string; failedReason: string; finishedOn: number | undefined; attemptsMade: number }[]>;
  retryFailed(maxAgeMs: number, limit: number): Promise<number>;
} = {
  async add(name: string, data: NotifyJobData, opts: AddOpts) {
    const backoff = opts.backoff as { delay?: number } | undefined;
    try {
      await QueueJob.create({
        jobId: opts.jobId, name, data, runAt: new Date(Date.now() + Math.max(0, opts.delay ?? 0)),
        maxAttempts: opts.attempts ?? 1, backoffMs: backoff?.delay ?? 5_000,
      });
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e; // same jobId already queued: like BullMQ, keep the first
    }
    if ((opts.delay ?? 0) <= 1_000) wake.emit('job');
    return { id: opts.jobId };
  },
  async remove(jobId: string) {
    return QueueJob.deleteOne({ jobId, state: { $ne: 'active' } });
  },
  async getJob(jobId: string) {
    const j = await QueueJob.findOne({ jobId }).select('state').lean();
    if (!j) return null;
    return {
      getState: async () => ((await QueueJob.findOne({ jobId }).select('state').lean())?.state ?? 'unknown') as string,
      remove: () => QueueJob.deleteOne({ jobId, state: { $ne: 'active' } }),
    };
  },
  async counts() {
    const rows = await QueueJob.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$state', n: { $sum: 1 } } }]);
    const c: Record<string, number> = { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 };
    for (const r of rows) c[r._id] = r.n;
    return c;
  },
  async failed(limit: number) {
    const rows = await QueueJob.find({ state: 'failed' }).sort({ finishedAt: -1 }).limit(limit).lean();
    return rows.map((j) => ({ id: j.jobId, failedReason: j.error ?? '', finishedOn: j.finishedAt?.getTime(), attemptsMade: j.attempts ?? 0 }));
  },
  async retryFailed(maxAgeMs: number, limit: number) {
    const since = new Date(Date.now() - maxAgeMs);
    const rows = await QueueJob.find({ state: 'failed', finishedAt: { $gte: since } }).sort({ finishedAt: -1 }).limit(limit).select('_id').lean();
    if (!rows.length) return 0;
    await QueueJob.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $set: { state: 'delayed', runAt: new Date(), attempts: 0, expireAt: null, error: '' } });
    wake.emit('job');
    return rows.length;
  },
};

/** A job is active this long without finishing (the server restarted mid-send): it goes back in the queue. */
const STALE_MS = 5 * 60_000;

/**
 * Run due jobs: check every `pollMs`, and at once when an immediate job is added in this process.
 * Up to `concurrency` jobs run together. Returns a handle with isRunning() and close().
 */
export function startMongoWorker(process: (data: NotifyJobData, jobId: string) => Promise<unknown>, opts: { pollMs?: number; concurrency?: number } = {}) {
  const pollMs = opts.pollMs ?? 3_000;
  const concurrency = opts.concurrency ?? 10;
  let running = true;
  let busy = 0;
  let draining = false;

  async function claim() {
    return QueueJob.findOneAndUpdate(
      { state: 'delayed', runAt: { $lte: new Date() } },
      { $set: { state: 'active', lockedAt: new Date() }, $inc: { attempts: 1 } },
      { sort: { runAt: 1 }, new: true },
    ).lean();
  }

  async function runOne(job: NonNullable<Awaited<ReturnType<typeof claim>>>) {
    busy += 1;
    try {
      await process(job.data as NotifyJobData, job.jobId);
      const now = new Date();
      await QueueJob.updateOne({ _id: job._id }, { $set: { state: 'completed', finishedAt: now, lockedAt: null, expireAt: new Date(now.getTime() + 7 * 86_400_000) } });
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      const now = new Date();
      if ((job.attempts ?? 1) < (job.maxAttempts ?? 1)) {
        const wait = (job.backoffMs ?? 5_000) * 2 ** ((job.attempts ?? 1) - 1);
        await QueueJob.updateOne({ _id: job._id }, { $set: { state: 'delayed', runAt: new Date(now.getTime() + wait), lockedAt: null, error: msg } });
        console.warn(`[worker] job ${job.jobId} failed (try ${job.attempts}/${job.maxAttempts}), retrying in ${Math.round(wait / 1000)}s: ${msg}`);
      } else {
        await QueueJob.updateOne({ _id: job._id }, { $set: { state: 'failed', finishedAt: now, lockedAt: null, error: msg, expireAt: new Date(now.getTime() + 30 * 86_400_000) } });
        console.error(`[worker] job ${job.jobId} failed:`, msg);
      }
    } finally {
      busy -= 1;
    }
  }

  async function drain() {
    if (draining || !running) return;
    draining = true;
    try {
      while (running && busy < concurrency) {
        const job = await claim();
        if (!job) break;
        void runOne(job).then(() => { void drain(); });
      }
    } catch (e) {
      console.warn('[worker] queue poll failed:', (e as Error).message);
    } finally {
      draining = false;
    }
  }

  async function unstick() {
    await QueueJob.updateMany({ state: 'active', lockedAt: { $lt: new Date(Date.now() - STALE_MS) } }, { $set: { state: 'delayed', runAt: new Date(), lockedAt: null } }).catch(() => undefined);
  }

  const onWake = () => { void drain(); };
  wake.on('job', onWake);
  const timer = setInterval(() => { void drain(); }, pollMs);
  const staleTimer = setInterval(() => { void unstick(); }, 60_000);
  timer.unref?.();
  staleTimer.unref?.();
  void unstick().then(drain);
  console.log(`[worker] listening on the MongoDB job queue (every ${pollMs / 1000}s)`);

  return {
    isRunning: () => running,
    async close() {
      running = false;
      clearInterval(timer);
      clearInterval(staleTimer);
      wake.off('job', onWake);
    },
  };
}
