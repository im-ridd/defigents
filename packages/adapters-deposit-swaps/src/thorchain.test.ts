import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEPOSIT_SWAP_COINS,
  mergeSwapCoins,
  WAITING_DEPOSIT_SWAP,
  type AssetId,
  type DepositSwapProgress,
  type DepositSwapRequest,
} from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  constantFetch,
  describeDepositSwapQuoteContract,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { THORCHAIN_REQUESTS } from './test-requests.ts';
import { amountWithReference, fromThorchain, inWholeCoins, THORCHAIN_COINS, toThorchain } from './thorchain-assets.ts';
import { ThorchainCoins } from './thorchain-coins.ts';
import { THORCHAIN_MEMOLESS_ANSWERED_STATUSES, ThorchainSwaps } from './thorchain-opening.ts';
import { ThorchainStatus } from './thorchain-status.ts';
import { THORCHAIN_ANSWERED_STATUSES, thorchainMemo, ThorchainQuotes } from './thorchain.ts';

interface Fixture {
  recordedAt: string;
  exchanges: RecordedExchange[];
}
const read = (name: string): Fixture =>
  parsePreciseJson(readFileSync(resolve(import.meta.dirname, `../fixtures/${name}.json`), 'utf8')) as Fixture;

const http = (fetch: FetchFn, answered: readonly number[] = THORCHAIN_ANSWERED_STATUSES): HttpClient =>
  new HttpClient(
    new ProviderGate('thorchain', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock: new ManualClock() }),
    {
      fetch,
      answeredStatuses: answered,
    },
  );

const { btc, ltc, sol, xmr, usdcEthereum } = DEPOSIT_SWAP_COINS;
const TRX = THORCHAIN_REQUESTS.request.sell;
const coinOf = (asset: AssetId) => {
  const coin = THORCHAIN_COINS.get(asset);
  if (coin === undefined) throw new Error('not a coin of THORChain');
  return coin;
};

const prices = read('thorchain');
describeDepositSwapQuoteContract('thorchain', {
  create: (fetch, clock) => new ThorchainQuotes({ http: http(fetch), clock }),
  recordedAt: new Date(prices.recordedAt),
  fetch: replayFetch(prices.exchanges),
  ...THORCHAIN_REQUESTS,
  unknownCoin: xmr.asset,
  promisesMinimum: true,
});

describe('the amounts of THORChain', () => {
  it('have eight decimals, whatever the coin has, and are never rounded up', () => {
    expect(toThorchain(40_000_000n, 6)).toBe(4_000_000_000n);
    expect(toThorchain(1_234_567_890_123_456_789n, 18)).toBe(123_456_789n);
    expect(fromThorchain(123_456_789n, 18)).toBe(1_234_567_890_000_000_000n);
    expect(fromThorchain(199n, 6)).toBe(1n);
  });

  it('go down to end with the reference, where the coin itself ends', () => {
    const [trx, bitcoin] = [coinOf(TRX), coinOf(btc.asset)];
    expect(amountWithReference(trx, 3_600_000_000n, '02167')).toBe(3_590_216_700n);
    expect(amountWithReference(trx, 3_600_216_700n, '02167')).toBe(3_600_216_700n);
    expect(amountWithReference(bitcoin, 5_000_000n, '00001')).toBe(4_900_001n);
    expect(amountWithReference(bitcoin, 100n, '02167')).toBeUndefined();
    expect(inWholeCoins(trx, 3_600_217_000n)).toBe('36.002170');
    expect(inWholeCoins(bitcoin, 4_900_001n)).toBe('0.04900001');
  });
});

