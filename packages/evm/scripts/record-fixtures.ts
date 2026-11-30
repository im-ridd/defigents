/**
 * Records the fixtures used by the contract tests, calling the real providers ONCE.
 * Run manually: `pnpm --filter @defigents/evm record-fixtures` (keys from the root .env).
 * Only public, well-known addresses are used: never the user's wallets (fase-1 rules).
 * Keys are replaced by `test-key` before anything is written.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetId, evmChainId, walletAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, isJsonRpcRateLimit, ProviderGate } from '@defigents/providers';
import { recordingFetch } from '@defigents/providers/testing';
import { EvmRpcActivity, EvmRpcBalances, alchemyRpcUrl } from '../src/index.ts';

const PUBLIC_WALLET = walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045');
const CHAINS = [evmChainId(1), evmChainId(42161), evmChainId(8453)];
const USDC = [
  assetId(evmChainId(1), 'erc20', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'),
  assetId(evmChainId(42161), 'erc20', '0xaf88d065e77c8cc2239327c5edb3a432268e5831'),
  assetId(evmChainId(8453), 'erc20', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'),
];

function requireKey(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} mancante nel file .env`);
  return value;
}

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${JSON.stringify(data, null, 2)}\n`);
  console.warn(`salvato fixtures/${file}`);
}

const key = requireKey('ALCHEMY_API_KEY');

const balances = recordingFetch([key]);
const balanceAdapter = new EvmRpcBalances({
  id: 'alchemy-rpc',
  http: new HttpClient(new ProviderGate('alchemy', DEFAULT_GATE_POLICY), {
    fetch: balances.fetch,
    detectRateLimit: isJsonRpcRateLimit,
  }),
  url: alchemyRpcUrl(key),
  tokenHints: (_wallet, chain) => Promise.resolve(USDC.filter((id) => id.startsWith(`${chain}/`))),
});
const balanceReport = await balanceAdapter.getBalances({ wallet: PUBLIC_WALLET, chains: CHAINS });
console.warn(`saldi: ${balanceReport.balances.length}, chain fallite: ${balanceReport.failed.length}`);
save('alchemy-rpc-balances.json', balances.exchanges);

const activity = recordingFetch([key]);
const activityAdapter = new EvmRpcActivity({
  id: 'alchemy-rpc',
  http: new HttpClient(new ProviderGate('alchemy', DEFAULT_GATE_POLICY), {
    fetch: activity.fetch,
    detectRateLimit: isJsonRpcRateLimit,
  }),
  url: alchemyRpcUrl(key),
});
const activityReport = await activityAdapter.getActivity({ wallet: PUBLIC_WALLET, chains: CHAINS });
console.warn(`chain attive: ${activityReport.active.length}, fallite: ${activityReport.failed.length}`);
save('alchemy-rpc-activity.json', activity.exchanges);
