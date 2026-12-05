import { FOLLOWED_EVM_QUEUE, SMART_MONEY_JOB, SMART_MONEY_QUEUE } from '@defigents/jobs';
import type { Queue } from 'bullmq';
import { describe, expect, it } from 'vitest';
import { kickoffFollowed } from './follow-kickoff.ts';

function fakeQueue(added: [string, string, number][]): Queue {
  return {
    add: (name: string, _data: unknown, opts: { jobId: string; delay: number }) => {
      added.push([name, opts.jobId, opts.delay]);
      return Promise.resolve();
    },
  } as unknown as Queue;
}

describe('kickoffFollowed', () => {
  it('asks once per window for chains, moves, balances and curves, after the window ends', async () => {
    const added: [string, string, number][] = [];
    const queues = new Map([
      [FOLLOWED_EVM_QUEUE, fakeQueue(added)],
      [SMART_MONEY_QUEUE, fakeQueue(added)],
    ]);
    await kickoffFollowed(queues, 1_000_002_000);
    await kickoffFollowed(queues, 1_000_009_000);
    expect(added.slice(0, 4)).toEqual([
      [SMART_MONEY_JOB.discoverEvmChains, `kickoff-${SMART_MONEY_JOB.discoverEvmChains}-100000`, 9000],
      [SMART_MONEY_JOB.readEvmMoves, `kickoff-${SMART_MONEY_JOB.readEvmMoves}-100000`, 9000],
      [SMART_MONEY_JOB.readEvmBalances, `kickoff-${SMART_MONEY_JOB.readEvmBalances}-100000`, 9000],
      [SMART_MONEY_JOB.readCurves, `kickoff-${SMART_MONEY_JOB.readCurves}-100000`, 9000],
    ]);
    // Same window: same ids (the queue ignores them), shorter wait.
    expect(added[4]?.[1]).toBe(added[0]?.[1]);
    expect(added[4]?.[2]).toBe(2000);
    await kickoffFollowed(queues, 1_000_010_500);
    expect(added[8]?.[1]).toBe(`kickoff-${SMART_MONEY_JOB.discoverEvmChains}-100001`);
  });
});