describe('the prices of THORChain', () => {
  const body = prices.exchanges[0]?.response.body as object;
  const quote = (change: object, request: DepositSwapRequest = THORCHAIN_REQUESTS.request) =>
    new ThorchainQuotes({ http: http(constantFetch(200, { ...body, ...change })) }).quote(request);

  it('tell the least to send: its own, and enough for the last figures not to weigh', async () => {
    // 4 TRX, forty times what the amount may go down by; then its minimum with that margin.
    await expect(quote({}, { ...THORCHAIN_REQUESTS.request, amount: 3_000_000n })).rejects.toMatchObject({
      reason: 'too-small',
      minimum: { units: 4_000_000n },
    });
    await expect(quote({ recommended_min_amount_in: '5000000000' })).rejects.toMatchObject({
      minimum: { units: 50_100_000n },
    });
    const message = 'amount less than min swap amount (recommended_min_amount_in: 372735300): invalid request';
    const refusing = new ThorchainQuotes({ http: http(constantFetch(400, { code: 3, message })) });
    await expect(refusing.quote(THORCHAIN_REQUESTS.request)).rejects.toMatchObject({
      reason: 'too-small',
      minimum: { units: 4_000_000n },
    });
  });

  it('tell apart a network that is stopped and an address it does not take', async () => {
    const saying = (message: string) =>
      new ThorchainQuotes({ http: http(constantFetch(400, { code: 3, message })) }).quote(THORCHAIN_REQUESTS.request);
    await expect(saying('trading is halted, cannot process swap')).rejects.toMatchObject({ reason: 'no-route' });
    await expect(saying('bad destination address: no')).rejects.toMatchObject({ reason: 'blocked' });
  });

  it('sell only the coins of the networks, whose amounts everybody reads the same way', () => {
    const quotes = new ThorchainQuotes({ http: http(constantFetch(200, {})) });
    expect(quotes.supports(TRX, usdcEthereum.asset)).toBe(true);
    expect(quotes.supports(usdcEthereum.asset, TRX)).toBe(false);
    expect([quotes.supports(sol.asset, TRX), quotes.supports(TRX, sol.asset)]).toEqual([false, true]);
  });
});

