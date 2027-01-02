import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEPOSIT_SWAP_COINS, WAITING_DEPOSIT_SWAP, type DepositSwapProgress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import { constantFetch, parsePreciseJson, replayFetch, type RecordedExchange } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { NearIntentsStatus } from './near-intents-status.ts';
import { RelayStatus } from './relay-status.ts';

const { btc, eth } = DEPOSIT_SWAP_COINS;

const recorded = (service: string): RecordedExchange => {
  const path = resolve(import.meta.dirname, `../fixtures/${service}-status.json`);
  const { exchanges } = parsePreciseJson(readFileSync(path, 'utf8')) as { exchanges: RecordedExchange[] };
  const [first] = exchanges;
  if (first === undefined) throw new Error('empty fixture');
  return first;
};
const NEAR = recorded('near-intents');
const RELAY = recorded('relay');
const addressOf = ({ request }: RecordedExchange): string =>
  new URL(request.url).searchParams.get('depositAddress') ?? '';

const http = (service: string, fetch: FetchFn): HttpClient =>
  new HttpClient(new ProviderGate(service, { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }), { fetch });

const near = (fetch: FetchFn): Promise<DepositSwapProgress> =>
  new NearIntentsStatus({ http: http('near-intents', fetch), apiKey: 'key' }).progress({
    sell: btc.asset,
    buy: eth.asset,
    depositAddress: addressOf(NEAR),
    reference: 'near',
  });
const relay = (fetch: FetchFn): Promise<DepositSwapProgress> =>
  new RelayStatus({ http: http('relay', fetch), apiKey: 'key' }).progress({
    sell: btc.asset,
    buy: eth.asset,
    depositAddress: addressOf(RELAY),
    reference: 'relay',
  });

describe('a swap nobody funded', () => {
  it('waits, on both services', async () => {
    expect(await near(replayFetch([NEAR]))).toEqual(WAITING_DEPOSIT_SWAP);
    expect(await relay(replayFetch([RELAY]))).toEqual(WAITING_DEPOSIT_SWAP);
  });

  it('is never mistaken for one when the service is down', async () => {
    for (const status of [near, relay]) {
      await expect(status(constantFetch(503, {}))).rejects.toMatchObject({ name: 'ProviderError' });
      await expect(status(constantFetch(200, { hello: 'there' }))).rejects.toMatchObject({ kind: 'invalid-response' });
    }
  });
});

describe('the status of NEAR Intents', () => {
  const body = NEAR.response.body as { swapDetails: object; quoteResponse: { quote: object } };
  const answer = (status: string, details: object = {}): FetchFn =>
    constantFetch(200, { ...body, status, swapDetails: { ...body.swapDetails, ...details } });
  const deposit = { depositedAmount: '2000000', originChainTxHashes: [{ hash: 'in', explorerUrl: 'https://x' }] };

  it.each([
    ['KNOWN_DEPOSIT_TX', 'received'],
    ['PROCESSING', 'swapping'],
    ['INCOMPLETE_DEPOSIT', 'incomplete'],
  ])('%s is %s, without an arrival before the end', async (status, stage) => {
    const progress = await near(answer(status, { ...deposit, amountOut: '622000000000000000' }));
    expect(progress).toMatchObject({ stage, received: 2_000_000n, delivered: null, depositTx: 'in', trouble: null });
  });

  it('tells what arrived and with which transaction', async () => {
    const paid = { amountOut: '622000000000000000', destinationChainTxHashes: [{ hash: 'out', explorerUrl: 'x' }] };
    expect(await near(answer('SUCCESS', { ...deposit, ...paid }))).toEqual({
      stage: 'delivered',
      received: 2_000_000n,
      refunded: null,
      delivered: 622_000_000_000_000_000n,
      depositTx: 'in',
      payoutTx: 'out',
      refundTx: null,
      trouble: null,
    });
  });

  it('tells a refund with its reason, and names no transaction when there are several', async () => {
    const refund = {
      refundedAmount: '1998100',
      refundReason: 'PARTIAL_DEPOSIT',
      originChainTxHashes: [{ hash: 'one' }, { hash: 'two' }],
    };
    expect(await near(answer('REFUNDED', { ...deposit, ...refund }))).toMatchObject({
      stage: 'refunded',
      refunded: 1_998_100n,
      depositTx: null,
      trouble: 'wrong-amount',
    });
    expect(await near(answer('FAILED', deposit))).toMatchObject({ stage: 'failed', trouble: 'other' });
  });

  it('refuses the status of another swap', async () => {
    const quote = { ...body.quoteResponse.quote, depositAddress: 'bc1other' };
    const other = constantFetch(200, { ...body, quoteResponse: { ...body.quoteResponse, quote } });
    await expect(near(other)).rejects.toMatchObject({ kind: 'invalid-response' });
  });
});

