import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evmChainId, walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import {
  constantFetch,
  describeLiveHoldingsContract,
  ManualClock,
  replayFetch,
  TEST_API_KEY,
  type AdapterFactory,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { findEvmChain } from './chains.ts';
import { LIVE_CASE, LIVE_TOKENS } from './live-holdings-case.ts';
import { EvmLiveHoldings } from './live-holdings.ts';
import { drpcUrl } from './rpc.ts';

/** Recorded by scripts/record-live.ts on a public, well-known address. */
const fixtures = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../fixtures/drpc-live.json'), 'utf8'),
) as RecordedExchange[];

const create: AdapterFactory<EvmLiveHoldings> = (fetch, clock) =>
  new EvmLiveHoldings({
    id: 'drpc-live',
    http: new HttpClient(new ProviderGate('drpc', DEFAULT_GATE_POLICY, { clock }), {
      fetch,
      detectRateLimit: isJsonRpcRateLimit,
    }),
    url: drpcUrl(TEST_API_KEY),
  });

const NATIVE = findEvmChain(LIVE_CASE.chain)?.nativeAsset ?? LIVE_TOKENS.usdc;

describeLiveHoldingsContract('EvmLiveHoldings (dRPC)', {
  create,
  fixtures,
  request: LIVE_CASE,
  expected: {
    [NATIVE]: 159_412_306_977_852_921n,
    [LIVE_TOKENS.usdc]: 158_163_265n,
    [LIVE_TOKENS.usdt]: 266_155_842n,
    [LIVE_TOKENS.arb]: 23_671_066_717_268_252_605n,
  },
  unreadable: LIVE_TOKENS.notToken,
  unsupportedChain: evmChainId(5000),
  rateLimitBody: { jsonrpc: '2.0', id: 1, error: { code: 429, message: 'rate limit exceeded' } },
});

describe('EvmLiveHoldings', () => {
  it('reads the whole wallet with one call to the node', () => {
    expect(fixtures).toHaveLength(1);
  });

  it('asks a token once, however it is written, and never one of another chain', async () => {
    const { chain, wallet } = LIVE_CASE;
    const elsewhere = `${evmChainId(1)}/erc20:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48` as typeof NATIVE;
    const tokens = [...LIVE_CASE.tokens, LIVE_TOKENS.usdc, elsewhere];
    const held = await create(replayFetch(fixtures), new ManualClock()).liveHoldings({ wallet, chain, tokens });
    expect(held.size).toBe(4);
  });

  it('refuses a wallet of another family, and an answer that is not a Multicall3', async () => {
    const solana = walletAddress('solana', '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM');
    const reader = create(constantFetch(200, { jsonrpc: '2.0', id: 1, result: '0x' }), new ManualClock());
    await expect(reader.liveHoldings({ ...LIVE_CASE, wallet: solana })).rejects.toMatchObject({ kind: 'rejected' });
    await expect(reader.liveHoldings(LIVE_CASE)).rejects.toMatchObject({ kind: 'invalid-response' });
  });
});