describe('opening a swap on THORChain', () => {
  const recorded = read('thorchain-opening');
  const recordedAt = Date.parse(recorded.recordedAt);
  type Change = (body: Record<string, unknown>) => object;
  /** The recorded answers, one of them changed. */
  const answers = (path = 'none', change: Change = (body) => body): FetchFn =>
    replayFetch(
      recorded.exchanges.map((exchange) =>
        exchange.request.url.includes(path)
          ? {
              ...exchange,
              response: { ...exchange.response, body: change(exchange.response.body as Record<string, unknown>) },
            }
          : exchange,
      ),
    );
  const { toOpen } = THORCHAIN_REQUESTS;
  const open = (fetch: FetchFn, request: DepositSwapRequest = toOpen) =>
    new ThorchainSwaps({
      http: http(fetch),
      memoless: http(fetch, THORCHAIN_MEMOLESS_ANSWERED_STATUSES),
      clock: new ManualClock(recordedAt),
    }).open(request);

  it('gives the amount that names the swap, a little less than asked, and the address both sources tell', async () => {
    const swap = await open(answers());
    expect(swap).toMatchObject({ provider: 'thorchain', appFeeBps: 114 });
    expect(swap.sellAmount).toBeLessThanOrEqual(toOpen.amount);
    expect(swap.sellAmount).toBeGreaterThan(toOpen.amount - 100_000n);
    const { registered } = JSON.parse(swap.proof) as { registered: { reference: string; memo: string } };
    const { reference, memo } = registered;
    expect(memo.endsWith(`:${toOpen.feeTo}:114`)).toBe(true);
    expect(swap.sellAmount.toString().slice(-5)).toBe(reference);
    expect(swap.depositAddress).toMatch(/^T[1-9A-HJ-NP-Za-km-z]{33}$/u);
    expect(swap.minBuy).toBeGreaterThan(0n);
    expect(swap.minBuy).toBeLessThan(swap.expectedBuy);
    expect(swap.reference).toMatch(/^[0-9A-F]{64}$/u);
    expect(swap.depositBefore.getTime()).toBe(recordedAt + 30 * 60_000);
    expect(swap.proof).toContain(toOpen.refundTo);
  });

  const data = (body: Record<string, unknown>, change: object): object => ({
    ...body,
    data: { ...(body.data as object), ...change },
  });
  it.each<[string, string, Change]>([
    ['the amount names another swap', '/memo/check/', (body) => ({ ...body, memo: '=:b:other:1/1/0' })],
    ['the amount names nothing yet', '/memo/check/', (body) => ({ ...body, memo: '' })],
    ['the amount was used already', '/memo/check/', (body) => ({ ...body, usage_count: '1' })],
    ['somebody paid for it', '/memo/TRON.TRX/', (body) => ({ ...body, used_by_txs: ['AB'] })],
    ['the reference is of another registration', '/memo/TRON.TRX/', (body) => ({ ...body, registration_hash: 'AB' })],
    ['it registered something else', '/register', (body) => ({ ...body, memo: '=:b:other:1/1/0' })],
    ['the two sources tell different addresses', '/preflight', (body) => data(body, { inbound_address: 'Tother' })],
    ['it ends before a slow deposit', '/preflight', (body) => data(body, { seconds_remaining: 3600 })],
  ])('gives no address when %s', async (_case, path, change) => {
    await expect(open(answers(path, change))).rejects.toMatchObject({ name: 'ProviderError' });
  });

  it('waits for who registers and for the nodes to know of it', async () => {
    const late = new Set<string>();
    const fetch = answers();
    const slow: FetchFn = (url, init) => {
      const notYet = ['/memo/check/', '/preflight'].find((path) => url.includes(path) && !late.has(path));
      if (notYet === undefined) return fetch(url, init);
      late.add(notYet);
      const body = notYet.endsWith('/preflight')
        ? { success: false, error: { code: 'PREFLIGHT_FAILED', message: 'Reference ID is not registered yet' } }
        : { code: 3, message: 'not found' };
      return Promise.resolve(Response.json(body, { status: 400 }));
    };
    expect((await open(slow)).depositAddress).toMatch(/^T/u);
    expect(late.size).toBe(2);
  });

  it('refuses a fee without an account or above 10%, a token to send and too little before registering', async () => {
    const { request } = THORCHAIN_REQUESTS;
    const silent: FetchFn = () => Promise.reject(new Error('no call expected'));
    await expect(open(silent, { ...request, appFeeBps: 1 })).rejects.toMatchObject({ reason: 'unsupported' });
    await expect(open(silent, { ...toOpen, appFeeBps: 1001 })).rejects.toMatchObject({ reason: 'fee-too-high' });
    await expect(open(silent, { ...request, sell: usdcEthereum.asset })).rejects.toMatchObject({
      reason: 'unsupported',
    });
    const body = prices.exchanges[0]?.response.body;
    await expect(open(constantFetch(200, body), { ...request, amount: 3_000_000n })).rejects.toMatchObject({
      reason: 'too-small',
    });
  });

  it('writes addresses without the prefix that would end them', () => {
    const request = { ...THORCHAIN_REQUESTS.request, recipient: 'bitcoincash:qpm2', refundTo: 'Tback' };
    expect(thorchainMemo(request, { buy: coinOf(ltc.asset), limit: 5n, fee: undefined })).toBe(
      '=:LTC.LTC:qpm2/Tback:5/1/0',
    );
  });
});

