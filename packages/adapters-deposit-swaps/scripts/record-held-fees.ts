/**
 * Records what Relay and NEAR Intents hold for two public accounts, and for one with nothing (docs/piani/fase-swap-6.md),
 * ONCE. Run manually: `pnpm --filter @defigents/adapters-deposit-swaps record-held-fees`. It needs no key.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { SwapFeeHolder } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { preciseJson, type RecordedExchange } from '@defigents/providers/testing';
import { HELD_FEE_ACCOUNTS } from '../src/held-fee-accounts.ts';
import { NearIntentsFees } from '../src/near-intents-fees.ts';
import { RelayFees } from '../src/relay-fees.ts';

const SOME_NETWORKS = new Set(['near', 'sol', 'eth']);

async function record(name: string, account: string, make: (http: HttpClient) => SwapFeeHolder): Promise<void> {
  const exchanges: RecordedExchange[] = [];
  const recorder: FetchFn = async (url, init) => {
    const response = await fetch(url, init);
    const told: unknown = await response.json();
    // The whole list of the tokens is hundreds of kilobytes.
    const body = Array.isArray(told)
      ? (told as { blockchain: string }[]).filter(({ blockchain }) => SOME_NETWORKS.has(blockchain))
      : told;
    const asked = typeof init.body === 'string' ? { body: JSON.parse(init.body) as unknown } : {};
    exchanges.push({
      request: { method: init.method ?? 'GET', url, ...asked },
      response: { status: response.status, body },
    });
    return new Response(JSON.stringify(body), { status: response.status });
  };
  const http = new HttpClient(new ProviderGate(name, DEFAULT_GATE_POLICY), { fetch: recorder });
  const holder = make(http);
  const held = await holder.held(account);
  const nothing = await holder.held(HELD_FEE_ACCOUNTS.empty);
  console.warn(`${name}: ${held.map(({ symbol }) => symbol).join(', ')}; the other ${String(nothing.length)}`);
  const text = `${preciseJson({ recordedAt: new Date().toISOString(), exchanges }, 1)}\n`;
  writeFileSync(resolve(import.meta.dirname, `../fixtures/${name}-held-fees.json`), text);
}

await record('relay', HELD_FEE_ACCOUNTS.relay, (http) => new RelayFees({ http }));
await record('near-intents', HELD_FEE_ACCOUNTS.nearIntents, (http) => new NearIntentsFees({ http, rpc: http }));
