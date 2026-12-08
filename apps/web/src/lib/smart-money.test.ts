import { describe, expect, it } from 'vitest';
import {
  curveChange,
  curvePoints,
  flowWords,
  fractionPercent,
  groupMoves,
  leanText,
  longPercent,
  moveTitle,
  moveTone,
  perpCoinName,
  tradersSides,
  noPerpAccount,
  plainPercent,
  shareText,
  sidesText,
  storyFacts,
  storyResult,
  storyLogo,
  storyTitle,
  storyTone,
  txLink,
  traderName,
} from './smart-money.ts';
import type { StoryView, TraderMove } from '@defigents/api-contract';

describe('smart money words', () => {
  it('writes fractions as percentages', () => {
    expect(fractionPercent('0.125')).toBe('+12.5%');
    expect(fractionPercent('-0.031')).toBe('−3.1%');
    expect(fractionPercent(null)).toBe('');
    expect(plainPercent('0.1')).toBe('10%');
    expect(plainPercent(null)).toBe('—');
  });

  it('names a move by what it did', () => {
    expect(moveTitle({ kind: 'open', side: 'long', quantity: '1' })).toBe('Opened long');
    expect(moveTitle({ kind: 'flip', side: 'short', quantity: '1' })).toBe('Flipped to short');
    expect(moveTitle({ kind: 'swap', side: null, quantity: '-2500' })).toBe('Sold');
    expect(moveTitle({ kind: 'swap', side: null, quantity: '10' })).toBe('Bought');
    expect(moveTitle({ kind: 'send', side: null, quantity: '-1' })).toBe('Sent');
    expect(moveTone({ kind: 'close', quantity: '1' })).toBe('down');
    expect(moveTone({ kind: 'receive', quantity: '1' })).toBe('up');
  });

  it('turns a curve into chart points and its change', () => {
    const perp = {
      accountValue: '0',
      positions: [],
      curves: {
        day: [],
        week: [
          [0, '100', '0'],
          [86_400_000, '150', '40'],
        ] as [number, string, string][],
        month: [],
        allTime: [],
      },
      updatedAt: '2026-12-05T00:00:00.000Z',
      live: true,
    };
    const pnl = curvePoints(perp, 'week', 'pnl');
    expect(pnl).toEqual([
      { ts: '1970-01-01T00:00:00.000Z', value: '0' },
      { ts: '1970-01-02T00:00:00.000Z', value: '40' },
    ]);
    expect(curveChange(pnl)).toBe(40);
    expect(curveChange([])).toBeNull();
    expect(noPerpAccount(perp)).toBe(true);
    expect(noPerpAccount(null)).toBe(false);
  });
});

