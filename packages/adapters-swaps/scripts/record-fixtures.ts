/**
 * Records the fixtures of the swap routes from the public APIs (no key needed), ONCE: for each route a
 * quote and its build for a public taker, and an answer with no route. Run manually:
 * `pnpm --filter @defigents/adapters-swaps record-fixtures`. Only public addresses are used, and a
 * build needs no funds. Check afterwards that no key ended up in the files.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetId, chainId, type SwapRequest, type SwapRouteProvider } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { ManualClock, preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { JUPITER_ANSWERED_STATUSES, JupiterRoutes } from '../src/jupiter.ts';
import { KYBERSWAP_ANSWERED_STATUSES, KyberSwapRoutes } from '../src/kyberswap.ts';
import {
  ARBITRUM_USDC,
  EVM_TAKER,
  SOLANA_TAKER,
  SOLANA_USDC_MINT,
  UNKNOWN_EVM_TOKEN,
  UNKNOWN_SOLANA_MINT,
} from '../src/test-addresses.ts';
import { VELORA_ANSWERED_STATUSES, VeloraRoutes } from '../src/velora.ts';

const arbitrum = chainId('eip155', '42161');
const solana = chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
const evmRequest: SwapRequest = {
  chain: arbitrum,
  sell: assetId(arbitrum, 'erc20', ARBITRUM_USDC),
  buy: assetId(arbitrum, 'slip44', '60'),
  amount: 10_000_000n,
  wallet: EVM_TAKER,
  slippageBps: 50,
};
const solanaRequest: SwapRequest = {
  chain: solana,
  sell: assetId(solana, 'slip44', '501'),
  buy: assetId(solana, 'token', SOLANA_USDC_MINT),
  amount: 100_000_000n,
  wallet: SOLANA_TAKER,
  slippageBps: 50,
};

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`saved fixtures/${file}`);
}

type Make = (
  http: (service: string, answered: readonly number[]) => HttpClient,
  clock: ManualClock,
) => SwapRouteProvider;

async function record(
  file: string,
  make: Make,
  request: SwapRequest,
  noRoute: SwapRequest,
  pauseMs: number,
): Promise<void> {
  const recordedAt = Date.now();
  const clock = new ManualClock(recordedAt);
  const recorder = recordingFetch([]);
  const http = (service: string, answered: readonly number[]): HttpClient =>
    new HttpClient(new ProviderGate(service, { ...DEFAULT_GATE_POLICY, minIntervalMs: pauseMs }), {
      fetch: recorder.fetch,
      answeredStatuses: answered,
    });
  const routes = make(http, clock);
  const quote = await routes.quote(request);
  await routes.build(request, quote);
  const exchanges: RecordedExchange[] = [...recorder.exchanges];
  recorder.exchanges.length = 0;
  await routes.quote(noRoute).catch((error: unknown) => {
    console.warn(`no route, as expected: ${String(error)}`);
  });
  save(file, {
    recordedAt: new Date(recordedAt).toISOString(),
    exchanges,
    noRoute: [...recorder.exchanges],
  });
}

const unknownEvm = { ...evmRequest, buy: assetId(arbitrum, 'erc20', UNKNOWN_EVM_TOKEN) };
await record(
  'kyberswap.json',
  (http, clock) =>
    new KyberSwapRoutes({ http: http('kyberswap', KYBERSWAP_ANSWERED_STATUSES), clientId: 'defigents', clock }),
  evmRequest,
  unknownEvm,
  400,
);
await record(
  'velora.json',
  (http, clock) => new VeloraRoutes({ http: http('velora', VELORA_ANSWERED_STATUSES), clock }),
  evmRequest,
  unknownEvm,
  1100,
);
await record(
  'jupiter.json',
  (http, clock) => new JupiterRoutes({ http: http('jupiter', JUPITER_ANSWERED_STATUSES), clock }),
  solanaRequest,
  { ...solanaRequest, buy: assetId(solana, 'token', UNKNOWN_SOLANA_MINT) },
  2100,
);
