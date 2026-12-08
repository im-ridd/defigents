import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { POOL_LINK_MAX_AGE_MS, POOL_LINKS_PER_RUN, refreshPoolLinks, type PoolLinkAnswer } from './pool-links.ts';

const NOW = Date.UTC(2026, 11, 8);
const LINKS: Readonly<Record<string, string | null>> = { a: 'https://app.aave.com/a', b: null };

function run(pools: readonly string[], fail?: string) {
  const asked: { staleBefore: Date; limit: number }[] = [];
  const saved: { source: string; links: readonly PoolLinkAnswer[] }[] = [];
  const result = refreshPoolLinks({
    provider: {
      id: 'test-links',
      getDepositUrl: (poolId) =>
        poolId === fail
          ? Promise.reject(new ProviderError('test-links', 'rate-limited', 'too many'))
          : Promise.resolve(LINKS[poolId] ?? null),
    },
    due: (staleBefore, limit) => {
      asked.push({ staleBefore, limit });
      return Promise.resolve(pools);
    },
    save: (source, links) => {
      saved.push({ source, links });
      return Promise.resolve(links.length);
    },
    now: () => NOW,
  });
  return { result, asked, saved };
}

describe('refreshPoolLinks', () => {
  it('asks each due pool and saves the answers, the missing pages too', async () => {
    const { result, asked, saved } = run(['a', 'b']);
    expect(await result).toBe(2);
    expect(asked).toEqual([{ staleBefore: new Date(NOW - POOL_LINK_MAX_AGE_MS), limit: POOL_LINKS_PER_RUN }]);
    expect(saved).toEqual([
      {
        source: 'test-links',
        links: [
          { poolId: 'a', url: 'https://app.aave.com/a' },
          { poolId: 'b', url: null },
        ],
      },
    ]);
  });

  it('saves nothing when no pool is due', async () => {
    const { result, saved } = run([]);
    expect(await result).toBe(0);
    expect(saved).toEqual([]);
  });

  it('on a failure keeps what was read, stops, and fails the job', async () => {
    const { result, saved } = run(['a', 'c', 'b'], 'c');
    await expect(result).rejects.toBeInstanceOf(ProviderError);
    expect(saved).toEqual([{ source: 'test-links', links: [{ poolId: 'a', url: 'https://app.aave.com/a' }] }]);
  });
});
