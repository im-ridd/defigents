import { decimal, IMPERIAL, perpAssetId, VenueRefusedError, type OrderToFind, type OrderType } from '@defigents/core';
import type { FetchFn } from '@defigents/providers';
import { constantFetch, jsonResponse } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { TRADING_ACCOUNT } from './test-addresses.ts';
import {
  instrumentOf,
  posting,
  quietFetch,
  recordedAt,
  recordedFetch,
  request,
  signedAs,
  signInAnswers,
  STOP,
  venueOf,
} from './testing.ts';

/** Imperial's own trailing stop (ADR 0058), on the shorts the recorded account holds. */

const HYPE_MINT = '98sMhvDwXj1RQi5c5Mndm3vPe9cBqPrbLaufMXFNMh5g';
const TRAILING_PDA = '2xcrzzh5Xxz5Mfw8Fx7frjm5akYuLmqbCSjRbgmnHkaH';

const quiet = venueOf(quietFetch);
const trail = (distance: string, activation: string | null = null): OrderType => ({
  kind: 'trailing',
  distance: { unit: 'price', value: decimal(distance) },
  activationPrice: activation === null ? null : decimal(activation),
});
const onHype = { symbol: 'HYPE', reduceOnly: true, size: '4.81' };

describe('a trailing stop on Imperial', () => {
  const sending = async (type: OrderType, side: 'buy' | 'sell' = 'buy') => {
    const answer = { success: true, orderPda: TRAILING_PDA };
    const { fetch, posts } = posting({ ...signInAnswers, '/mobile/orders': [[200, answer]] });
    const [unsigned] = quiet.orderActions([request(STOP, side, type, onHype)], recordedAt);
    const outcomes = await venueOf(fetch).submit(TRADING_ACCOUNT, signedAs(unsigned));
    return { outcomes, body: posts.at(-1)?.body as Record<string, unknown> & { extraData: Record<string, unknown> } };
  };

  it('is written by its distance in dollars only', () => {
    const [action] = quiet.orderActions([request(STOP, 'buy', trail('1.5', '65'), onHype)], recordedAt);
    expect(action?.action).toEqual({
      type: 'trail',
      symbol: 'HYPE',
      trailing: { id: STOP, side: 'buy', size: '4.81', distance: '1.5', activation: '65' },
    });
    const share: OrderType = { kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null };
    expect(() => quiet.orderActions([request(STOP, 'buy', share, onHype)], recordedAt)).toThrow(VenueRefusedError);
  });

  it('that starts at once has a worst price well behind its first level', async () => {
    const { outcomes, body } = await sending(trail('1.5'));
    expect(outcomes).toEqual([{ status: 'open', venueOrderId: TRAILING_PDA }]);
    expect(body).toMatchObject({
      action: 1,
      orderType: 4,
      side: 1,
      closeBps: 10_000,
      sizeUsd: 336_453_600,
      collateralAmount: 0,
      triggerCondition: 0,
      slippageBps: 500,
      extraData: { ratchetSize: 1_500_000_000, sunriseSeat: 2, sunrisePositionEpoch: 486_224_243 },
    });
    const mark = Number(body.triggerPrice);
    const worst = Number(body.extraData.worstPrice);
    // Above the price for a short: the distance, and 5% of the price as room.
    expect(worst).toBeCloseTo(mark * 1.05 + 1_500_000_000, -1);
  });

  it('that waits for a price starts to follow exactly there', async () => {
    const { body } = await sending(trail('1.5', '65'));
    expect(body.extraData.worstPrice).toBe(66_500_000_000);
  });

  it('is not sent for the other side of the position', async () => {
    await expect(sending(trail('1.5'), 'sell')).rejects.toThrow(/no such position to close/);
  });

  it('is read with where it is, once it follows the price', async () => {
    const row = {
      orderPda: TRAILING_PDA,
      wallet: TRADING_ACCOUNT,
      marketMint: HYPE_MINT,
      side: 'long',
      orderType: 'ratchet',
      action: 'decrease',
      underwriter: 'sunrise',
      profileIndex: 0,
      sizeUsd: '336453600',
      collateralAmount: '0',
      triggerPrice: '49400000000',
      status: 'active',
      createdAt: 1_794_950_158,
    };
    const read = async (over: Record<string, unknown>) => {
      const fetch = constantFetch(200, { passthroughOrders: [{ ...row, ...over }] });
      const [open] = await venueOf(fetch).openOrders(TRADING_ACCOUNT);
      return open?.trail;
    };
    const asked = { worst_price: 49_400_000_000, ratchet_size: '1000000000' };
    expect(await read({ currentBestPriceUsd: '51.66', orderData: asked })).toEqual({ level: '50.66', best: '51.66' });
    // Not a distance past the worst price yet.
    expect(await read({ currentBestPriceUsd: '50.1', orderData: asked })).toEqual({ level: null, best: null });
    const short = { side: 'short', orderData: { ...asked, worst_price: 52_000_000_000 } };
    expect(await read({ ...short, currentBestPriceUsd: '50.5' })).toEqual({ level: '51.5', best: '50.5' });
    // A shape never seen says nothing, and hides no order.
    expect(await read({ currentBestPriceUsd: {}, orderData: 'x' })).toEqual({ level: null, best: null });
    expect(await read({ orderType: 'stop_limit' })).toBeUndefined();
  });

  /** One that closed a long, as read from the history of a public account on 2026-12-26; the market is changed. */
  const past = {
    orderPda: TRAILING_PDA,
    marketMint: HYPE_MINT,
    side: 'long',
    orderType: 'ratchet',
    limitMode: null,
    action: 'decrease',
    sizeUsd: '14485800000',
    collateralAmount: '0',
    slippageBps: 300,
    triggerPrice: '49400000000',
    triggerCondition: 'below',
    executionTriggerPrice: '50650000000',
    bestPriceSeen: '51660000000',
    displayStatus: 'triggered',
    status: 'executed',
    underwriter: 'sunrise',
    profileIndex: 0,
    createdAt: 1_794_950_158,
    executedAt: 1_794_950_466,
    filledSizeUsd: '15523504837',
    avgFillPrice: '50774130132',
    fillCount: 1,
    childCount: 0,
    ratchet: { trailDistance: '1000000000', referencePrice: '47500000000' },
  };

  it('is found by its distance when the answer was lost', async () => {
    const history: FetchFn = (url, init) =>
      url.includes('/order-history?')
        ? Promise.resolve(jsonResponse(200, { orders: [past], hasMore: false }))
        : recordedFetch(url, init);
    const intent = request(STOP, 'sell', trail('1'), { ...onHype, size: '305.73' }).intent;
    const lost: OrderToFind = { id: STOP, venueOrderId: null, sendBy: new Date(1_794_950_178_000), intent };
    const find = (over: Partial<OrderToFind['intent']>) =>
      venueOf(history).findOrder(TRADING_ACCOUNT, { ...lost, intent: { ...intent, ...over } });
    expect(await find({})).toEqual({ venueOrderId: TRAILING_PDA, status: 'filled', reason: null });
    for (const other of [{ type: trail('2') }, { side: 'buy' as const }, { market: perpAssetId(IMPERIAL, 'BTC') }]) {
      expect(await find(other)).toBeNull();
    }
  });

  it('is cancelled by its address like any other', () => {
    const cancel = { instrument: instrumentOf('HYPE'), type: trail('1'), withEntry: false };
    const [action] = quiet.cancelActions([{ ...cancel, orderId: STOP, venueOrderId: TRAILING_PDA }], recordedAt);
    expect(action?.action).toEqual({ type: 'cancel', symbol: 'HYPE', id: STOP, order: TRAILING_PDA });
  });
});
