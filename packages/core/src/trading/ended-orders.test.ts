import { describe, expect, it } from 'vitest';
import { endedStatus, endingIsNews, type EndedOrder } from './ended-orders.ts';

const entry: EndedOrder = {
  status: 'cancelled',
  origin: 'user',
  reduceOnly: false,
  execution: 'native',
  reason: null,
  cancelRequested: false,
  replaced: false,
  parentGone: false,
  held: false,
  justTraded: false,
};
const exit: EndedOrder = { ...entry, reduceOnly: true, held: true };

const news = (order: EndedOrder, change: Partial<EndedOrder> = {}): boolean => endingIsNews({ ...order, ...change });

describe('endingIsNews', () => {
  it('tells every entry that ends, unless another takes its place', () => {
    expect(news(entry)).toBe(true);
    expect(news(entry, { status: 'rejected', reason: 'no margin' })).toBe(true);
    expect(news(entry, { cancelRequested: true })).toBe(true);
    expect(news(entry, { replaced: true })).toBe(false);
  });

  it('leaves out what is told elsewhere: a flatten, the entries a bot takes off', () => {
    expect(news(exit, { origin: 'flatten', status: 'rejected' })).toBe(false);
    expect(news(entry, { origin: 'bot', cancelRequested: true })).toBe(false);
    expect(news(entry, { origin: 'bot', status: 'rejected' })).toBe(true);
  });

  it('tells an exit refused or given up while its position is held', () => {
    expect(news(exit, { status: 'rejected', reason: 'price too far' })).toBe(true);
    expect(news(exit, { status: 'expired', execution: 'synthetic', reason: 'gave up' })).toBe(true);
    expect(news(exit, { status: 'rejected', held: false })).toBe(false);
    expect(news(exit, { status: 'rejected', parentGone: true })).toBe(false);
  });

  it('tells an exit the venue took off on its own, not the ones that end with their position', () => {
    expect(news(exit)).toBe(true);
    expect(news(exit, { justTraded: true })).toBe(false);
    expect(news(exit, { cancelRequested: true })).toBe(false);
    expect(news(exit, { reason: 'its exit has ended' })).toBe(false);
    expect(news(exit, { execution: 'synthetic' })).toBe(false);
  });
});

describe('endedStatus', () => {
  it('knows an order that ended before it filled whole', () => {
    expect(endedStatus('expired')).toBe('expired');
    expect(endedStatus('filled')).toBeNull();
    expect(endedStatus('open')).toBeNull();
  });
});
