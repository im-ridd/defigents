import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import {
  analysisOrder,
  analyzeCurve,
  analyzeExposure,
  analyzeStyle,
  holdingHours,
  isListedVault,
  isTraderCandidate,
  movedFirst,
  vaultsFirst,
} from './metrics.ts';
import {
  HYPERLIQUID,
  perpAssetId,
  traderAddress,
  type CurvePoint,
  type LeaderboardEntry,
  type PerpFill,
  type PerpPosition,
  type PerpVault,
  type WindowStats,
} from './model.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = new Date('2026-12-05T00:00:00Z');
const BTC = perpAssetId(HYPERLIQUID, 'BTC');
const ETH = perpAssetId(HYPERLIQUID, 'ETH');

/** A curve point `daysAgo` days before NOW. */
function point(daysAgo: number, pnl: string, accountValue = '100000'): CurvePoint {
  return { time: new Date(NOW.getTime() - daysAgo * DAY), pnl: decimal(pnl), accountValue: decimal(accountValue) };
}

describe('analyzeCurve', () => {
  it('counts the fortnights in profit among the last six', () => {
    // PnL every 14 days, oldest first: up, down, up, up, flat, up.
    const pnl = ['0', '10', '5', '20', '30', '30', '40'];
    const points = pnl.map((v, i) => point((pnl.length - 1 - i) * 14, v));
    const analysis = analyzeCurve(points, NOW);
    expect(analysis).toMatchObject({ positiveFortnights: 4, fortnights: 6 });
  });

  it('counts only the fortnights the curve covers', () => {
    const analysis = analyzeCurve([point(20, '0'), point(0, '50')], NOW);
    expect(analysis).toMatchObject({ positiveFortnights: 1, fortnights: 1, return30d: undefined });
  });

  it('measures returns on the larger account value of the start and the end, exactly', () => {
    const points = [point(95, '0', '50000'), point(30, '1000', '40000'), point(0, '5000', '45000')];
    const analysis = analyzeCurve(points, NOW);
    expect(analysis.return30d).toBe('0.088888');
    expect(analysis.return90d).toBe('0.1');
    // $1k grown to $100k by deposits: the PnL is measured on the $100k.
    const deposited = analyzeCurve([point(30, '0', '1000'), point(0, '2000', '100000')], NOW);
    expect(deposited.return30d).toBe('0.02');
  });

  it('measures the largest fall from a peak over the peak account value', () => {
    const points = [point(100, '0'), point(60, '20000', '120000'), point(40, '8000'), point(10, '15000')];
    expect(analyzeCurve(points, NOW).maxDrawdown).toBe('0.1');
  });

  it('has no drawdown or return for an empty curve', () => {
    expect(analyzeCurve([], NOW)).toEqual({
      positiveFortnights: 0,
      fortnights: 0,
      return30d: undefined,
      return90d: undefined,
      maxDrawdown: undefined,
    });
  });
});

function fill(
  hoursAgo: number,
  side: 'buy' | 'sell',
  size: string,
  startPosition: string,
  over: Partial<PerpFill> = {},
): PerpFill {
  return {
    asset: BTC,
    time: new Date(NOW.getTime() - hoursAgo * HOUR),
    side,
    size: decimal(size),
    price: decimal('100'),
    startPosition: decimal(startPosition),
    closedPnl: decimal('0'),
    fee: decimal('0'),
    orderId: String(hoursAgo),
    hash: '0x0',
    taker: true,
    ...over,
  };
}

describe('holdingHours', () => {
  it('measures each position from flat back to flat, through flips, per market', () => {
    const fills = [
      fill(100, 'buy', '1', '0'),
      fill(90, 'buy', '1', '1'),
      fill(80, 'sell', '3', '2'), // flip to short after 20 hours
      fill(70, 'buy', '1', '-1'), // short closed after 10 hours
      fill(60, 'sell', '1', '0', { asset: ETH }),
      fill(58, 'buy', '1', '-1', { asset: ETH }),
    ];
    expect(holdingHours(fills)).toEqual([20, 10, 2]);
  });

  it('ignores positions opened before the window', () => {
    expect(holdingHours([fill(5, 'sell', '1', '1')])).toEqual([]);
  });
});

