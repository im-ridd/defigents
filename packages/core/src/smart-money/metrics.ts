import { addDecimals, compareDecimals, divideDecimals, multiplyDecimals, sumDecimals } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type {
  CurvePoint,
  LeaderboardEntry,
  PerpAccount,
  PerpFill,
  PerpFillPage,
  PerpVault,
  TraderAddress,
} from './model.ts';

/**
 * Trader analysis for Discover (ADR 0032): pure functions over what the venue serves,
 * the same formulas as the SM-0 spike. Money stays exact; counts and durations are plain numbers.
 */

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const FORTNIGHT_MS = 14 * DAY_MS;
/** Decimals of the ratios (returns, drawdown, leverage, shares). */
const RATIO_PLACES = 6;
const ZERO = decimal('0');

/** Fortnights looked at for the "steady" ranking. */
export const ANALYSIS_FORTNIGHTS = 6;
/** Days of fills read to tell the trading style. */
export const STYLE_WINDOW_DAYS = 7;

export interface CurveAnalysis {
  /** Fortnights in profit among the last six the curve covers. */
  readonly positiveFortnights: number;
  /** Fortnights the curve covers, at most six. */
  readonly fortnights: number;
  /**
   * PnL over the period divided by the larger account value of its start and end; undefined when
   * the curve is shorter.
   */
  readonly return30d: DecimalString | undefined;
  readonly return90d: DecimalString | undefined;
  /** Largest fall of the PnL from a previous peak in the last 90 days, over the peak account value. */
  readonly maxDrawdown: DecimalString | undefined;
}

/** Last point at or before `time` (points in time order); undefined before the curve starts. */
function pointAt(points: readonly CurvePoint[], time: number): CurvePoint | undefined {
  let found: CurvePoint | undefined;
  for (const point of points) {
    if (point.time.getTime() > time) break;
    found = point;
  }
  return found;
}

function returnSince(points: readonly CurvePoint[], start: number): DecimalString | undefined {
  const from = pointAt(points, start);
  const to = points.at(-1);
  if (!from || !to) return undefined;
  // The larger of the two: deposits into a small account would make a modest PnL look huge.
  const base = maxOf(from.accountValue, to.accountValue);
  if (compareDecimals(base, ZERO) <= 0) return undefined;
  return divideDecimals(subtract(to.pnl, from.pnl), base, RATIO_PLACES);
}

function subtract(a: DecimalString, b: DecimalString): DecimalString {
  return addDecimals(a, multiplyDecimals(b, decimal('-1')));
}

function maxOf(a: DecimalString, b: DecimalString): DecimalString {
  return compareDecimals(a, b) >= 0 ? a : b;
}

function drawdownSince(points: readonly CurvePoint[], start: number): DecimalString | undefined {
  const first = pointAt(points, start);
  const window = [...(first ? [first] : []), ...points.filter((p) => p.time.getTime() > start)];
  if (window.length < 2) return undefined;
  let peak: DecimalString | undefined;
  let worst = ZERO;
  let peakAccount = ZERO;
  for (const point of window) {
    peak = peak === undefined ? point.pnl : maxOf(peak, point.pnl);
    worst = maxOf(worst, subtract(peak, point.pnl));
    peakAccount = maxOf(peakAccount, point.accountValue);
  }
  return compareDecimals(peakAccount, ZERO) > 0 ? divideDecimals(worst, peakAccount, RATIO_PLACES) : undefined;
}

/** Steadiness, returns and drawdown from the account's all-time curve. */
export function analyzeCurve(points: readonly CurvePoint[], now: Date): CurveAnalysis {
  const end = now.getTime();
  let fortnights = 0;
  let positiveFortnights = 0;
  for (let k = 0; k < ANALYSIS_FORTNIGHTS; k++) {
    const from = pointAt(points, end - (k + 1) * FORTNIGHT_MS);
    const to = pointAt(points, end - k * FORTNIGHT_MS);
    if (!from || !to) break;
    fortnights++;
    if (compareDecimals(to.pnl, from.pnl) > 0) positiveFortnights++;
  }
  return {
    positiveFortnights,
    fortnights,
    return30d: returnSince(points, end - 30 * DAY_MS),
    return90d: returnSince(points, end - 90 * DAY_MS),
    maxDrawdown: drawdownSince(points, end - 90 * DAY_MS),
  };
}

