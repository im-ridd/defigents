/**
 * Records the public lists of the coins NEAR Intents and Relay swap (docs/piani/fase-swap-4.md), ONCE. Run
 * manually: `pnpm --filter @defigents/adapters-deposit-swaps record-coin-lists`. It needs no key and no address.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch } from '@defigents/providers/testing';
import { NearIntentsCoins, RelayCoins } from '../src/coin-lists.ts';

/** Enough of each kind of network; the whole lists are hundreds of kilobytes. */
const NEAR_NETWORKS = new Set([
  'near',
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
function shorter(body: unknown): unknown {
  if (Array.isArray(body)) {
    return (body as Item[]).filter((t) => t.blockchain === undefined || NEAR_NETWORKS.has(t.blockchain));
  }
  const { chains } = body as { chains: Item[] };
  return {
    chains: chains
      .filter((chain) => RELAY_NETWORKS.has(Number(chain.id)))
      .map((chain) => Object.fromEntries(Object.entries(chain).filter(([key]) => !UNREAD.includes(key)))),
  };
}

const recorder = recordingFetch([]);
const http = (service: string): HttpClient =>
  new HttpClient(new ProviderGate(service, DEFAULT_GATE_POLICY), { fetch: recorder.fetch });

const near = await new NearIntentsCoins({ http: http('near-intents') }).list();
const relay = new RelayCoins({ http: http('relay') });
const listed = await relay.list();
const known = new Set(listed.filter((coin) => coin.logoUrl !== null).map((coin) => coin.asset));
const unknown = [...near, ...listed].map((coin) => coin.asset).filter((asset) => !known.has(asset));
const logos = await relay.logos([...new Set(unknown)].slice(0, 30));
console.warn(`near-intents ${near.length}, relay ${listed.length}, logos ${logos.size} of 30`);

const exchanges = recorder.exchanges.map((e) => ({
  ...e,
  response: { ...e.response, body: shorter(e.response.body) },
}));
const data = { recordedAt: new Date().toISOString(), exchanges };
writeFileSync(resolve(import.meta.dirname, '../fixtures/coin-lists.json'), `${preciseJson(data, 1)}\n`);
