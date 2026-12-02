/**
 * Records the yield pools fixture, calling DefiLlama ONCE (no key needed), then keeps a sample:
 * the pools the tests name, a few of every supported chain, pools of other chains and small ones
 * (the full answer is about 11 MB). Run manually: `pnpm --filter @defigents/adapters-prices record-fixtures:yields`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decimal } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { DefiLlamaYields } from '../src/index.ts';

type Json = Record<string, unknown>;
const PER_CHAIN = 3;
const NAMED = new Set(['aave-v3|Base|USDC', 'lido|Ethereum|STETH', 'uniswap-v3|Ethereum|USDC-WETH']);

function sample(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as { data?: Json[] } | null;
  if (!body?.data) return exchange;
  const perChain = new Map<string, number>();
  const kept = body.data.filter((pool) => {
    const key = `${String(pool.project)}|${String(pool.chain)}|${String(pool.symbol)}`;
    if (NAMED.has(key)) return true;
    const chain = String(pool.chain);
    const seen = perChain.get(chain) ?? 0;
    if (seen >= PER_CHAIN) return false;
    perChain.set(chain, seen + 1);
    return true;
  });
  // Only the fields the adapter reads.
  const fields = [
    'pool',
    'chain',
    'project',
    'symbol',
    'tvlUsd',
    'apy',
    'apyBase',
    'apyReward',
    'stablecoin',
    'ilRisk',
    'underlyingTokens',
  ];
  const trimmed = kept.map((pool) => Object.fromEntries(fields.filter((f) => f in pool).map((f) => [f, pool[f]])));
  return { ...exchange, response: { ...exchange.response, body: { status: 'success', data: trimmed } } };
}

const recorder = recordingFetch([]);
const yields = new DefiLlamaYields({
  http: new HttpClient(new ProviderGate('defillama-yields', DEFAULT_GATE_POLICY), {
    fetch: recorder.fetch,
    timeoutMs: 60_000,
  }),
});
const pools = await yields.getPools(decimal('1000000'));
console.warn(`pools over 1M USD on our chains: ${String(pools.length)}`);
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'defillama-yields.json'), `${JSON.stringify(recorder.exchanges.map(sample), null, 2)}\n`);
console.warn('saved fixtures/defillama-yields.json');
