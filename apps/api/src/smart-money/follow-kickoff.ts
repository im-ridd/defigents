import { FOLLOW_KICKOFF, kickoffSchedule } from '@defigents/jobs';
import type { Queue } from 'bullmq';

/**
 * When a workspace follows a new address, the worker reads it within seconds instead of at the next
 * round (ADR 0032): its chains, EVM moves and balances, Hyperliquid curves. Follows of the same few
 * seconds share one job of each kind.
 */
export async function kickoffFollowed(queues: ReadonlyMap<string, Queue>, now = Date.now()): Promise<void> {
  for (const { queue, job } of FOLLOW_KICKOFF) {
    const { jobId, delay } = kickoffSchedule(job, now);
    await queues.get(queue)?.add(job, {}, { jobId, delay, removeOnComplete: true, removeOnFail: true });
  }
}
