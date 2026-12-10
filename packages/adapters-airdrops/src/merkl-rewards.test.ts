import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chainId, evmChainId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  constantFetch,
  describeRewardClaimsContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { REWARDS_ACCOUNT, REWARDS_CHAINS, REWARDS_UNKNOWN } from './fixture-inputs.ts';
import { MerklRewards } from './merkl-rewards.ts';

const recorded = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/merkl-rewards.json'), 'utf8'),
) as { exchanges: RecordedExchange[] };

const rewards = (fetch: FetchFn) =>
  new MerklRewards({
    http: new HttpClient(new ProviderGate('merkl', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), { fetch }),
  });

const CHAINS = REWARDS_CHAINS.map(evmChainId);

describeRewardClaimsContract('Merkl', {
  create: rewards,
  fetch: replayFetch(recorded.exchanges),
  account: REWARDS_ACCOUNT,
  unknown: REWARDS_UNKNOWN,
  chains: CHAINS,
});

const ZARP_ADDRESS = '0xb755506531786C8aC63B756BaB1ac387bACB0C04';
const reward = (over: Record<string, unknown> = {}) => ({
  distributionChainId: 1,
  amount: '5000000000000000000',
  claimed: '2000000000000000000',
  pending: '250000000000000000',
  token: { chainId: 1, address: ZARP_ADDRESS, decimals: 18, symbol: 'ZARP', price: 0.5 },
  ...over,
});
const answer = (...items: unknown[]) => [{ chain: { id: 1 }, rewards: items }];

/** Answers each request with what `reply` says for its networks, and notes the networks asked. */
function byChains(reply: (ids: string) => { status: number; body: unknown }) {
  const asked: string[] = [];
  const fetch: FetchFn = (url) => {
    const ids = new URL(url).searchParams.get('chainId') ?? '';
    asked.push(ids);
    const { status, body } = reply(ids);
    return Promise.resolve(jsonResponse(status, body));
  };
  return { asked, fetch };
}

const refusesBlast = (ids: string) =>
  ids.split(',').includes('81457')
    ? { status: 400, body: { detail: 'Chain 81457 not supported' } }
    : { status: 200, body: ids === '1' ? answer(reward()) : [] };

describe('MerklRewards', () => {
  it('leaves what was claimed out, keeps what is pending, exactly', async () => {
    const [read] = await rewards(constantFetch(200, answer(reward()))).rewards(REWARDS_ACCOUNT, CHAINS);
    expect(read).toEqual({
      chainId: 'eip155:1',
      assetId: `eip155:1/erc20:${ZARP_ADDRESS.toLowerCase()}`,
      symbol: 'ZARP',
      claimable: { raw: 3_000_000_000_000_000_000n, decimals: 18 },
      pending: { raw: 250_000_000_000_000_000n, decimals: 18 },
      priceUsd: '0.5',
    });
  });

  it('drops the rewards with nothing left and the tokens it cannot read', async () => {
    const done = reward({ claimed: '5000000000000000000', pending: '0' });
    const odd = reward({ token: { chainId: 1, address: ZARP_ADDRESS, symbol: 'X' } });
    const read = await rewards(constantFetch(200, answer(done, odd))).rewards(REWARDS_ACCOUNT, CHAINS);
    expect(read).toEqual([]);
  });

  it('has no price for a token Merkl does not price', async () => {
    const free = reward({ token: { chainId: 1, address: ZARP_ADDRESS, decimals: 18, symbol: 'NEW', price: 0 } });
    const [read] = await rewards(constantFetch(200, answer(free))).rewards(REWARDS_ACCOUNT, CHAINS);
    expect(read?.priceUsd).toBeNull();
  });

  it('asks one network at a time when one is not served, and then no more for it', async () => {
    const { asked, fetch } = byChains(refusesBlast);
    const provider = rewards(fetch);
    const chains = [1, 81457, 8453].map(evmChainId);
    expect(await provider.rewards(REWARDS_ACCOUNT, chains)).toHaveLength(1);
    expect(asked).toEqual(['1,81457,8453', '1', '81457', '8453']);
    await provider.rewards(REWARDS_ACCOUNT, chains);
    expect(asked.at(-1)).toBe('1,8453');
  });

  it('fails when no network at all is served', async () => {
    const provider = rewards(constantFetch(400, { detail: 'Address is invalid' }));
    await expect(provider.rewards(REWARDS_ACCOUNT, CHAINS)).rejects.toMatchObject({ kind: 'rejected' });
  });

  it('asks nothing for other networks or other addresses', async () => {
    const fail: FetchFn = () => Promise.reject(new Error('no request expected'));
    const solana = chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
    expect(await rewards(fail).rewards(REWARDS_ACCOUNT, [solana])).toEqual([]);
    expect(await rewards(fail).rewards('CYaM6djsbfQCL9d7zqwqKuThktWaHCzDTD7KnWgs6Est', CHAINS)).toEqual([]);
  });
});
