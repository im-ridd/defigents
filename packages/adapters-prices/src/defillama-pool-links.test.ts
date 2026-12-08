import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  describePoolLinkProviderContract,
  ManualClock,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { DefiLlamaPoolLinks } from './defillama-pool-links.ts';

const fixtures = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/defillama-pool-links.json'), 'utf8'),
) as RecordedExchange[];

const AAVE_WEETH = 'db678df9-3281-4bc2-a8bb-01160ffd6d48';
const UNISWAP_WETH_USDC = 'b99bcdf5-1350-4269-981e-0e9b5cccb007';
const GMX = '5b8c0691-b9ff-4d82-97e4-19a1247e6dbf';
const UNKNOWN = '00000000-0000-0000-0000-000000000000';

const create = (fetch: FetchFn) =>
  new DefiLlamaPoolLinks({
    http: new HttpClient(new ProviderGate('defillama-pool-links', DEFAULT_GATE_POLICY, { clock: new ManualClock() }), {
      fetch,
    }),
  });

describePoolLinkProviderContract('DefiLlama pool links', {
  create,
  fixtures,
  linked: [AAVE_WEETH, UNISWAP_WETH_USDC, GMX],
  unknown: UNKNOWN,
});

/** The recorded answer for a pool, with its link replaced. */
const withUrl = (url: unknown): RecordedExchange[] => {
  const [first] = fixtures;
  if (!first) throw new Error('empty fixture');
  const body = first.response.body as { data: Record<string, unknown>[] };
  const data = body.data.map((pool) => ({ ...pool, url }));
  return [{ ...first, response: { ...first.response, body: { ...body, data } } }];
};

describe('DefiLlamaPoolLinks', () => {
  it('reads the deposit page of the pool', async () => {
    expect(await create(replayFetch(fixtures)).getDepositUrl(AAVE_WEETH)).toBe(
      'https://app.aave.com/reserve-overview/?underlyingAsset=0xcd5fe23c85820f7b72d0926fc9b05b43e359b7ee&marketName=proto_mainnet_v3',
    );
  });

  it('encodes the raw JSON some links carry', async () => {
    const url = await create(replayFetch(fixtures)).getDepositUrl(UNISWAP_WETH_USDC);
    expect(url).toContain('&chain=base&fee={%22feeAmount%22:3000}');
  });

  it.each([
    // eslint-disable-next-line sonarjs/no-clear-text-protocols -- checks that a plain http link is refused
    ['plain http', 'http://app.aave.com/'],
    ['a script', 'javascript:alert(1)'],
    ['a relative path', '/yields/pool'],
    ['an endless link', `https://app.aave.com/?q=${'a'.repeat(3000)}`],
    ['no link', null],
  ])('keeps no link for %s', async (_label, url) => {
    expect(await create(replayFetch(withUrl(url))).getDepositUrl(AAVE_WEETH)).toBeNull();
  });
});