describe('analyzeStyle', () => {
  const page = (fills: PerpFill[], truncated = false) => ({ fills, truncated });

  it('tells holders, swing and day traders and scalpers apart by the median hold', () => {
    const trip = (hours: number) => [fill(100, 'buy', '1', '0'), fill(100 - hours, 'sell', '1', '1')];
    expect(analyzeStyle(page(trip(48)), 7, 0).style).toBe('swing');
    expect(analyzeStyle(page(trip(5)), 7, 0).style).toBe('day-trader');
    expect(analyzeStyle(page(trip(0.1)), 7, 0).style).toBe('scalper');
    expect(analyzeStyle(page([fill(10, 'buy', '1', '0')]), 7, 1).style).toBe('holder');
    expect(analyzeStyle(page([]), 7, 2).style).toBe('holder');
    expect(analyzeStyle(page([]), 7, 0)).toMatchObject({ style: 'inactive', fillsPerDay: 0, makerShare: undefined });
  });

  it('calls bots and market makers by their fills', () => {
    const many = (count: number, taker: boolean) =>
      Array.from({ length: count }, (_, i) => fill(i / 10, 'buy', '1', '5', { taker, orderId: String(i) }));
    expect(analyzeStyle(page(many(1500, true)), 7, 1)).toMatchObject({ style: 'bot', fillsPerDay: 1500 / 7 });
    expect(analyzeStyle(page(many(400, false)), 7, 1)).toMatchObject({ style: 'market-maker', makerShare: '1' });
    expect(analyzeStyle(page([fill(1, 'buy', '1', '0')], true), 7, 1).style).toBe('bot');
  });
});

function position(side: 'long' | 'short', value: string): PerpPosition {
  return {
    asset: BTC,
    side,
    size: decimal('1'),
    entryPrice: undefined,
    value: decimal(value),
    unrealizedPnl: decimal('0'),
    leverage: undefined,
    liquidationPrice: undefined,
  };
}

describe('analyzeExposure', () => {
  it('reads the direction and the leverage of the open positions', () => {
    const account = (accountValue: string, positions: PerpPosition[]) => ({
      accountValue: decimal(accountValue),
      positions,
    });
    expect(analyzeExposure(account('1000', [position('long', '2500'), position('short', '500')]))).toEqual({
      direction: 'long',
      leverage: '3',
      longValue: '2500',
      shortValue: '500',
    });
    expect(analyzeExposure(account('1000', [position('long', '100'), position('short', '150')])).direction).toBe(
      'neutral',
    );
    expect(analyzeExposure(account('1000', [position('short', '100')])).direction).toBe('short');
    expect(analyzeExposure(account('0', []))).toMatchObject({ direction: 'flat', leverage: undefined });
  });
});

function stats(pnl: string, roi = '0', volume = '1'): WindowStats {
  return { pnl: decimal(pnl), roi: decimal(roi), volume: decimal(volume) };
}

function entry(address: string, allTimePnl: string, monthRoi: string, accountValue = '50000'): LeaderboardEntry {
  return {
    address: traderAddress(address),
    displayName: undefined,
    accountValue: decimal(accountValue),
    windows: {
      day: stats('0'),
      week: stats('0'),
      month: stats('0', monthRoi),
      allTime: stats(allTimePnl),
    },
  };
}

const A = '0x' + 'a'.repeat(40);
const B = '0x' + 'b'.repeat(40);
const C = '0x' + 'c'.repeat(40);
const D = '0x' + 'd'.repeat(40);

describe('candidates', () => {
  it('keeps accounts of at least $25k that traded in the last month', () => {
    expect(isTraderCandidate(entry(A, '1', '0'))).toBe(true);
    expect(isTraderCandidate(entry(A, '1', '0', '24999.99'))).toBe(false);
    const idle = { ...entry(A, '1', '0'), windows: { ...entry(A, '1', '0').windows, month: stats('0', '0', '0') } };
    expect(isTraderCandidate(idle)).toBe(false);
  });

  it('takes the best of the all-time PnL and month return rankings in turn', () => {
    const order = analysisOrder([
      entry(A, '100', '0.01'),
      entry(B, '5000', '0.02'),
      entry(C, '10', '0.9'),
      entry(D, '1000', '0.5'),
    ]);
    expect(order).toEqual([B, C, D, A]);
  });
});

describe('vaults', () => {
  const vault = (address: string, tvl: string): PerpVault => ({
    address: traderAddress(address),
    name: 'Vault',
    leader: traderAddress(D),
    tvl: decimal(tvl),
    apr: decimal('0.2'),
  });

  it('lists vaults from $100k of deposits', () => {
    expect(isListedVault(vault(A, '100000'))).toBe(true);
    expect(isListedVault(vault(A, '99999.99'))).toBe(false);
  });

  it('moves the vaults among the candidates first, largest first, the rest in its order', () => {
    const order = [A, B, C, D].map((x) => traderAddress(x));
    const vaults = [vault(C, '200000'), vault(D, '900000'), vault('0x' + 'e'.repeat(40), '1')];
    expect(vaultsFirst(order, vaults)).toEqual([D, C, A, B]);
  });

  it('moves the given addresses first, in their order, ignoring those not in it', () => {
    const order = [A, B, C, D].map((x) => traderAddress(x));
    expect(
      movedFirst(
        order,
        [D, '0x' + 'e'.repeat(40), B].map((x) => traderAddress(x)),
      ),
    ).toEqual([D, B, A, C]);
  });
});
