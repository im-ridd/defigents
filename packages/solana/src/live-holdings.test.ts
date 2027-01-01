import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, walletAddress, type AssetId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  describeLiveHoldingsContract,
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  type AdapterFactory,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { SOL, SOLANA_MAINNET, SOLANA_PUBLIC_RPC, splToken } from './chain.ts';
import { SolanaLiveHoldings } from './live-holdings.ts';
import { PUBLIC_SOLANA_WALLET } from './test-wallet.ts';

/** Recorded by scripts/record-live.ts on a public, well-known address, its token accounts cut to ten. */
const fixtures = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/solana-live.json'), 'utf8'),
) as RecordedExchange[];

const create: AdapterFactory<SolanaLiveHoldings> = (fetch, clock) =>
  new SolanaLiveHoldings({
    id: 'solana-live',
    http: new HttpClient(new ProviderGate('solana-live', DEFAULT_GATE_POLICY, { clock }), {
      fetch,
      detectRateLimit: isJsonRpcRateLimit,
      preciseIntegers: true,
    }),
    url: SOLANA_PUBLIC_RPC,
  });

const wallet = walletAddress('solana', PUBLIC_SOLANA_WALLET);

function recordedLamports(): bigint {
  const exchange = fixtures.find((e) => JSON.stringify(e.request.body).includes('getBalance'));
  return BigInt((exchange?.response.body as { result: { value: number | bigint } }).result.value);
}

/** A mint the wallet does not hold: the wrapped SOL one, absent from the fixture. */
const NOT_HELD = splToken('So11111111111111111111111111111111111111112');

describeLiveHoldingsContract('SolanaLiveHoldings (public RPC)', {
  create,
  fixtures,
  request: { wallet, chain: SOLANA_MAINNET, tokens: [NOT_HELD] },
  expected: { [SOL]: recordedLamports(), [NOT_HELD]: 0n },
  unsupportedChain: evmChainId(1),
  rateLimitBody: { jsonrpc: '2.0', id: 1, error: { code: 429, message: 'Too many requests for a specific RPC call' } },
});

describe('SolanaLiveHoldings', () => {
  const FUNGIBLE = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const NFT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

  /** A node whose wallet holds 5 lamports, 7 units of a token and one NFT; the methods asked are kept. */
  function node(): { fetch: FetchFn; bodies: string[] } {
    const bodies: string[] = [];
    const account = (mint: string, amount: string, decimals: number) => ({
      account: { data: { parsed: { info: { mint, tokenAmount: { amount, decimals } } } } },
    });
    const fetch: FetchFn = (_url, init) => {
      const body = typeof init.body === 'string' ? init.body : '';
      bodies.push(body);
      let result: unknown = { value: 5 };
      if (body.includes('getTokenAccountsByOwner')) {
        const first = bodies.filter((b) => b.includes('getTokenAccountsByOwner')).length === 1;
        result = { value: first ? [account(FUNGIBLE, '7', 6), account(NFT, '1', 0)] : [] };
      }
      return Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, result }));
    };
    return { fetch, bodies };
  }

  const look = (fetch: FetchFn, tokens: AssetId[]): Promise<ReadonlyMap<AssetId, bigint>> =>
    create(fetch, new ManualClock()).liveHoldings({ wallet, chain: SOLANA_MAINNET, tokens });

  it('lists every token without being told, NFTs aside, at the confirmed state', async () => {
    const { fetch, bodies } = node();
    expect(await look(fetch, [])).toEqual(
      new Map([
        [SOL, 5n],
        [splToken(FUNGIBLE), 7n],
      ]),
    );
    expect(bodies).toHaveLength(3);
    expect(bodies.every((b) => b.includes('"commitment":"confirmed"'))).toBe(true);
  });

  it('counts the token accounts that are open and empty', async () => {
    const empty = {
      account: { data: { parsed: { info: { mint: FUNGIBLE, tokenAmount: { amount: '0', decimals: 6 } } } } },
    };
    const fetch: FetchFn = (_url, init) => {
      const value = typeof init.body === 'string' && init.body.includes('getBalance') ? 5 : [empty];
      return Promise.resolve(jsonResponse(200, { jsonrpc: '2.0', id: 1, result: { value } }));
    };
    const reader = create(fetch, new ManualClock());
    const look = { wallet, chain: SOLANA_MAINNET, tokens: [splToken(FUNGIBLE)] };
    // One in each token program.
    expect(await reader.holdingsAndAccounts(look)).toEqual({
      holdings: new Map([
        [SOL, 5n],
        [splToken(FUNGIBLE), 0n],
      ]),
      emptyAccounts: 2,
    });
  });

  it('keeps an NFT the balances already count', async () => {
    expect((await look(node().fetch, [splToken(NFT)])).get(splToken(NFT))).toBe(1n);
  });
});