describe('grouping moves', () => {
  const move = (ts: string, over: Partial<TraderMove> = {}): TraderMove => ({
    ts,
    followedId: '00000000-0000-4000-8000-000000000001',
    address: '0x0000000000000000000000000000000000000001',
    label: 'Whale',
    source: 'venue:hyperliquid',
    sourceName: 'Hyperliquid',
    kind: 'reduce',
    asset: 'LIT',
    symbol: 'LIT',
    logoUrl: null,
    side: 'short',
    quantity: '5000',
    price: '2',
    valueUsd: '10000',
    realizedPnl: '-400',
    hash: null,
    approximate: false,
    ...over,
  });

  it('adds up the fills of one order', () => {
    const groups = groupMoves([
      move('2026-12-05T10:10:00.000Z'),
      move('2026-12-05T10:05:00.000Z', { realizedPnl: null }),
      move('2026-12-05T10:00:00.000Z', { approximate: true }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      count: 3,
      since: '2026-12-05T10:00:00.000Z',
      quantity: '15000',
      valueUsd: '30000',
      realizedPnl: '-800',
      approximate: true,
    });
    expect(groups[0]?.move.ts).toBe('2026-12-05T10:10:00.000Z');
  });

  it('keeps apart other assets, kinds, wallets and fills far in time', () => {
    const groups = groupMoves([
      move('2026-12-05T10:10:00.000Z', { kind: 'close' }),
      move('2026-12-05T10:09:00.000Z'),
      move('2026-12-05T10:08:00.000Z', { asset: 'BTC' }),
      move('2026-12-05T10:07:00.000Z', { followedId: '00000000-0000-4000-8000-000000000002' }),
      move('2026-12-05T10:06:00.000Z'),
      move('2026-12-05T09:00:00.000Z'),
    ]);
    expect(groups.map((g) => g.count)).toEqual([1, 1, 1, 1, 1, 1]);
  });
});

const ETH_PERP: NonNullable<StoryView['perp']> = {
  asset: 'venue:hyperliquid/perp:ETH',
  symbol: 'ETH',
  logoUrl: null,
  side: 'short',
  orders: 2,
  positionBefore: '0',
  positionAfter: '-15',
  averagePrice: '3100',
  realizedPnl: '0',
  fees: '0',
  change: null,
  leverage: '5',
  now: null,
};

function leg(symbol: string, quantity: string): StoryView['legs'][number] {
  return { asset: `eip155:8453/erc20:${symbol}`, symbol, logoUrl: `https://logo/${symbol}`, quantity, valueUsd: null };
}

describe('stories', () => {
  it('names a perp story by the position and tones it by where the bet went', () => {
    const opened = { kind: 'opened' as const, perp: ETH_PERP, legs: [] };
    expect(storyTitle(opened)).toEqual({ action: 'Opened short', subject: 'ETH' });
    expect(storyTone(opened)).toBe('down');
    const coverShort = { kind: 'reduced' as const, perp: { ...ETH_PERP, positionBefore: '-15', positionAfter: '-5' } };
    expect(storyTitle({ ...coverShort, legs: [] }).action).toBe('Reduced short');
    expect(storyTone({ ...coverShort, legs: [] })).toBe('up');
    expect(storyTitle({ kind: 'flipped', perp: { ...ETH_PERP, side: 'long' }, legs: [] }).action).toBe(
      'Flipped to long',
    );
    expect(storyTitle({ kind: 'round-trip', perp: ETH_PERP, legs: [] }).action).toBe('In and out of short');
  });

  it('names an EVM story by what left and entered the wallet', () => {
    const swap = { kind: 'swapped' as const, perp: null, legs: [leg('USDC', '-6000'), leg('AERO', '5000')] };
    expect(storyTitle(swap)).toEqual({ action: 'Swapped', subject: 'USDC → AERO' });
    expect(storyTone(swap)).toBe('neutral');
    expect(storyLogo(swap)).toEqual({ url: 'https://logo/AERO', symbol: 'AERO' });
    expect(storyTitle({ kind: 'swapped', perp: null, legs: [leg('AERO', '5')] })).toEqual({
      action: 'Bought',
      subject: 'AERO',
    });
    expect(storyTitle({ kind: 'sent', perp: null, legs: [leg('ETH', '-1')] })).toEqual({
      action: 'Sent',
      subject: 'ETH',
    });
    expect(storyTone({ kind: 'received', perp: null, legs: [] })).toBe('up');
  });

  it('lists the facts and the weight on the account', () => {
    expect(storyFacts({ perp: ETH_PERP })).toEqual(['5×', '2 orders']);
    expect(storyFacts({ perp: { ...ETH_PERP, orders: 1, leverage: null, change: '-0.066666' } })).toEqual([
      'position −7%',
    ]);
    expect(storyFacts({ perp: null })).toEqual([]);
    expect(shareText('0.2325')).toBe('23.3% of account');
    expect(shareText('0.0002')).toBe('<0.1% of account');
    expect(shareText('3.359015')).toBe('3.4× account');
    expect(shareText(null)).toBe('');
  });

  it('tells a PnL from the fees of an order that closed nothing', () => {
    expect(storyResult({ realizedPnl: '-2700', fees: '2700' })).toEqual({ label: 'fees', usd: '2700' });
    expect(storyResult({ realizedPnl: '48.5', fees: '1.5' })).toEqual({ label: 'PnL', usd: '48.5' });
    expect(storyResult({ realizedPnl: '0', fees: '0' })).toBeNull();
  });

  it('says which way the money went on a coin', () => {
    expect(flowWords({ netUsd: '-46500', buyers: 0, sellers: 2 })).toEqual({
      direction: 'Net selling',
      traders: '2 selling',
    });
    expect(flowWords({ netUsd: '1200', buyers: 3, sellers: 1 })).toEqual({
      direction: 'Net buying',
      traders: '3 buying · 1 selling',
    });
  });

  it('links a story to its explorer', () => {
    expect(txLink('venue:hyperliquid', '0xabc')).toBe('https://app.hyperliquid.xyz/explorer/tx/0xabc');
    expect(txLink('eip155:8453', '0xabc')).toBe('https://basescan.org/tx/0xabc');
    expect(txLink('eip155:8453', null)).toBeUndefined();
  });
});

describe('positioning', () => {
  it('says which way a group leans and how the money splits', () => {
    expect(leanText({ netUsd: '200000' })).toBe('Net long');
    expect(leanText({ netUsd: '-5.5' })).toBe('Net short');
    expect(leanText({ netUsd: '0' })).toBe('Flat');
    expect(longPercent({ longUsd: '300000', shortUsd: '100000' })).toBe(75);
    expect(longPercent({ longUsd: '0', shortUsd: '0' })).toBe(50);
    expect(sidesText({ longs: 23, shorts: 7 })).toBe('23 long · 7 short');
  });

  it('adds up the traders of a coin and knows which symbols can be perps', () => {
    expect(
      tradersSides([
        { side: 'long', valueUsd: '100' },
        { side: 'long', valueUsd: '50.5' },
        { side: 'short', valueUsd: '20' },
      ]),
    ).toEqual({ longs: 2, shorts: 1, longUsd: '150.5', shortUsd: '20' });
    expect(perpCoinName('kPEPE')).toBe('kPEPE');
    expect(perpCoinName('USDC.e')).toBeUndefined();
    expect(perpCoinName(null)).toBeUndefined();
  });
});

describe('traderName', () => {
  const label = {
    source: 'nansen',
    scope: 'hyperliquid' as const,
    label: 'Smart',
    pnlUsd: '1',
    roi: null,
    trades: null,
  };
  const vault = { name: 'Growi HF', leader: '0x' + 'a'.repeat(40), tvl: '1000000', apr: '0.3' };

  it("gives the vault's name first, then the venue's, then a provider's label", () => {
    expect(traderName({ displayName: 'Whale', smartMoney: label, vault })).toBe('Growi HF');
    expect(traderName({ displayName: 'Whale', smartMoney: label, vault: null })).toBe('Whale');
    expect(traderName({ displayName: null, smartMoney: label, vault: null })).toBe('Smart');
    expect(traderName({ displayName: null, smartMoney: null, vault: null })).toBeNull();
  });
});
