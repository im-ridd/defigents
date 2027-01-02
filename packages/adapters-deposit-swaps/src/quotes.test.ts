import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  decimal,
  DEPOSIT_SWAP_COINS,
  DepositSwapRefusedError,
  rankDepositSwapQuotes,
  swapCostPercent,
  type DepositSwapQuoter,
  type DepositSwapRequest,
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
import { CHAINFLIP_ANSWERED_STATUSES, ChainflipQuotes } from './chainflip.ts';
import { EXOLIX_ANSWERED_STATUSES, ExolixQuotes } from './exolix.ts';
import { FIXEDFLOAT_RATES, FixedFloatQuotes } from './fixedfloat.ts';
import { NEAR_INTENTS_ANSWERED_STATUSES, NearIntentsQuotes } from './near-intents.ts';
import { RELAY_ANSWERED_STATUSES, RelayQuotes } from './relay.ts';
import { BITCOIN_ADDRESS, QUOTE_FEE_ACCOUNTS } from './public-addresses.ts';
import { BITCOIN_TO_ETHER, TOO_LARGE, TOO_SMALL, WITH_FEE } from './test-requests.ts';

interface Fixture {
  recordedAt: string;
  exchanges: RecordedExchange[];
}

const read = (file: string): string => readFileSync(resolve(import.meta.dirname, '../fixtures', file), 'utf8');
const fixture = (service: string): Fixture => parsePreciseJson(read(`${service}.json`)) as Fixture;

const http = (service: string, answered: readonly number[], fetch: FetchFn, clock: Clock): HttpClient =>
  new HttpClient(new ProviderGate(service, { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock }), {
    fetch,
    answeredStatuses: answered,
  });

type Create = (fetch: FetchFn, clock: Clock) => DepositSwapQuoter;

const create: Record<string, Create> = {
  'near-intents': (fetch, clock) =>
    new NearIntentsQuotes({
      http: http('near-intents', NEAR_INTENTS_ANSWERED_STATUSES, fetch, clock),
      clock,
      feeRecipient: QUOTE_FEE_ACCOUNTS.nearIntents,
    }),
  relay: (fetch, clock) =>
    new RelayQuotes({
      http: http('relay', RELAY_ANSWERED_STATUSES, fetch, clock),
      clock,
      feeRecipient: QUOTE_FEE_ACCOUNTS.relay,
    }),
  chainflip: (fetch, clock) =>
    new ChainflipQuotes({ http: http('chainflip', CHAINFLIP_ANSWERED_STATUSES, fetch, clock), clock }),
  exolix: (fetch, clock) => new ExolixQuotes({ http: http('exolix', EXOLIX_ANSWERED_STATUSES, fetch, clock), clock }),
};
const fixedFloat: Create = (fetch, clock) =>
  new FixedFloatQuotes({ http: http('fixedfloat', [], fetch, clock), clock });

const { btc, eth, sol, ltc, usdtTron, usdcArbitrum, xmr } = DEPOSIT_SWAP_COINS;
const requests = { request: BITCOIN_TO_ETHER, withFee: WITH_FEE, tooSmall: TOO_SMALL, tooLarge: TOO_LARGE };

for (const [service, make] of Object.entries(create)) {
  const recorded = fixture(service);
  describeDepositSwapQuoteContract(service, {
    create: make,
    recordedAt: new Date(recorded.recordedAt),
    fetch: replayFetch(recorded.exchanges),
    ...requests,
    unknownCoin:
      service === 'exolix' ? (usdcArbitrum.asset.replace('42161', '10') as typeof usdcArbitrum.asset) : xmr.asset,
    promisesMinimum: service !== 'exolix',
  });
}

const ratesFile = read('fixedfloat.xml');
/** Serves the recorded file and counts the downloads. */
function serveRates(xml: string): { fetch: FetchFn; downloads: () => number } {
  let count = 0;
  return {
    fetch: (url) => {
      expect(url).toBe(FIXEDFLOAT_RATES);
      count += 1;
      return Promise.resolve(new Response(xml, { status: 200 }));
    },
    downloads: () => count,
  };
}

