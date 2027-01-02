import type { SwapFeeHolder } from '@defigents/core';
import { LOOKUP_JOB, swapFeesHeldResult } from '@defigents/jobs';
import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';
import { createLookupProcessor } from './lookup-jobs.ts';

vi.mock('../log.ts', () => ({ log: { warn: vi.fn() }, errorText: String }));

const ACCOUNT = `0x${'ab'.repeat(20)}`;
const holder = (id: string, held: SwapFeeHolder['held']): SwapFeeHolder => ({ id, held });
const ask = (swapFeeHolders: readonly SwapFeeHolder[] | undefined, account: string): Promise<unknown> =>
  createLookupProcessor({ names: [], directories: [], swapFeeHolders })({
    name: LOOKUP_JOB.swapFeesHeld,
    data: { account },
  } as unknown as Job);

describe('our fee held by the services', () => {
  it('is told service by service, and one that is away does not hide the others', async () => {
    const asked: string[] = [];
    const holders = [
      holder('near-intents', (account) => {
        asked.push(account);
        // More than a JSON number can hold.
        return Promise.resolve([{ symbol: 'NEAR', decimals: 24, units: 123_456_789_012_345_678_901n }]);
      }),
      holder('relay', () => Promise.reject(new Error('down'))),
    ];
    expect(swapFeesHeldResult.parse(await ask(holders, ACCOUNT))).toEqual({
      services: [
        { id: 'near-intents', held: [{ symbol: 'NEAR', decimals: 24, units: '123456789012345678901' }] },
        { id: 'relay', held: null },
      ],
    });
    expect(asked).toEqual([ACCOUNT]);
  });

  it('asks nobody for an account that is not one', async () => {
    await expect(ask([], 'somebody')).rejects.toThrow();
    await expect(ask(undefined, ACCOUNT)).rejects.toThrow(/no swap fee holders/u);
  });
});
