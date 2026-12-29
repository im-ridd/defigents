import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEPOSIT_SWAP_COINS,
  DepositSwapRefusedError,
  SignedRouteQuotes,
  type CrossChainRequest,
  type CrossChainRoutes,
  type NetworkCosts,
} from '@defigents/core';
import {
  DEFAULT_GATE_POLICY,
  HttpClient,
  ProviderError,
  ProviderGate,
  type Clock,
  type FetchFn,
} from '@defigents/providers';
import {
  constantFetch,
  describeDepositSwapQuoteContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { ACROSS_ANSWERED_STATUSES, AcrossRoutes } from './across.ts';
import { MAYAN_ANSWERED_STATUSES, MayanRoutes } from './mayan.ts';
import { ROUTE_REQUESTS } from './test-requests.ts';

interface Fixture {
  recordedAt: string;
  exchanges: RecordedExchange[];
}
type Service = keyof typeof ROUTE_REQUESTS;

const fixture = (service: Service): Fixture =>
  parsePreciseJson(readFileSync(resolve(import.meta.dirname, '../fixtures', `${service}.json`), 'utf8')) as Fixture;

const http = (service: string, answeredStatuses: readonly number[], fetch: FetchFn, clock: Clock): HttpClient =>
  new HttpClient(new ProviderGate(service, { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock }), {
    fetch,
    answeredStatuses,
  });
const create: Record<Service, (fetch: FetchFn, clock: Clock) => CrossChainRoutes> = {
  across: (fetch, clock) => new AcrossRoutes({ http: http('across', ACROSS_ANSWERED_STATUSES, fetch, clock), clock }),
  mayan: (fetch, clock) => new MayanRoutes({ http: http('mayan', MAYAN_ANSWERED_STATUSES, fetch, clock), clock }),
};
/** One cent, whatever is sent. */
const COSTS: NetworkCosts = { costIn: () => Promise.resolve(10_000n) };
const { btc, eth, sol, ethArbitrum, usdcEthereum, usdcArbitrum, usdcSolana } = DEPOSIT_SWAP_COINS;

for (const service of ['across', 'mayan'] as const) {
  const recorded = fixture(service);
  const { quoted, tooSmall, tooLarge } = ROUTE_REQUESTS[service];
  describeDepositSwapQuoteContract(service, {
    create: (fetch, clock) => new SignedRouteQuotes({ routes: create[service](fetch, clock), costs: COSTS }),
    recordedAt: new Date(recorded.recordedAt),
    fetch: replayFetch(recorded.exchanges),
    request: quoted,
    withFee: { ...quoted, appFeeBps: 100 },
    tooSmall,
    tooLarge,
    unknownCoin: btc.asset,
    promisesMinimum: true,
  });
}

/** One route asked with an answer made up from the recorded one. */
async function answered(
  service: Service,
  change: (body: never) => unknown,
  request: Partial<CrossChainRequest> = {},
): Promise<unknown> {
  const { recordedAt, exchanges } = fixture(service);
  const body = change(structuredClone(exchanges[0]?.response.body) as never);
  const routes = create[service](constantFetch(200, body), new ManualClock(Date.parse(recordedAt)));
  const { sell, buy, amount, refundTo, recipient } = ROUTE_REQUESTS[service].quoted;
  const asked = { sell, buy, amount, sender: refundTo, recipient, slippageBps: 100, ...request };
  return routes.quote(asked).catch((error: unknown) => error);
}

describe('pairs of the routes between networks', () => {
  const routes = (service: Service): CrossChainRoutes =>
    create[service](() => Promise.reject(new Error('no call expected')), new ManualClock());

  it('Across has Ethereum and Arbitrum, Mayan Solana too, and neither one network alone', () => {
    const pairs = [
      [eth, usdcArbitrum],
      [usdcArbitrum, ethArbitrum],
      [usdcSolana, usdcEthereum],
      [ethArbitrum, sol],
      [btc, eth],
    ] as const;
    const served = (service: Service) => pairs.map(([a, b]) => routes(service).supports(a.asset, b.asset));
    expect(served('across')).toEqual([true, false, false, false, false]);
    expect(served('mayan')).toEqual([true, false, true, true, false]);
  });
});

describe('answers of Across', () => {
  it('counts more gas when it swaps before crossing', async () => {
    expect(await answered('across', (body: object) => body)).toMatchObject({ gas: 250_000n, extraNative: 0n });
    const swapped = (body: { steps: object }) => ({ ...body, steps: { ...body.steps, originSwap: {} } });
    expect(await answered('across', swapped)).toMatchObject({ gas: 700_000n });
  });

  it('is not a quote when it is for another amount', async () => {
    const other = await answered('across', (body: object) => ({ ...body, inputAmount: '1' }));
    expect(other).toBeInstanceOf(ProviderError);
  });
});

describe('answers of Mayan', () => {
  interface Body {
    quotes: { expectedAmountOutBaseUnits: string; bridgeFee: number }[];
  }

  it('keeps the route that delivers more, and leaves out those with a fee to pay apart', async () => {
    const more = await answered('mayan', ({ quotes: [first] }: Body) => ({
      quotes: [
        first,
        { ...first, expectedAmountOutBaseUnits: '99999999999' },
        { ...first, expectedAmountOutBaseUnits: '999999999999', bridgeFee: 0.001 },
      ],
    }));
    expect(more).toMatchObject({ expectedBuy: 99_999_999_999n, gas: 500_000n, extraNative: 0n });
    for (const none of [[], null]) {
      const refused = await answered('mayan', () => ({ quotes: none }));
      expect(refused).toBeInstanceOf(DepositSwapRefusedError);
      expect(refused).toMatchObject({ reason: 'no-route' });
    }
  });

  it('counts what its accounts hold on Solana, and no gas there', async () => {
    const fromSolana = { sell: usdcSolana.asset, buy: usdcArbitrum.asset };
    expect(await answered('mayan', (body: Body) => body, fromSolana)).toMatchObject({
      gas: 0n,
      extraNative: 3_000_000n,
    });
  });
});
