/**
 * Records the opening of a swap on each service, ONCE: it makes real deposit addresses, between public
 * addresses and for an amount nobody sends, and the services forget them when their deadline passes. Run
 * manually: `pnpm --filter @defigents/adapters-deposit-swaps record-opening <service>`. Check afterwards that no key is
 * in the files.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DepositSwapOpener } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { ManualClock, preciseJson, recordingFetch } from '@defigents/providers/testing';
import { NEAR_INTENTS_ANSWERED_STATUSES, NearIntentsSwaps } from '../src/near-intents.ts';
import { RELAY_ANSWERED_STATUSES, RelaySwaps } from '../src/relay.ts';
import { BITCOIN_TO_ETHER } from '../src/test-requests.ts';

function key(name: string): string {
  const value = process.env[name]?.trim() ?? '';
  if (value === '') throw new Error(`${name} is missing from .env`);
  return value;
}

type Make = (http: HttpClient, clock: ManualClock) => DepositSwapOpener;

async function record(service: string, answered: readonly number[], apiKey: string, make: Make): Promise<void> {
  const recordedAt = Date.now();
  const recorder = recordingFetch([apiKey]);
  const http = new HttpClient(new ProviderGate(service, { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }), {
    fetch: recorder.fetch,
    answeredStatuses: answered,
  });
  await make(http, new ManualClock(recordedAt))
    .open(BITCOIN_TO_ETHER)
    .then(
      (swap) => {
        console.warn(`${service} opened: ${swap.expectedBuy}, ${String(swap.depositAddress.length)} characters`);
      },
      (error: unknown) => {
        console.warn(`${service} not opened: ${String(error)}`, error instanceof Error ? error.cause : '');
      },
    );
  const data = { recordedAt: new Date(recordedAt).toISOString(), exchanges: recorder.exchanges };
  const text = `${preciseJson(data, 2)}\n`;
  if (text.includes(apiKey)) throw new Error(`the key of ${service} would end up in the fixture`);
  writeFileSync(resolve(import.meta.dirname, `../fixtures/${service}-opening.json`), text);
}

const services: Readonly<Record<string, () => Promise<void>>> = {
  'near-intents': () => {
    const apiKey = key('INTENTS_API_KEY');
    return record(
      'near-intents',
      NEAR_INTENTS_ANSWERED_STATUSES,
      apiKey,
      (http, clock) => new NearIntentsSwaps({ http, clock, apiKey }),
    );
  },
  relay: () => {
    const apiKey = key('RELAY_API_KEY');
    return record('relay', RELAY_ANSWERED_STATUSES, apiKey, (http, clock) => new RelaySwaps({ http, clock, apiKey }));
  },
};
const chosen = process.argv[2];
const run = chosen === undefined ? undefined : services[chosen];
if (run === undefined) throw new Error(`which service? ${Object.keys(services).join(', ')}`);
await run();
