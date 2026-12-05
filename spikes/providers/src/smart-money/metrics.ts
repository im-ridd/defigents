import type { Fill, PortfolioWindow } from './hl.ts';

/** Spot fills use pair names ("@107", "PURR/USDC"); everything else is a perp, HIP-3 included ("xyz:TSLA"). */
export function isPerp(fill: Fill): boolean {
  return !fill.coin.startsWith('@') && !fill.coin.includes('/');
}

export function signedSize(fill: Fill): number {
  return fill.side === 'B' ? fill.sz : -fill.sz;
}

function isFlat(size: number, scale: number): boolean {
  return Math.abs(size) <= 1e-9 * Math.max(1, Math.abs(scale));
}

export interface Trip {
  coin: string;
  openedAt: number;
  closedAt: number;
  pnl: number;
  long: boolean;
}

/**
 * Round trips per coin: from a flat position back to flat (or through a flip). Positions already open
 * when the window starts are not counted as trips, because their entry is outside the window.
 */
export function roundTrips(fills: readonly Fill[]): Trip[] {
  const open = new Map<string, Omit<Trip, 'closedAt'>>();
  const trips: Trip[] = [];
  for (const fill of fills) {
    if (!isPerp(fill)) continue;
    const before = fill.startPosition;
    const after = before + signedSize(fill);
    if (isFlat(before, fill.sz)) open.set(fill.coin, { coin: fill.coin, openedAt: fill.time, pnl: 0, long: after > 0 });
    const trip = open.get(fill.coin);
    if (trip) trip.pnl += fill.closedPnl - fill.fee;
    const flipped = before * after < 0;
    if (trip && (isFlat(after, fill.sz) || flipped)) {
      trips.push({ ...trip, closedAt: fill.time });
      open.delete(fill.coin);
    }
    if (flipped) open.set(fill.coin, { coin: fill.coin, openedAt: fill.time, pnl: 0, long: after > 0 });
  }
  return trips;
}

function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

export interface TraderMetrics {
  perpFills: number;
  spotFills: number;
  fillsPerDay: number;
  coins: number;
  volumeUsd: number;
  realizedPnl: number;
  trips: number;
  winRate: number | undefined;
  /** Fills that realised PnL (reduce or close a position), and how many of them were in profit. */
  closes: number;
  closeWinRate: number | undefined;
  /** Gross realised profit over gross realised loss, on closing fills. */
  closeProfitFactor: number | undefined;
  profitFactor: number | undefined;
  medianHoldHours: number | undefined;
  /** Share of the winning PnL that comes from the single best trip. */
  topTripShare: number | undefined;
  makerShare: number;
  cloidShare: number;
  twapShare: number;
  longShare: number | undefined;
}

export function traderMetrics(fills: readonly Fill[], windowDays: number): TraderMetrics {
  const perp = fills.filter(isPerp);
  const notional = (f: Fill): number => f.px * f.sz;
  const volumeUsd = perp.reduce((s, f) => s + notional(f), 0);
  const trips = roundTrips(fills);
  const wins = trips.filter((t) => t.pnl > 0);
  const winSum = wins.reduce((s, t) => s + t.pnl, 0);
  const lossSum = trips.filter((t) => t.pnl < 0).reduce((s, t) => s - t.pnl, 0);
  const closes = perp.filter((f) => f.closedPnl !== 0);
  const closeWins = closes.filter((f) => f.closedPnl > 0);
  const closeLoss = closes.filter((f) => f.closedPnl < 0).reduce((s, f) => s - f.closedPnl, 0);
  return {
    perpFills: perp.length,
    spotFills: fills.length - perp.length,
    fillsPerDay: perp.length / windowDays,
    coins: new Set(perp.map((f) => f.coin)).size,
    volumeUsd,
    realizedPnl: perp.reduce((s, f) => s + f.closedPnl - f.fee, 0),
    trips: trips.length,
    winRate: trips.length > 0 ? wins.length / trips.length : undefined,
    closes: closes.length,
    closeWinRate: closes.length > 0 ? closeWins.length / closes.length : undefined,
    closeProfitFactor: closeLoss > 0 ? closeWins.reduce((s, f) => s + f.closedPnl, 0) / closeLoss : undefined,
    profitFactor: lossSum > 0 ? winSum / lossSum : undefined,
    medianHoldHours: median(trips.map((t) => (t.closedAt - t.openedAt) / 3_600_000)),
    topTripShare: winSum > 0 ? Math.max(...wins.map((t) => t.pnl)) / winSum : undefined,
    makerShare: volumeUsd > 0 ? perp.filter((f) => !f.crossed).reduce((s, f) => s + notional(f), 0) / volumeUsd : 0,
    cloidShare: perp.length > 0 ? perp.filter((f) => f.cloid).length / perp.length : 0,
    twapShare: perp.length > 0 ? perp.filter((f) => f.twapId !== null && f.twapId !== undefined).length / perp.length : 0,
    longShare: trips.length > 0 ? trips.filter((t) => t.long).length / trips.length : undefined,
  };
}

export interface CurveMetrics {
  pnl: number;
  /** Largest fall of cumulative PnL from a previous peak, as a share of the peak account value. */
  maxDrawdown: number;
  peakAccountValue: number;
}

/** PnL change since `since` read from the account's own PnL curve (funding included). */
export function pnlSince(window: PortfolioWindow | undefined, since: number): number | undefined {
  const history = window?.pnlHistory ?? [];
  const start = history.find(([t]) => t >= since) ?? history.at(-1);
  const end = history.at(-1);
  return start && end ? end[1] - start[1] : undefined;
}

export function curveMetrics(window: PortfolioWindow | undefined): CurveMetrics | undefined {
  if (!window || window.pnlHistory.length === 0) return undefined;
  let peak = Number.NEGATIVE_INFINITY;
  let worst = 0;
  for (const [, pnl] of window.pnlHistory) {
    peak = Math.max(peak, pnl);
    worst = Math.max(worst, peak - pnl);
  }
  const peakAccountValue = Math.max(...window.accountValueHistory.map(([, v]) => v), 0);
  return {
    pnl: window.pnlHistory.at(-1)?.[1] ?? 0,
    maxDrawdown: peakAccountValue > 0 ? worst / peakAccountValue : 0,
    peakAccountValue,
  };
}

export type Flag = 'truncated' | 'hft' | 'market-maker' | 'scalper' | 'one-hit' | 'few-trades' | 'algo' | 'not-a-user';

export function flagsOf(m: TraderMetrics, truncated: boolean, role: string): Flag[] {
  const flags: Flag[] = [];
  if (truncated) flags.push('truncated');
  if (m.fillsPerDay > 200) flags.push('hft');
  if (m.makerShare > 0.7 && m.fillsPerDay > 50) flags.push('market-maker');
  if (m.medianHoldHours !== undefined && m.medianHoldHours < 1 / 6) flags.push('scalper');
  if (m.topTripShare !== undefined && m.topTripShare > 0.6) flags.push('one-hit');
  if (m.closes < 5) flags.push('few-trades');
  if (m.cloidShare > 0.9) flags.push('algo');
  if (role !== 'user') flags.push('not-a-user');
  return flags;
}

/** Flags that make copying impractical for a follower that reacts in minutes. */
export const NOT_COPIABLE: readonly Flag[] = ['truncated', 'hft', 'market-maker', 'scalper', 'not-a-user'];
