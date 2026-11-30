import type { AssetInfo } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { sweepSpam } from './portfolio-jobs.ts';

const fetchedAt = new Date('2026-11-30T00:00:00Z');
const asset = (id: string, symbol: string): AssetInfo => ({
  assetId: id as AssetInfo['assetId'],
  symbol,
  provenance: { source: 'spam-heuristic', fetchedAt },
});

describe('sweepSpam', () => {
  it('flags only the unjudged assets the heuristic recognises', async () => {
    const saved: AssetInfo[] = [];
    const flagged = await sweepSpam({
      unjudgedAssets: () =>
        Promise.resolve([asset('eip155:1/erc20:0x01', 'EꓔH'), asset('eip155:1/erc20:0x02', 'USDC')]),
      saveAssets: (assets) => {
        saved.push(...assets);
        return Promise.resolve();
      },
    });
    expect(flagged).toBe(1);
    expect(saved.map((a) => [a.assetId, a.spam])).toEqual([['eip155:1/erc20:0x01', true]]);
  });
});
