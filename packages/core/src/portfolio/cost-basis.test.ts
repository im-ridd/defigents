import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { CostLedger, type Measures } from './cost-basis.ts';

const usd = (value: string): Measures => ({ usd: decimal(value) });
const ledger = (): CostLedger => new CostLedger(['usd']);
const BTC = 'btc';
const amount = decimal;

describe('CostLedger', () => {
  it('averages the cost of buys, and realizes a sale against that average', () => {
    const l = ledger();
    l.apply({ type: 'acquire', assetId: BTC, amount: amount('1'), value: usd('100') });
    l.apply({ type: 'acquire', assetId: BTC, amount: amount('1'), value: usd('300') });
    // Average 200; selling one at 250 realizes 50.
    l.apply({ type: 'dispose', assetId: BTC, amount: amount('1'), value: usd('250') });
    expect(l.holding(BTC)).toEqual({ amount: '1', cost: { usd: '200' }, realized: { usd: '50' }, partial: false });
  });

  it('sends coins away at their average cost, without a profit or loss', () => {
    const l = ledger();
    l.apply({ type: 'acquire', assetId: BTC, amount: amount('4'), value: usd('400') });
    l.apply({ type: 'remove', assetId: BTC, amount: amount('1') });
    expect(l.holding(BTC)).toMatchObject({ amount: '3', cost: { usd: '300' }, realized: { usd: '0' } });
  });

  it('keeps the cost of a fee on the coins left, and loses it when none are left', () => {
    const l = ledger();
    l.apply({ type: 'acquire', assetId: 'eth', amount: amount('2'), value: usd('100') });
    l.apply({ type: 'fee', assetId: 'eth', amount: amount('0.5') });
    expect(l.holding('eth')).toMatchObject({ amount: '1.5', cost: { usd: '100' } });
    l.apply({ type: 'fee', assetId: 'eth', amount: amount('1.5') });
    expect(l.holding('eth')).toMatchObject({ amount: '0', cost: { usd: '0' }, realized: { usd: '-100' } });
  });

  it('moves the cost of what went out to what came in (a power up, a deposit)', () => {
    const l = ledger();
    l.apply({ type: 'acquire', assetId: 'steem', amount: amount('100'), value: usd('10') });
    l.apply({
      type: 'convert',
      out: [{ assetId: 'steem', amount: amount('50') }],
      in: [{ assetId: 'vests', amount: amount('90000'), weight: decimal('6') }],
    });
    expect(l.holding('steem')).toMatchObject({ amount: '50', cost: { usd: '5' } });
    expect(l.holding('vests')).toMatchObject({ amount: '90000', cost: { usd: '5' }, realized: { usd: '0' } });
  });

  it('marks coins of unknown price or beyond what was held, and realizes only what it held', () => {
    const l = ledger();
    l.apply({ type: 'acquire', assetId: BTC, amount: amount('1'), value: null });
    expect(l.holding(BTC)).toMatchObject({ cost: { usd: '0' }, partial: true });
    const m = ledger();
    m.apply({ type: 'acquire', assetId: BTC, amount: amount('1'), value: usd('100') });
    // Two sold for 300: only the one held realizes (150 − 100).
    m.apply({ type: 'dispose', assetId: BTC, amount: amount('2'), value: usd('300') });
    expect(m.holding(BTC)).toEqual({ amount: '0', cost: { usd: '0' }, realized: { usd: '50' }, partial: true });
  });

  it('keeps every unit apart, and a unit without a rate becomes unknown', () => {
    const l = new CostLedger(['usd', 'eur']);
    l.apply({
      type: 'acquire',
      assetId: BTC,
      amount: amount('1'),
      value: { usd: decimal('110'), eur: decimal('100') },
    });
    l.apply({ type: 'acquire', assetId: BTC, amount: amount('1'), value: { usd: decimal('110'), eur: null } });
    expect(l.holding(BTC).cost).toEqual({ usd: '220', eur: null });
  });
});
