/**
 * Records the public lists of the coins NEAR Intents and Relay swap (docs/piani/fase-swap-4.md), ONCE. Run
 * manually: `pnpm --filter @defigents/adapters-deposit-swaps record-coin-lists`. It needs no key and no address.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEPOSIT_SWAP_COINS, parseAssetId } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { preciseJson, type RecordedExchange } from '@defigents/providers/testing';
import { NearIntentsCoins } from '../src/coin-lists.ts';
import { RelayCoins } from '../src/relay-coins.ts';

/** Enough of each kind of network; the whole lists are hundreds of kilobytes. */
const NEAR_NETWORKS = new Set([
  'near',
  'starknet',
  'eth',
  'arb',
  'bsc',
  'gnosis',
  'btc',
  'ltc',
  'doge',
  'sol',
  'tron',
  'ton',
  'xrp',
  'stellar',
  'sui',
  'aptos',
  'cardano',
  'zec',
  'bch',
  'dash',
]);
const RELAY_NETWORKS = new Set([
  1, 100, 137, 5042, 8453, 42161, 1337, 537724, 8253038, 9286185, 224235520, 728126428, 792703809,
]);
/** What nobody reads: contracts, fees and addresses of the service. */
const UNREAD = [
  'contracts',
  'solverAddresses',
  'protocol',
  'solverCurrencies',
  'baseFees',
  'tags',
  'httpRpcUrl',
  'wsRpcUrl',
];

type Item = Readonly<Record<string, unknown>> & { readonly blockchain?: string };
function shorter(url: string, body: unknown): unknown {
  if (Array.isArray(body)) {
    return (body as Item[]).filter((t) => t.blockchain === undefined || NEAR_NETWORKS.has(t.blockchain));
  }
  if (!url.endsWith('/chains')) return body;
  const { chains } = body as { chains: Item[] };
  return {
    chains: chains
      .filter((chain) => RELAY_NETWORKS.has(Number(chain.id)))
      .map((chain) => Object.fromEntries(Object.entries(chain).filter(([key]) => !UNREAD.includes(key)))),
  };
}

const exchanges: RecordedExchange[] = [];
/** The adapters see the shortened answers too: what they ask next must be the same in the tests. */
const recorder: FetchFn = async (url, init) => {
  const response = await fetch(url, init);
  const body = shorter(url, await response.json());
  const asked = typeof init.body === 'string' ? { body: JSON.parse(init.body) as unknown } : {};
  exchanges.push({
    request: { method: init.method ?? 'GET', url, ...asked },
    response: { status: response.status, body },
  });
  return new Response(JSON.stringify(body), { status: response.status });
};
const http = (service: string): HttpClient =>
  new HttpClient(new ProviderGate(service, DEFAULT_GATE_POLICY), { fetch: recorder });

const near = await new NearIntentsCoins({ http: http('near-intents') }).list();
const relay = new RelayCoins({ http: http('relay') });
const listed = await relay.list([]);
const known = new Set(listed.filter((coin) => coin.logoUrl !== null).map((coin) => coin.asset));
const unknown = [...near, ...listed].map((coin) => coin.asset).filter((asset) => !known.has(asset));
const logos = await relay.logos([...new Set(unknown)].slice(0, 30));
console.warn(
  `near-intents ${near.length}, relay ${listed.length} (${listed.filter((c) => c.takesDeposits).length} taken), logos ${logos.size} of 30`,
);

const { chainId: arbitrum } = parseAssetId(DEPOSIT_SWAP_COINS.usdcArbitrum.asset);
// WBTC by name on one network, the same by contract on any, and a name that many have.
const found = [
  await relay.find('wbtc', arbitrum),
  await relay.find('0x2F2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', null),
  await relay.find('pepe', null),
  // One Relay does not vouch for.
  await relay.find('0x23ef53ba022a887f91a4f41f6e3703914def0c84', null),
];
console.warn(`found ${found.map((coins) => String(coins.length)).join(', ')}`);

const data = { recordedAt: new Date().toISOString(), exchanges };
writeFileSync(resolve(import.meta.dirname, '../fixtures/coin-lists.json'), `${preciseJson(data, 1)}\n`);