/**
 * How a trader trades, from a week of fills:
 * - `holder`: keeps positions longer than the week (no round trip closed in it);
 * - `swing`, `day-trader`, `scalper`: by the median time a position stays open;
 * - `market-maker`: mostly resting orders, many fills a day;
 * - `bot`: more fills than a person makes, or more than the venue serves for a week;
 * - `inactive`: no fills and no positions.
 */
export type TraderStyle = 'holder' | 'swing' | 'day-trader' | 'scalper' | 'market-maker' | 'bot' | 'inactive';

/** Styles too fast to follow minutes later: hidden by default in the discovery. */
export const UNFOLLOWABLE_STYLES: readonly TraderStyle[] = ['scalper', 'market-maker', 'bot'];

export interface StyleAnalysis {
  readonly style: TraderStyle;
  readonly fillsPerDay: number;
  /** Median hours from opening a position to closing it, over the round trips of the window. */
  readonly medianHoldHours: number | undefined;
  /** Share of the traded value made with resting (maker) orders. */
  readonly makerShare: DecimalString | undefined;
}

const BOT_FILLS_PER_DAY = 200;
const MARKET_MAKER_FILLS_PER_DAY = 50;
const MARKET_MAKER_SHARE = decimal('0.7');
const SCALPER_HOURS = 1 / 6;
const DAY_TRADER_HOURS = 24;

function signedSize(fill: PerpFill): DecimalString {
  return fill.side === 'buy' ? fill.size : multiplyDecimals(fill.size, decimal('-1'));
}

function signOf(value: DecimalString): number {
  return compareDecimals(value, ZERO);
}

/** Hours each position stayed open, from flat back to flat (or through a flip), per market. */
export function holdingHours(fills: readonly PerpFill[]): number[] {
  const openedAt = new Map<string, number>();
  const hours: number[] = [];
  for (const fill of [...fills].sort((a, b) => a.time.getTime() - b.time.getTime())) {
    const before = signOf(fill.startPosition);
    const after = signOf(addDecimals(fill.startPosition, signedSize(fill)));
    const time = fill.time.getTime();
    if (before === 0) openedAt.set(fill.asset, time);
    const opened = openedAt.get(fill.asset);
    const closed = after === 0 || before * after < 0;
    if (opened !== undefined && closed && before !== 0) {
      hours.push((time - opened) / HOUR_MS);
      openedAt.delete(fill.asset);
    }
    if (before * after < 0) openedAt.set(fill.asset, time);
  }
  return hours;
}

function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function makerShareOf(fills: readonly PerpFill[]): DecimalString | undefined {
  const notional = (list: readonly PerpFill[]): DecimalString =>
    sumDecimals(list.map((f) => multiplyDecimals(f.size, f.price)));
  const total = notional(fills);
  return compareDecimals(total, ZERO) > 0
    ? divideDecimals(notional(fills.filter((f) => !f.taker)), total, RATIO_PLACES)
    : undefined;
}

function styleOf(analysis: Omit<StyleAnalysis, 'style'>, truncated: boolean, openPositions: number): TraderStyle {
  const { fillsPerDay, medianHoldHours, makerShare } = analysis;
  const mostlyMaker = makerShare !== undefined && compareDecimals(makerShare, MARKET_MAKER_SHARE) > 0;
  if (mostlyMaker && fillsPerDay > MARKET_MAKER_FILLS_PER_DAY) return 'market-maker';
  if (truncated || fillsPerDay > BOT_FILLS_PER_DAY) return 'bot';
  if (medianHoldHours === undefined) return fillsPerDay > 0 || openPositions > 0 ? 'holder' : 'inactive';
  if (medianHoldHours < SCALPER_HOURS) return 'scalper';
  if (medianHoldHours < DAY_TRADER_HOURS) return 'day-trader';
  return 'swing';
}

/** Trading style from the fills of the last `windowDays` days and the positions open now. */
export function analyzeStyle(page: PerpFillPage, windowDays: number, openPositions: number): StyleAnalysis {
  const measures = {
    fillsPerDay: windowDays > 0 ? page.fills.length / windowDays : 0,
    medianHoldHours: median(holdingHours(page.fills)),
    makerShare: makerShareOf(page.fills),
  };
  return { ...measures, style: styleOf(measures, page.truncated, openPositions) };
}

