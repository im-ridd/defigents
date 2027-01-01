import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEPOSIT_SWAP_COINS, DepositSwapRefusedError, keepsPromise, type DepositSwapOpener } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, type FetchFn } from '@defigents/providers';
import {
  constantFetch,
  ManualClock,
  parsePreciseJson,
  replayFetch,
  type RecordedExchange,
} from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { NEAR_INTENTS_ANSWERED_STATUSES, NearIntentsSwaps } from './near-intents.ts';
import { RELAY_ANSWERED_STATUSES, RelaySwaps } from './relay.ts';
import { BITCOIN_TO_ETHER, TOO_SMALL } from './test-requests.ts';

interface Fixture {
  recordedAt: string;
  exchanges: RecordedExchange[];
}
type Body = Readonly<Record<string, object>>;

const read = (service: string): Fixture =>
  parsePreciseJson(
    readFileSync(resolve(import.meta.dirname, `../fixtures/${service}-opening.json`), 'utf8'),
  ) as Fixture;

const HOUR = 3_600_000;

const SERVICES = [
  { id: 'near-intents', make: NearIntentsSwaps, answered: NEAR_INTENTS_ANSWERED_STATUSES },
  { id: 'relay', make: RelaySwaps, answered: RELAY_ANSWERED_STATUSES },
] as const;

function openerOf({ id, make: Make, answered }: (typeof SERVICES)[number], fetch: FetchFn): DepositSwapOpener {
  const clock = new ManualClock(Date.parse(read(id).recordedAt));
  const gate = new ProviderGate(id, { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }, { clock });
  return new Make({ http: new HttpClient(gate, { fetch, answeredStatuses: answered }), clock });
}

/** The recorded answer, changed. */
function changed(id: string, change: (body: Body) => unknown): FetchFn {
  const [first] = read(id).exchanges;
  if (first === undefined) throw new Error('empty fixture');
  const body = change(structuredClone(first.response.body) as Body);
  return replayFetch([{ ...first, response: { ...first.response, body } }]);
}

const merge = (value: object, more: object): object => ({ ...value, ...more });
/** One part of the answer, changed. */
const inside = (body: Body, part: string, more: object): object => merge(body[part] ?? {}, more);

describe.each(SERVICES)('opening a swap on $id', (service) => {
  const { id } = service;

  it('gives an address, what it promises and until when to send', async () => {
    const { recordedAt, exchanges } = read(id);
    const swap = await openerOf(service, replayFetch(exchanges)).open(BITCOIN_TO_ETHER);
    expect(swap).toMatchObject({ provider: id, sellAmount: 2_000_000n, appFeeBps: 0 });
    expect(swap.depositAddress).toMatch(/^bc1q[0-9a-z]{38}$/u);
    expect(swap.minBuy).toBeGreaterThan(0n);
    expect(swap.minBuy).toBeLessThan(swap.expectedBuy);
    expect(swap.depositBefore.getTime()).toBe(Date.parse(recordedAt) + HOUR);
    expect(swap.proof).toContain(swap.depositAddress);
    expect(swap.proof).toContain(swap.reference);
  });

  it('refuses before calling a coin it does not have', async () => {
    const silent: FetchFn = () => Promise.reject(new Error('no call expected'));
    const opener = openerOf(service, silent);
    const { xmr } = DEPOSIT_SWAP_COINS;
    expect(opener.supports(BITCOIN_TO_ETHER.sell, xmr.asset)).toBe(false);
    await expect(opener.open({ ...BITCOIN_TO_ETHER, buy: xmr.asset })).rejects.toBeInstanceOf(DepositSwapRefusedError);
  });

  it('sends our fee to the account of the request, and opens nothing with a fee and no account', async () => {
    const [recorded] = read(id).exchanges;
    const sent: string[] = [];
    const listening: FetchFn = (_url, init) => {
      if (typeof init.body === 'string') sent.push(init.body);
      return Promise.resolve(Response.json(recorded?.response.body));
    };
    const opener = openerOf(service, listening);
    const withFee = { ...BITCOIN_TO_ETHER, appFeeBps: 200 };
    await expect(opener.open(withFee)).rejects.toMatchObject({ reason: 'unsupported' });
    expect(sent).toEqual([]);
    await opener.open({ ...withFee, feeTo: '0xours' }).catch(() => undefined);
    const fee = id === 'relay' ? '200' : 200;
    expect(JSON.parse(sent[0] ?? '{}')).toMatchObject({ appFees: [{ recipient: '0xours', fee }] });
  });

  it('passes a refusal on', async () => {
    const body = { message: 'Amount is too low for bridge', errorCode: 'AMOUNT_TOO_LOW' };
    const opener = openerOf(service, constantFetch(400, body));
    await expect(opener.open(TOO_SMALL)).rejects.toMatchObject({ reason: 'too-small' });
  });
});

describe('an answer that is not the swap asked for is never shown', () => {
  const [near, relay] = SERVICES;
  const nearCases: [string, (body: Body) => unknown][] = [
    ['another recipient', (b) => merge(b, { quoteRequest: inside(b, 'quoteRequest', { recipient: '0xother' }) })],
    ['another refund address', (b) => merge(b, { quoteRequest: inside(b, 'quoteRequest', { refundTo: 'other' }) })],
    ['a memo', (b) => merge(b, { quote: inside(b, 'quote', { depositMemo: '42' }) })],
    ['no address', (b) => merge(b, { quote: inside(b, 'quote', { depositAddress: undefined }) })],
    ['an early deadline', (b) => merge(b, { quote: inside(b, 'quote', { deadline: '2026-12-28T23:00:00.000Z' }) })],
  ];
  it.each(nearCases)('near-intents: %s', async (_case, change) => {
    const opener = openerOf(near, changed('near-intents', change));
    await expect(opener.open(BITCOIN_TO_ETHER)).rejects.toMatchObject({ name: 'ProviderError' });
  });

  const step = (address: string): object => ({ depositAddress: { address } });
  const relayCases: [string, (body: Body) => unknown][] = [
    ['another recipient', (b) => merge(b, { details: inside(b, 'details', { recipient: '0xother' }) })],
    ['no address', (b) => merge(b, { steps: [{ id: 'deposit' }] })],
    ['two addresses', (b) => merge(b, { steps: [step('one'), step('two')] })],
  ];
  it.each(relayCases)('relay: %s', async (_case, change) => {
    const opener = openerOf(relay, changed('relay', change));
    await expect(opener.open(BITCOIN_TO_ETHER)).rejects.toMatchObject({ name: 'ProviderError' });
  });
});

describe('keepsPromise', () => {
  it('lets a half percent go, and anything better', () => {
    expect(keepsPromise(1000n, 995n)).toBe(true);
    expect(keepsPromise(1000n, 994n)).toBe(false);
    expect(keepsPromise(1000n, 2000n)).toBe(true);
  });
});
