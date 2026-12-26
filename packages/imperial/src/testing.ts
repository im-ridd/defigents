import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  decimal,
  IMPERIAL,
  perpAssetId,
  type Instrument,
  type OrderIntent,
  type OrderType,
  type SignedVenueAction,
  type UnsignedVenueAction,
  type VenueOrderRequest,
} from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type Clock, type FetchFn } from '@defigents/providers';
import {
  jsonResponse,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { SOLANA_PUBLIC_RPC, SolanaAccounts } from '@defigents/solana';
import {
  IMPERIAL_API_URL,
  IMPERIAL_READ_STATUSES,
  IMPERIAL_REFUSAL_STATUSES,
  ImperialApi,
  ImperialChain,
  ImperialExchange,
  ImperialVenue,
} from './index.ts';
import { NO_ACCOUNT } from './test-addresses.ts';

/** What the tests of this package share: the recorded answers, and orders to send. */

export const fixture = parsePreciseJson(
  readFileSync(resolve(import.meta.dirname, '../fixtures/imperial.json'), 'utf8'),
) as {
  recordedAt: string;
  since: string;
  depositsSince: string;
  exchanges: RecordedExchange[];
  stream: string[];
};
export const recordedAt = new Date(fixture.recordedAt);
export const recordedFetch = replayFetch(fixture.exchanges);
export const quietFetch: FetchFn = () => Promise.reject(new Error('no call expected'));

const httpOf = (name: string, fetch: FetchFn, clock: Clock, answeredStatuses: readonly number[]): HttpClient =>
  new HttpClient(new ProviderGate(name, { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock }), {
    fetch,
    answeredStatuses,
    preciseIntegers: name === 'solana',
  });

export const apiOf = (fetch: FetchFn, clock: Clock): ImperialApi =>
  new ImperialApi({ http: httpOf('imperial', fetch, clock, IMPERIAL_READ_STATUSES), clock });
export const chainOf = (fetch: FetchFn, clock: Clock): ImperialChain =>
  new ImperialChain(new SolanaAccounts({ http: httpOf('solana', fetch, clock, []), url: SOLANA_PUBLIC_RPC, clock }));
export const exchangeOf = (fetch: FetchFn, clock: Clock): ImperialExchange =>
  new ImperialExchange({ http: httpOf('imperial', fetch, clock, IMPERIAL_REFUSAL_STATUSES), clock });

export function venueOf(fetch: FetchFn, clock: Clock = new ManualClock(recordedAt.getTime())): ImperialVenue {
  return new ImperialVenue({
    id: 'imperial-venue',
    api: apiOf(fetch, clock),
    chain: chainOf(fetch, clock),
    exchange: exchangeOf(fetch, clock),
    clock,
  });
}

interface Post {
  readonly path: string;
  readonly body: Record<string, unknown>;
  readonly token: string | null;
}

/** What was posted, and an answer for each path; what is only read comes from the recording. */
export function posting(answers: Readonly<Record<string, readonly [number, unknown][]>>): {
  readonly fetch: FetchFn;
  readonly posts: readonly Post[];
} {
  const posts: Post[] = [];
  const left = new Map(Object.entries(answers).map(([path, list]) => [path, [...list]]));
  const fetch: FetchFn = (url, init) => {
    if (init.method !== 'POST' || !url.startsWith(IMPERIAL_API_URL)) return recordedFetch(url, init);
    const path = url.slice(IMPERIAL_API_URL.length);
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    posts.push({ path, body, token: new Headers(init.headers).get('authorization') });
    const next = left.get(path)?.shift();
    return next ? Promise.resolve(jsonResponse(next[0], next[1])) : Promise.reject(new Error(`no answer for ${path}`));
  };
  return { fetch, posts };
}

export const signInAnswers = {
  '/mobile/connect': [[200, { code: 'one-time' }]],
  '/mobile/exchange': [[200, { jwt: 'token-1', expiresAt: Math.floor(recordedAt.getTime() / 1000) + 86_400 }]],
} as const satisfies Record<string, readonly [number, unknown][]>;

export const ENTRY = '0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5b';
export const TAKE_PROFIT = '0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5c';
export const STOP = '0190a1b2-c3d4-4e5f-8a9b-0c1d2e3f4a5d';

export const instrumentOf = (symbol: string, over: Partial<Instrument> = {}): Instrument => ({
  venue: IMPERIAL,
  market: perpAssetId(IMPERIAL, symbol),
  symbol,
  venueRef: symbol,
  kind: 'perp',
  lot: decimal('0.00001'),
  price: { kind: 'tick', tick: decimal('0.1') },
  minNotional: decimal('15'),
  maxLeverage: 40,
  ...over,
});

export interface RequestOptions {
  readonly symbol?: string;
  readonly reduceOnly?: boolean;
  readonly parentId?: string;
  readonly size?: string;
  readonly leverage?: number | null;
}

export function request(
  orderId: string,
  side: 'buy' | 'sell',
  type: OrderType,
  { symbol = 'BTC', reduceOnly = false, parentId, size = '0.0004', leverage = 5 }: RequestOptions = {},
): VenueOrderRequest {
  const instrument = instrumentOf(symbol);
  const intent: OrderIntent = {
    venue: IMPERIAL,
    market: instrument.market,
    side,
    size: decimal(size),
    type,
    reduceOnly,
    bot: null,
  };
  return { orderId, instrument, parentId, intent, leverage: reduceOnly ? undefined : leverage };
}

export const atMarket = (worst: string): OrderType => ({ kind: 'market', worstPrice: decimal(worst) });
export const limitAt = (price: string): OrderType => ({
  kind: 'limit',
  price: decimal(price),
  timeInForce: 'gtc',
});
export const triggerAt = (trigger: 'take-profit' | 'stop', at: string, worst: string): OrderType => ({
  kind: 'trigger',
  trigger,
  triggerPrice: decimal(at),
  worstPrice: decimal(worst),
});

/** An action allowed by the signer, with the sign-in of a trading key next to it. */
export function signedAs(unsigned: UnsignedVenueAction | undefined, nonce = recordedAt.getTime()): SignedVenueAction {
  if (!unsigned) throw new Error('no action');
  return {
    unsigned,
    action: unsigned.action,
    nonce,
    signature: '1'.repeat(64),
    signer: NO_ACCOUNT,
    expiresAfter: nonce + 30_000,
  };
}
