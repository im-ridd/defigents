/**
 * Records the yield pools fixture (no key needed): DefiLlama Yields ONCE, then a sample of the
 * answer (the pools the tests name, a few of every supported chain, pools of other chains and
 * small ones: the full answer is about 11 MB) with the loans of the sampled pools, then the
 * DefiLlama Coins requests the adapter makes
 * for the sampled pools. Run manually: `pnpm --filter @defigents/adapters-prices record-fixtures:yields`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decimal } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { recordingFetch, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { DEFILLAMA_LOANS_URL, DEFILLAMA_YIELDS_URL, DefiLlamaYields } from '../src/index.ts';

type Json = Record<string, unknown>;
const PER_CHAIN = 3;
const NAMED = new Set([
  'aave-v3|Base|USDC',
  'aave-v3|Arbitrum|WETH',
  'lido|Ethereum|STETH',
  'uniswap-v3|Ethereum|USDC-WETH',
  'jito-liquid-staking|Solana|JITOSOL',
  'sky-lending|Ethereum|STUSDS',
  // Mostly paid in reward tokens (block 3e-3).
  'curve-dex|Ethereum|BOLD-USDC',
  // Its loans are in another coin: the cost is not of the token deposited.
  'morpho-blue|Base|CBBTC',
]);
// Only the fields the adapter reads.
const FIELDS = [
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
  'poolMeta',
  'apyMean30d',
  'count',
  'outlier',
  'rewardTokens',
];
const LOAN_FIELDS = ['pool', 'apyBaseBorrow', 'apyRewardBorrow', 'mintedCoin'];

const only = (item: Json, fields: readonly string[]): Json =>
  Object.fromEntries(fields.filter((f) => f in item).map((f) => [f, item[f]]));

function sample(pools: readonly Json[]): Json[] {
  const perChain = new Map<string, number>();
  const kept = pools.filter((pool) => {
    const key = `${String(pool.project)}|${String(pool.chain)}|${String(pool.symbol)}`;
    if (NAMED.has(key)) return true;
    const chain = String(pool.chain);
    const seen = perChain.get(chain) ?? 0;
    if (seen >= PER_CHAIN) return false;
    perChain.set(chain, seen + 1);
    return true;
  });
  return kept.map((pool) => only(pool, FIELDS));
}

const answer = (await (await fetch(DEFILLAMA_YIELDS_URL)).json()) as { data?: Json[] };
const kept = sample(answer.data ?? []);
const yieldsExchange: RecordedExchange = {
  request: { method: 'GET', url: DEFILLAMA_YIELDS_URL },
  response: { status: 200, body: { status: 'success', data: kept } },
};
const ids = new Set(kept.map((pool) => pool.pool));
const loans = (await (await fetch(DEFILLAMA_LOANS_URL)).json()) as Json[];
const loansExchange: RecordedExchange = {
  request: { method: 'GET', url: DEFILLAMA_LOANS_URL },
  response: {
    status: 200,
    body: loans.filter((loan) => ids.has(loan.pool)).map((loan) => only(loan, LOAN_FIELDS)),
  },
};

// The adapter runs on the sample; the coins it asks for are read live and recorded.
const coins = recordingFetch([]);
const sampled = replayFetch([yieldsExchange, loansExchange]);
const SAMPLED = new Set([DEFILLAMA_YIELDS_URL, DEFILLAMA_LOANS_URL]);
const fetchFn: FetchFn = (url, init) => (SAMPLED.has(url) ? sampled(url, init) : coins.fetch(url, init));
const client = (service: string) =>
  new HttpClient(new ProviderGate(service, DEFAULT_GATE_POLICY), { fetch: fetchFn, timeoutMs: 60_000 });
const yields = new DefiLlamaYields({ http: client('defillama-yields'), coinsHttp: client('defillama') });
const pools = await yields.getPools(decimal('1000000'));
console.warn(`sampled pools over 1M USD on our chains: ${String(pools.length)}`);

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(
  resolve(dir, 'defillama-yields.json'),
  `${JSON.stringify([yieldsExchange, loansExchange, ...coins.exchanges], null, 2)}\n`,
);
console.warn('saved fixtures/defillama-yields.json');