describe('the status of THORChain', () => {
  const [saved, delivered, refunded] = read('thorchain-status').exchanges;
  if (saved === undefined || delivered === undefined || refunded === undefined) throw new Error('empty fixture');
  const registration = saved.response.body as { registration_hash: string };
  const SWAP = { sell: TRX, buy: sol.asset, depositAddress: 'shared', reference: registration.registration_hash };
  const progress = (status: unknown, memo: unknown = registration, code = 200): Promise<DepositSwapProgress> =>
    new ThorchainStatus({
      http: http((url) =>
        Promise.resolve(
          url.includes('/memo/') ? Response.json(memo, { status: code }) : new Response(JSON.stringify(status)),
        ),
      ),
    }).progress(SWAP);
  const body = delivered.response.body as Record<string, unknown>;

  it('tells what arrived, each transaction as its network writes it', async () => {
    expect(await progress(body)).toEqual({
      stage: 'delivered',
      received: 501_002_166n,
      refunded: null,
      delivered: 2_457_554_680n,
      depositTx: 'aeaded0c52190f04e91e05aacd922582db76897ccbd58cdd122817add38ee985',
      payoutTx: '4DqkadDN7JAaiwsWQDu2XLjCs6ApnrsUYcRNRXWUeRv5kiDMghKnF3DWr6TGbRCSvZ5GVgwXLkSkP8Azs76NMdSy',
      refundTx: null,
      trouble: null,
    });
  });

  it('tells a refund', async () => {
    expect(await progress(refunded.response.body)).toMatchObject({
      stage: 'refunded',
      received: 17_054_700n,
      refunded: 15_477_272n,
      delivered: null,
      refundTx: '10cc5e93182dc6697f72f8908af2d39bc0720ac6a440531a4db03735521a6fea',
      trouble: 'other',
    });
    expect(await progress({ ...(refunded.response.body as object), out_txs: [] })).toMatchObject({
      stage: 'refunding',
    });
  });

  it('follows a deposit from when it is seen', async () => {
    const stages = (finalised: boolean) => ({ inbound_finalised: { completed: finalised } });
    expect(await progress({ stages: stages(false) })).toMatchObject({ stage: 'received', received: null });
    expect(await progress({ ...body, out_txs: [], stages: stages(true) })).toMatchObject({
      stage: 'swapping',
      delivered: null,
    });
    const halfway = { ...stages(true), swap_finalised: { completed: false } };
    expect(await progress({ ...body, stages: halfway })).toMatchObject({ stage: 'swapping', payoutTx: null });
  });

  it('waits while nobody sent that amount, and never takes an outage for that', async () => {
    expect(await progress(body, { ...registration, used_by_txs: [] })).toEqual(WAITING_DEPOSIT_SWAP);
    const unknown = { code: 3, message: 'reference memo not found for hash: AB: invalid request' };
    expect(await progress(body, unknown, 400)).toEqual(WAITING_DEPOSIT_SWAP);
    await expect(progress(body, { code: 3, message: 'oops' }, 400)).rejects.toMatchObject({ kind: 'invalid-response' });
    await expect(progress(body, {}, 503)).rejects.toMatchObject({ name: 'ProviderError' });
    await expect(progress(body, { ...registration, registration_hash: 'AB' })).rejects.toThrow('another swap');
  });
});

describe('the coins of THORChain', () => {
  const { exchanges } = read('thorchain-coins');
  const list = (path = 'none', change: (body: unknown) => unknown = (body) => body) =>
    new ThorchainCoins({
      http: http(
        replayFetch(
          exchanges.map((e) =>
            e.request.url.endsWith(path) ? { ...e, response: { ...e.response, body: change(e.response.body) } } : e,
          ),
        ),
      ),
    }).list();

  it('are all there, with the decimals the page already has', async () => {
    const coins = await list();
    expect(coins).toHaveLength(THORCHAIN_COINS.size);
    expect(mergeSwapCoins([], [{ provider: 'thorchain', coins }]).conflicts).toEqual([]);
    expect(coins.find(({ asset }) => asset === usdcEthereum.asset)).toMatchObject({
      name: 'ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48',
      takesDeposits: false,
    });
    expect(coins.find(({ asset }) => asset === TRX)).toMatchObject({
      name: 'TRON.TRX',
      network: 'Tron',
      takesDeposits: true,
    });
  });

  it('leave out a network that is stopped, and take nothing when messages are needed', async () => {
    const stopped = await list('inbound_addresses', (body) =>
      (body as { chain: string }[]).map((place) => (place.chain === 'TRON' ? { ...place, halted: true } : place)),
    );
    expect(stopped.some(({ network }) => network === 'Tron')).toBe(false);
    expect(stopped.some(({ asset }) => asset === ltc.asset)).toBe(true);
    const onlyDelivered = await list('mimir', () => ({ HALTMEMOLESS: 1 }));
    expect(onlyDelivered.some(({ takesDeposits }) => takesDeposits)).toBe(false);
  });
});
