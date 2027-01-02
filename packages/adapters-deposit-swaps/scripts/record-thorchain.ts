/**
 * Records THORChain (ADR 0068), ONCE: prices, its coins, one opening and two finished swaps. Run manually:
 * `pnpm --filter @defigents/adapters-deposit-swaps record-thorchain`. It needs no key. The opening registers a real
 * swap between public addresses that nobody sends anything for: THORChain forgets it after six hours. Of the finished
 * swaps, which are of other people, the addresses are left out.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, systemClock, type FetchFn } from '@defigents/providers';
import { ManualClock, preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { THORCHAIN_COINS } from '../src/thorchain-assets.ts';
import { ThorchainCoins } from '../src/thorchain-coins.ts';
import { THORCHAIN_MEMOLESS_ANSWERED_STATUSES, ThorchainSwaps } from '../src/thorchain-opening.ts';
import { THORCHAIN_ANSWERED_STATUSES, THORCHAIN_NODE, ThorchainQuotes } from '../src/thorchain.ts';
import { THORCHAIN_REQUESTS } from '../src/test-requests.ts';

/** TRX sent with the right figures, delivered as SOL; and TRX given back because the price had moved. */
const DELIVERED = {
  registration: '19CD98E0D31FD9C016726E16A32021E09272F99C6C0E8DBBB484325804C20153',
  deposit: 'AEADED0C52190F04E91E05AACD922582DB76897CCBD58CDD122817ADD38EE985',
};
const REFUNDED = 'C8F26245674CE60AC8F7A312007B8D961D6781DB9324DBA5DE986B1521D6C70C';

const http = (service: string, answered: readonly number[], fetch: FetchFn): HttpClient =>
  new HttpClient(new ProviderGate(service, { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }), {
    fetch,
    answeredStatuses: answered,
  });

function save(name: string, recordedAt: number, exchanges: readonly RecordedExchange[]): void {
  const data = { recordedAt: new Date(recordedAt).toISOString(), exchanges };
  writeFileSync(resolve(import.meta.dirname, `../fixtures/${name}.json`), `${preciseJson(data, 2)}\n`);
  console.warn(`saved ${name}: ${String(exchanges.length)} answers`);
}

const now = Date.now();
const clock = new ManualClock(now);

const prices = recordingFetch([]);
const quoter = new ThorchainQuotes({ http: http('thorchain', THORCHAIN_ANSWERED_STATUSES, prices.fetch), clock });
const { request: free, withFee, tooSmall, tooLarge } = THORCHAIN_REQUESTS;
for (const request of [free, withFee, tooSmall, tooLarge]) {
  await quoter.quote(request).then(
    (quote) => {
      console.warn(`quoted ${quote.expectedBuy}, at least ${quote.minBuy}`);
    },
    (error: unknown) => {
      console.warn(String(error));
    },
  );
}
save('thorchain', now, prices.exchanges);

const opening = recordingFetch([]);
const swap = await new ThorchainSwaps({
  http: http('thorchain', THORCHAIN_ANSWERED_STATUSES, opening.fetch),
  memoless: http('thorchain-memoless', THORCHAIN_MEMOLESS_ANSWERED_STATUSES, opening.fetch),
  // It waits for real for the nodes to learn of the registration.
  clock: { now: () => now, sleep: (ms) => systemClock.sleep(ms) },
}).open(THORCHAIN_REQUESTS.toOpen);
console.warn(`opened: send ${swap.sellAmount}, for ${swap.expectedBuy}, at least ${swap.minBuy}`);
// Of a question asked more than once, the answer that counted. The picture of the address is not read.
const asked = new Map(opening.exchanges.map((e) => [`${e.request.url} ${preciseJson(e.request.body ?? null, 0)}`, e]));
save(
  'thorchain-opening',
  now,
  JSON.parse(
    JSON.stringify([...asked.values()], (key, value: unknown) => (key.startsWith('qr_code') ? undefined : value)),
  ) as RecordedExchange[],
);

/** Only the pools the page can use, and nothing that nobody reads. */
const READ = ['asset', 'status', 'trading_halted', 'chain', 'halted', 'global_trading_paused', 'chain_trading_paused'];
const NAMES = new Set<unknown>([...THORCHAIN_COINS.values()].map(({ name }) => name));
type Item = Readonly<Record<string, unknown>>;
function shorter(body: unknown): unknown {
  if (!Array.isArray(body)) return { HALTMEMOLESS: (body as Item).HALTMEMOLESS ?? 0 };
  return (body as Item[])
    .filter(({ asset }) => asset === undefined || NAMES.has(asset))
    .map((item) => Object.fromEntries(Object.entries(item).filter(([key]) => READ.includes(key))));
}
const lists = recordingFetch([]);
const coins = await new ThorchainCoins({ http: http('thorchain', [], lists.fetch) }).list();
console.warn(`${String(coins.length)} coins, ${String(coins.filter((coin) => coin.takesDeposits).length)} taken`);
save(
  'thorchain-coins',
  now,
  lists.exchanges.map(({ request, response }) => ({
    request,
    response: { ...response, body: shorter(response.body) },
  })),
);

const PERSONAL = ['from_address', 'to_address', 'registered_by', 'gas'];
/** Without who sent and who received; of a message only which kind it is. */
const nobodys = (body: unknown): unknown =>
  JSON.parse(
    JSON.stringify(body, (key, value: unknown) => {
      if (PERSONAL.includes(key)) return undefined;
      return key === 'memo' && typeof value === 'string' ? value.slice(0, value.indexOf(':') + 1) : value;
    }),
  );
const ended: RecordedExchange[] = [];
for (const path of [`memo/${DELIVERED.registration}`, `tx/status/${DELIVERED.deposit}`, `tx/status/${REFUNDED}`]) {
  const url = `${THORCHAIN_NODE}/${path}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  ended.push({
    request: { method: 'GET', url },
    response: { status: response.status, body: nobodys(await response.json()) },
  });
}
save('thorchain-status', now, ended);
