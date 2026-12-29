/**
 * Records the fixtures of the deposit swap quotes, ONCE: for each service a quote, one with our fee
 * where it can be taken, an amount too small and one too large. Run manually:
 * `pnpm --filter @defigents/adapters-deposit-swaps record-fixtures`. It asks prices only, for public
 * addresses: no order, no deposit address. With the name of a service, only that one. Check afterwards that no key
 * ended up in the files.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DepositSwapQuoter, DepositSwapRequest } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { ManualClock, preciseJson, recordingFetch } from '@defigents/providers/testing';
import { CHAINFLIP_ANSWERED_STATUSES, ChainflipQuotes } from '../src/chainflip.ts';
import { EXOLIX_ANSWERED_STATUSES, ExolixQuotes } from '../src/exolix.ts';
import { FIXEDFLOAT_RATES } from '../src/fixedfloat.ts';
import { NEAR_INTENTS_ANSWERED_STATUSES, NearIntentsQuotes } from '../src/near-intents.ts';
import { RELAY_ANSWERED_STATUSES, RelayQuotes } from '../src/relay.ts';
import { QUOTE_FEE_ACCOUNTS } from '../src/public-addresses.ts';
import { BITCOIN_TO_ETHER, TOO_LARGE, TOO_SMALL, WITH_FEE } from '../src/test-requests.ts';

function key(name: string): string {
  const value = process.env[name]?.trim() ?? '';
  if (value === '') throw new Error(`${name} is missing from .env`);
  return value;
}

const nearKey = key('INTENTS_API_KEY');
const relayKey = key('RELAY_API_KEY');

function save(file: string, text: string): void {
  if (text.includes(nearKey) || text.includes(relayKey)) throw new Error(`a key would end up in ${file}`);
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), text);
  console.warn(`saved fixtures/${file}`);
}

type Make = (http: HttpClient, clock: ManualClock) => DepositSwapQuoter;

async function record(service: string, answered: readonly number[], make: Make): Promise<void> {
  const recordedAt = Date.now();
  const recorder = recordingFetch([nearKey, relayKey]);
  const http = new HttpClient(new ProviderGate(service, { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 }), {
    fetch: recorder.fetch,
    answeredStatuses: answered,
  });
  const quoter = make(http, new ManualClock(recordedAt));
  const requests: DepositSwapRequest[] = [BITCOIN_TO_ETHER, TOO_SMALL, TOO_LARGE];
  if (quoter.takesAppFee) requests.push(WITH_FEE);
  for (const request of requests) {
    await quoter.quote(request).then(
      (quote) => {
        console.warn(`${service}: ${quote.expectedBuy} with a fee of ${quote.appFeeBps} bps`);
      },
      (error: unknown) => {
        console.warn(`${service} refused: ${String(error)}`);
      },
    );
  }
  const data = { recordedAt: new Date(recordedAt).toISOString(), exchanges: recorder.exchanges };
  save(`${service}.json`, `${preciseJson(data, 2)}\n`);
}

/** The rates file is about 1 MB: only the pairs between the coins of the tests are kept, as sent. */
async function recordFixedFloat(): Promise<void> {
  const response = await fetch(FIXEDFLOAT_RATES, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`fixedfloat: HTTP ${response.status}`);
  const items = (await response.text()).split('<item>').slice(1);
  const kept = items.filter((item) =>
    /<from>(?:BTC|LTC|USDTTRC|AAVEETH)<\/from>\s*<to>(?:ETH|BTC|USDTTRC)<\/to>/u.test(item),
  );
  const body = kept.map((item) => `\t<item>${item.slice(0, item.indexOf('</item>'))}</item>\n`).join('');
  save('fixedfloat.xml', `<rates>\n${body}</rates>\n`);
}

const services: Readonly<Record<string, () => Promise<void>>> = {
  'near-intents': () =>
    record(
      'near-intents',
      NEAR_INTENTS_ANSWERED_STATUSES,
      (http, clock) =>
        new NearIntentsQuotes({ http, clock, apiKey: nearKey, feeRecipient: QUOTE_FEE_ACCOUNTS.nearIntents }),
    ),
  relay: () =>
    record(
      'relay',
      RELAY_ANSWERED_STATUSES,
      (http, clock) => new RelayQuotes({ http, clock, apiKey: relayKey, feeRecipient: QUOTE_FEE_ACCOUNTS.relay }),
    ),
  chainflip: () =>
    record('chainflip', CHAINFLIP_ANSWERED_STATUSES, (http, clock) => new ChainflipQuotes({ http, clock })),
  exolix: () => record('exolix', EXOLIX_ANSWERED_STATUSES, (http, clock) => new ExolixQuotes({ http, clock })),
  fixedfloat: recordFixedFloat,
};
const only = process.argv[2];
const chosen = only === undefined ? Object.values(services) : [services[only]];
await Promise.all(
  chosen.map((run) => {
    if (run === undefined) throw new Error(`which service? ${Object.keys(services).join(', ')}`);
    return run();
  }),
);
