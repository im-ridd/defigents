/**
 * Records what each service says of the swap opened by `record-opening`, which nobody ever funded. Run manually, after
 * it: `pnpm --filter @defigents/adapters-deposit-swaps record-status`. Check afterwards that no key is in the files.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DepositSwapFollower } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import {
  ManualClock,
  parsePreciseJson,
  preciseJson,
  recordingFetch,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { NearIntentsStatus } from '../src/near-intents-status.ts';
import { NearIntentsSwaps } from '../src/near-intents.ts';
import { RelayStatus } from '../src/relay-status.ts';
import { RelaySwaps } from '../src/relay.ts';
import { BITCOIN_TO_ETHER } from '../src/test-requests.ts';

function key(name: string): string {
  const value = process.env[name]?.trim() ?? '';
  if (value === '') throw new Error(`${name} is missing from .env`);
  return value;
}

const fixture = (name: string): string => resolve(import.meta.dirname, `../fixtures/${name}.json`);

/** The address the recorded opening gave: the services are not called again for it. */
async function openedAddress(service: string, Swaps: typeof NearIntentsSwaps | typeof RelaySwaps): Promise<string> {
  const { recordedAt, exchanges } = parsePreciseJson(readFileSync(fixture(`${service}-opening`), 'utf8')) as {
    recordedAt: string;
    exchanges: RecordedExchange[];
  };
  const clock = new ManualClock(Date.parse(recordedAt));
  const http = new HttpClient(new ProviderGate(service, DEFAULT_GATE_POLICY, { clock }), {
    fetch: replayFetch(exchanges),
  });
  return (await new Swaps({ http, clock }).open(BITCOIN_TO_ETHER)).depositAddress;
}

async function record(
  service: string,
  apiKey: string,
  Swaps: typeof NearIntentsSwaps | typeof RelaySwaps,
  make: (http: HttpClient) => DepositSwapFollower,
): Promise<void> {
  const depositAddress = await openedAddress(service, Swaps);
  const recordedAt = new Date().toISOString();
  const recorder = recordingFetch([apiKey]);
  const http = new HttpClient(new ProviderGate(service, DEFAULT_GATE_POLICY), { fetch: recorder.fetch });
  const { sell, buy } = BITCOIN_TO_ETHER;
  const { stage } = await make(http).progress({ sell, buy, depositAddress, reference: '' });
  const text = `${preciseJson({ recordedAt, exchanges: recorder.exchanges.slice(-1) }, 2)}\n`;
  if (text.includes(apiKey)) throw new Error(`the key of ${service} would end up in the fixture`);
  writeFileSync(fixture(`${service}-status`), text);
  console.warn(`${service}: ${stage}`);
}

const nearIntents = key('INTENTS_API_KEY');
const relay = key('RELAY_API_KEY');
await record(
  'near-intents',
  nearIntents,
  NearIntentsSwaps,
  (http) => new NearIntentsStatus({ http, apiKey: nearIntents }),
);
await record('relay', relay, RelaySwaps, (http) => new RelayStatus({ http, apiKey: relay }));