describeDepositSwapQuoteContract('fixedfloat', {
  create: fixedFloat,
  recordedAt: new Date(Date.UTC(2026, 11, 26, 15)),
  fetch: serveRates(ratesFile).fetch,
  ...requests,
  unknownCoin: xmr.asset,
  promisesMinimum: false,
});

async function rejection(run: () => Promise<unknown>): Promise<unknown> {
  return run().then(
    () => undefined,
    (error: unknown) => error,
  );
}

/** The recorded answers with the body of the first one changed. */
function tampered(service: string, change: (body: never) => unknown): FetchFn {
  const [first, ...rest] = fixture(service).exchanges;
  if (first === undefined) throw new Error('empty fixture');
  return replayFetch([
    { ...first, response: { ...first.response, body: change(structuredClone(first.response.body) as never) } },
    ...rest,
  ]);
}

const quoterOf = (service: string, fetch: FetchFn): DepositSwapQuoter => {
  const make = create[service];
  if (make === undefined) throw new Error(`no service ${service}`);
  return make(fetch, new ManualClock(Date.parse(fixture(service).recordedAt)));
};

describe('pairs of the comparison', () => {
  const silent: FetchFn = () => Promise.reject(new Error('no call expected'));
  const pairs = [
    [btc, eth],
    [btc, usdtTron],
    [eth, sol],
    [sol, usdcArbitrum],
    [usdtTron, btc],
    [usdtTron, usdcArbitrum],
    [ltc, btc],
    [btc, xmr],
  ] as const;

  it.each([
    ['near-intents', [true, true, true, true, true, true, true, false]],
    ['relay', [true, true, true, true, true, true, false, false]],
    ['chainflip', [true, true, true, true, true, true, false, false]],
    ['exolix', [true, true, true, true, true, true, true, true]],
  ] as const)('%s says which it has', (service, expected) => {
    const quoter = quoterOf(service, silent);
    expect(pairs.map(([sell, buy]) => quoter.supports(sell.asset, buy.asset))).toEqual(expected);
  });
});

describe('what is asked', () => {
  it('never asks for a deposit address', () => {
    const bodies = ['near-intents', 'relay'].map((s) => fixture(s).exchanges.map((e) => e.request.body));
    expect(bodies[0]?.every((body) => (body as { dry: unknown }).dry === true)).toBe(true);
    // With the cost of its deposit address, which an indicative price does not make.
    expect(bodies[1]?.every((b) => (b as { indicativeQuote: unknown }).indicativeQuote === true)).toBe(true);
    expect(JSON.stringify(fixture('relay').exchanges)).not.toContain('"depositAddress"');
  });

  it('sends the key as a header, when there is one', async () => {
    const seen: (string | undefined)[] = [];
    const fetch: FetchFn = (_url, init) => {
      seen.push((init.headers as Record<string, string>)['x-api-key']);
      return constantFetch(503, {})('', {});
    };
    const clock = new ManualClock();
    const options = { http: http('any', [], fetch, clock), clock };
    for (const quoter of [
      new NearIntentsQuotes({ ...options, apiKey: 'one' }),
      new RelayQuotes({ ...options, apiKey: 'two' }),
      new RelayQuotes(options),
    ]) {
      expect(quoter.takesAppFee).toBe(false);
      expect(await rejection(() => quoter.quote(BITCOIN_TO_ETHER))).toBeInstanceOf(ProviderError);
      // Nobody to pay our fee to: asked for one, it refuses instead of quoting without it.
      expect(await rejection(() => quoter.quote(WITH_FEE))).toBeInstanceOf(DepositSwapRefusedError);
    }
    expect(seen).toEqual(['one', 'two', undefined]);
  });
});

describe('the most each service lets us ask for', () => {
  /** The recorded price of the pair, whatever fee is asked: only the asking is under test. */
  const priced = (service: string): FetchFn => constantFetch(200, fixture(service).exchanges[0]?.response.body);
  const asked = async (service: string, appFeeBps: number, fetch: FetchFn): Promise<unknown> =>
    rejection(() => quoterOf(service, fetch).quote({ ...BITCOIN_TO_ETHER, appFeeBps }));

  it('NEAR Intents stops at 5%, and is not called for more', async () => {
    const silent: FetchFn = () => Promise.reject(new Error('no call expected'));
    expect(await asked('near-intents', 501, silent)).toMatchObject({ reason: 'fee-too-high' });
    expect(await asked('near-intents', 500, priced('near-intents'))).toBeUndefined();
  });

  it('Relay takes 10%, the most the operator may choose', async () => {
    expect(await asked('relay', 1000, priced('relay'))).toBeUndefined();
  });
});

