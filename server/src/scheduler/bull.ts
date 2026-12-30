import { Queue } from 'bullmq';
import { config } from '../config.js';
import { createRedis } from '../lib/redis.js';
import type { NotifyJobData, QueueLike } from './queue.js';
import { mongoQueue } from './mongoQueue.js';

let queue: Queue<NotifyJobData> | null = null;

/** The alert job queue: MongoDB by default, BullMQ on Redis only with QUEUE_DRIVER=bull. */
export function getQueue(): QueueLike {
  if (config.queueDriver === 'mongo') return mongoQueue;
  if (!queue) queue = new Queue<NotifyJobData>(config.queueName, { connection: createRedis() });
  return queue as unknown as QueueLike;
}

/** The real BullMQ queue, for the ops check (job counts, failed jobs, Redis ping). */
export function getBullQueue(): Queue<NotifyJobData> {
  getQueue();
  return queue!;
}

export async function closeQueue() {
  await queue?.close();
  queue = null;
}