/** `flat`: no open position. */
export type TraderDirection = 'long' | 'short' | 'neutral' | 'flat';

export interface ExposureAnalysis {
  readonly direction: TraderDirection;
  /** Value of the open positions over the account value; undefined without an account value. */
  readonly leverage: DecimalString | undefined;
  readonly longValue: DecimalString;
  readonly shortValue: DecimalString;
}

/** Direction (one side worth more than twice the other) and leverage of the open positions. */
export function analyzeExposure(account: Pick<PerpAccount, 'accountValue' | 'positions'>): ExposureAnalysis {
  const valueOn = (side: 'long' | 'short'): DecimalString =>
    sumDecimals(account.positions.filter((p) => p.side === side).map((p) => p.value));
  const longValue = valueOn('long');
  const shortValue = valueOn('short');
  const gross = addDecimals(longValue, shortValue);
  const twice = (v: DecimalString): DecimalString => multiplyDecimals(v, decimal('2'));
  let direction: TraderDirection = 'neutral';
  if (signOf(gross) === 0) direction = 'flat';
  else if (compareDecimals(longValue, twice(shortValue)) > 0) direction = 'long';
  else if (compareDecimals(shortValue, twice(longValue)) > 0) direction = 'short';
  const leverage =
    signOf(account.accountValue) > 0 ? divideDecimals(gross, account.accountValue, RATIO_PLACES) : undefined;
  return { direction, leverage, longValue, shortValue };
}

/** Accounts smaller than this are left out of the discovery: too small to tell skill from luck. */
export const CANDIDATE_MIN_ACCOUNT_USD = decimal('25000');

/** A ranked trader worth keeping as a candidate: a big enough account, active in the last month. */
export function isTraderCandidate(entry: LeaderboardEntry): boolean {
  return (
    compareDecimals(entry.accountValue, CANDIDATE_MIN_ACCOUNT_USD) >= 0 &&
    compareDecimals(entry.windows.month.volume, ZERO) > 0
  );
}

/**
 * Order in which candidates deserve the full analysis: the best of two rankings taken in turn,
 * all-time PnL (a long record) and month return (who is doing well now). No filter on recent PnL:
 * the rankings decide, not this order.
 */
export function analysisOrder(entries: readonly LeaderboardEntry[]): TraderAddress[] {
  const rankBy = (key: (e: LeaderboardEntry) => DecimalString): Map<TraderAddress, number> =>
    new Map([...entries].sort((a, b) => compareDecimals(key(b), key(a))).map((e, i) => [e.address, i] as const));
  const byAllTime = rankBy((e) => e.windows.allTime.pnl);
  const byMonth = rankBy((e) => e.windows.month.roi);
  const best = (e: LeaderboardEntry): number =>
    Math.min(byAllTime.get(e.address) ?? Infinity, byMonth.get(e.address) ?? Infinity);
  return [...entries].sort((a, b) => best(a) - best(b)).map((e) => e.address);
}

/** Vaults smaller than this are left out of the discovery (a few dozen on Hyperliquid pass). */
export const VAULT_MIN_TVL_USD = decimal('100000');

export function isListedVault(vault: PerpVault): boolean {
  return compareDecimals(vault.tvl, VAULT_MIN_TVL_USD) >= 0;
}

/** The order with the given addresses that are in it moved first, in the given order. */
export function movedFirst(order: readonly TraderAddress[], first: readonly TraderAddress[]): TraderAddress[] {
  const ordered = new Set(order);
  const moved = new Set(first.filter((address) => ordered.has(address)));
  return [...moved, ...order.filter((address) => !moved.has(address))];
}

/**
 * The analysis order with the vaults in it moved first, largest first: there are few, and every
 * vault gets its curve and style read, so the Discover list can rank it.
 */
export function vaultsFirst(order: readonly TraderAddress[], vaults: readonly PerpVault[]): TraderAddress[] {
  const largest = [...vaults].sort((a, b) => compareDecimals(b.tvl, a.tvl)).map((v) => v.address);
  return movedFirst(order, largest);
}