describe('answers that do not fit', () => {
  it.each([
    ['near-intents', (body: { quote: { amountIn: string } }) => ({ quote: { ...body.quote, amountIn: '1999999' } })],
    ['relay', (body: { details: object }) => ({ details: { ...body.details, currencyIn: { amount: '1999999' } } })],
    ['chainflip', (body: object[]) => body.map((quote) => ({ ...quote, depositAmount: '1999999' }))],
  ])('%s: a quote for another amount is not an answer', async (service, change) => {
    const failed = await rejection(() => quoterOf(service, tampered(service, change)).quote(BITCOIN_TO_ETHER));
    expect(failed).toBeInstanceOf(ProviderError);
    expect((failed as ProviderError).kind).toBe('invalid-response');
  });

  it('cuts addresses out of the words of a refusal', async () => {
    const fetch = constantFetch(400, {
      message: `refund ${BITCOIN_ADDRESS} not valid`,
      errorCode: 'BLOCKED_WALLET_ADDRESS',
    });
    for (const [service, reason] of [
      ['near-intents', 'rejected'],
      ['relay', 'blocked'],
      ['chainflip', 'rejected'],
    ] as const) {
      const refused = (await rejection(() =>
        quoterOf(service, fetch).quote(BITCOIN_TO_ETHER),
      )) as DepositSwapRefusedError;
      expect(refused.reason).toBe(reason);
      expect(refused.message).toContain('refund … not valid');
    }
  });

  it('chainflip: of several offers keeps the one that delivers the most, minimum included', async () => {
    const fetch = tampered('chainflip', (body: { egressAmount: string }[]) => [
      ...body,
      { ...body[0], egressAmount: '900000000000000000', recommendedSlippageTolerancePercent: 0.255 },
    ]);
    const quote = await quoterOf('chainflip', fetch).quote(BITCOIN_TO_ETHER);
    expect(quote.expectedBuy).toBe(900_000_000_000_000_000n);
    // 0.255% is rounded up to 26 basis points: never a minimum better than the one it recommends.
    expect(quote.minBuy).toBe(897_660_000_000_000_000n);
  });

  it('exolix: a pair it does not serve is a missing route', async () => {
    const fetch = constantFetch(422, { error: 'Such exchange pair is not available' });
    const refused = await rejection(() => quoterOf('exolix', fetch).quote({ ...BITCOIN_TO_ETHER, buy: xmr.asset }));
    expect((refused as DepositSwapRefusedError).reason).toBe('no-route');
  });
});