describe('the status of Relay', () => {
  const BTC = { chainId: 8_253_038, address: 'bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8' };
  const ETH = { chainId: 1, address: '0x0000000000000000000000000000000000000000' };
  /** The shape of the answers of `GET /requests/v3`, checked against 350 published ones on 2026-12-29. */
  const attempt = (status: string, data: object = {}, change: object = {}): object => ({
    id: '0x1',
    status,
    supersededByRequestId: null,
    createdAt: '2026-12-29T10:00:00.000Z',
    depositAddress: { address: addressOf(RELAY), type: 'strict', depositTxHash: 'in' },
    data: {
      failReason: null,
      refundFailReason: null,
      outTxs: [],
      route: { actual: { origin: { inputCurrency: { currency: BTC, amount: '2000000' } } } },
      ...data,
    },
    ...change,
  });
  const read = (...requests: object[]): Promise<DepositSwapProgress> => relay(constantFetch(200, { requests }));
  const delivered = {
    outTxs: [{ txHash: 'out' }],
    route: { actual: { destination: { outputCurrency: { currency: ETH, amount: '622000000000000000' } } } },
  };

  it('follows a deposit until it is delivered', async () => {
    expect(await read(attempt('depositing'))).toMatchObject({ stage: 'received', depositTx: 'in' });
    expect(await read(attempt('submitted'))).toMatchObject({ stage: 'swapping', received: 2_000_000n });
    expect(await read(attempt('success', delivered))).toMatchObject({
      stage: 'delivered',
      delivered: 622_000_000_000_000_000n,
      payoutTx: 'out',
      trouble: null,
    });
  });

  it('answers for the attempt that took the first deposit, not for a replaced or a later one', async () => {
    const replaced = attempt('waiting', {}, { id: '0x0', createdAt: '2026-12-29T09:00:00.000Z' });
    const old = attempt('failure', {}, { createdAt: '2026-12-29T09:30:00.000Z', supersededByRequestId: '0x1' });
    const second = attempt('refund', {}, { id: '0x2', createdAt: '2026-12-29T11:00:00.000Z' });
    expect(await read(second, attempt('success', delivered), old, replaced)).toMatchObject({ stage: 'delivered' });
    expect(await read(replaced)).toEqual(WAITING_DEPOSIT_SWAP);
  });

  it('does not count an amount of another coin', async () => {
    const other = { actual: { destination: { outputCurrency: { currency: BTC, amount: '5' } } } };
    expect(await read(attempt('success', { ...delivered, route: other }))).toMatchObject({ delivered: null });
  });

  it('tells a refund on its way, made, and one that will never come by itself', async () => {
    expect(await read(attempt('failure', { failReason: 'SLIPPAGE' }))).toMatchObject({
      stage: 'refunding',
      trouble: 'price-moved',
    });
    const refund = { outTxs: [{ txHash: 'back' }], refundCurrencyData: { currency: BTC, amount: '1990000' } };
    expect(await read(attempt('refund', { ...refund, failReason: 'N/A' }))).toMatchObject({
      stage: 'refunded',
      refunded: 1_990_000n,
      refundTx: 'back',
      trouble: 'other',
    });
    const stuck = { failReason: 'UNKNOWN', refundFailReason: 'REFUND_RECIPIENT_IS_VASP' };
    expect(await read(attempt('failure', stuck))).toMatchObject({ stage: 'failed', trouble: 'refund-stuck' });
    expect(await read(attempt('failure', { failReason: 'BLOCKED_WALLET' }))).toMatchObject({
      stage: 'failed',
      trouble: 'blocked',
    });
  });
});