describe('FixedFloatQuotes', () => {
  const rate = (to: string, fields: string): string =>
    `<rates><item><from>BTC</from><to>${to}</to>${fields}<minamount>0.001 BTC</minamount><maxamount>1 BTC</maxamount></item></rates>`;
  const toTron: DepositSwapRequest = { ...BITCOIN_TO_ETHER, buy: usdtTron.asset };

  it('takes the network fee out and drops the decimals the coin does not have', async () => {
    const { fetch } = serveRates(rate('USDTTRC', '<in>2</in><out>100000.00009</out><tofee>0.5 USDTTRC</tofee>'));
    const quote = await fixedFloat(fetch, new ManualClock()).quote(toTron);
    // 0.02 BTC at 50000.000045 is 1000.0000009, less 0.5.
    expect(quote.expectedBuy).toBe(999_500_000n);
  });

  it('downloads the file once for the quotes of a round, again after it', async () => {
    const { fetch, downloads } = serveRates(ratesFile);
    const clock = new ManualClock();
    const quoter = fixedFloat(fetch, clock);
    await Promise.all([quoter.quote(BITCOIN_TO_ETHER), quoter.quote(BITCOIN_TO_ETHER)]);
    expect(downloads()).toBe(1);
    clock.advance(30_000);
    await quoter.quote(BITCOIN_TO_ETHER);
    expect(downloads()).toBe(2);
  });

  it('does not keep a failed download', async () => {
    const answers = [new Response('busy', { status: 503 }), new Response(ratesFile, { status: 200 })];
    const quoter = fixedFloat(() => Promise.resolve(answers.shift() ?? Response.error()), new ManualClock());
    expect(await rejection(() => quoter.quote(BITCOIN_TO_ETHER))).toBeInstanceOf(ProviderError);
    expect((await quoter.quote(BITCOIN_TO_ETHER)).expectedBuy).toBeGreaterThan(0n);
  });

  it('says when the pair is missing, the fee eats everything or the rate cannot be read', async () => {
    const other = await rejection(() =>
      fixedFloat(serveRates(ratesFile).fetch, new ManualClock()).quote({ ...toTron, sell: sol.asset }),
    );
    expect((other as DepositSwapRefusedError).reason).toBe('no-route');
    const eaten = serveRates(rate('USDTTRC', '<in>1</in><out>10</out><tofee>5 USDTTRC</tofee>')).fetch;
    const refused = await rejection(() => fixedFloat(eaten, new ManualClock()).quote(toTron));
    expect((refused as DepositSwapRefusedError).reason).toBe('too-small');
    for (const fields of ['<in>1</in><out>many</out>', '<in>0</in><out>10</out>']) {
      const broken = serveRates(rate('USDTTRC', fields)).fetch;
      expect(await rejection(() => fixedFloat(broken, new ManualClock()).quote(toTron))).toBeInstanceOf(ProviderError);
    }
  });
});

describe('the least a service takes', () => {
  const minimumOf = async (service: string, fetch: FetchFn): Promise<unknown> => {
    const refusal = await rejection(() => create[service]!(fetch, new ManualClock()).quote(TOO_SMALL));
    expect(refusal).toBeInstanceOf(DepositSwapRefusedError);
    return (refusal as DepositSwapRefusedError).minimum;
  };
  const nearSays = (message: string): FetchFn => constantFetch(400, { message });

  it('is read in the recorded refusals, in units of the coin sent', async () => {
    const at = (service: string): Promise<unknown> => {
      const recorded = fixture(service);
      const clock = new ManualClock(Date.parse(recorded.recordedAt));
      return rejection(() => create[service]!(replayFetch(recorded.exchanges), clock).quote(TOO_SMALL));
    };
    expect(await at('near-intents')).toMatchObject({ reason: 'too-small', minimum: { units: 8300n } });
    expect(await at('chainflip')).toMatchObject({ reason: 'too-small', minimum: { units: 40_000n } });
  });

  it('is read in dollars too, and left out when the words do not tell it', async () => {
    const limit = (usd: string): string => `Temporary swap limits: minimum swap amount is ${usd}`;
    expect(await minimumOf('near-intents', nearSays(limit('$100')))).toEqual({ usd: '100' });
    expect(await minimumOf('near-intents', nearSays(limit('$1,000.50.')))).toEqual({ usd: '1000.5' });
    expect(await minimumOf('near-intents', nearSays('Amount is too low'))).toBeUndefined();
  });
});

describe('the services together', () => {
  it('are ranked on what arrives, and measured against the market', async () => {
    const quotes = await Promise.all(
      ['near-intents', 'relay', 'chainflip'].map((s) => quoterOf(s, replayFetch(fixture(s).exchanges)).quote(WITH_FEE)),
    );
    const { ranked, excluded } = rankDepositSwapQuotes(quotes, WITH_FEE, new Date(0));
    expect(excluded).toEqual([]);
    expect(ranked.map((q) => q.expectedBuy)).toEqual(
      quotes.map((q) => q.expectedBuy).toSorted((a, b) => (a > b ? -1 : 1)),
    );
    const cost = swapCostPercent(
      { amount: { raw: WITH_FEE.amount, decimals: btc.decimals }, price: decimal('49400') },
      { amount: { raw: ranked[0]?.expectedBuy ?? 0n, decimals: eth.decimals }, price: decimal('1577') },
    );
    // Prices of the minutes of the recording: well within a few percent of the market.
    expect(Math.abs(Number(cost))).toBeLessThan(2);
  });
});
