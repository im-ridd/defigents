import type {
  CoinLiquidationsView,
  CrowdView,
  DominanceView,
  FearGreedView,
  FedView,
  LiquidationSidesView,
  LiquidationsView,
  MajorGaugeView,
  MarketCoinView,
  MarketSignalView,
  OpenInterestTotalView,
  OptionsView,
  RegimeView,
  SignalRecordView,
  SmartSideView,
  StablecoinsView,
  VenueFundingView,
} from '@defigents/api-contract';
import {
  addDecimals,
  compareDecimals,
  decimal,
  describedCoins,
  divideDecimals,
  HYPERLIQUID,
  netExposure,
  perpAssetId,
  regimeOf,
  relativeChange,
  SIGNAL_KINDS,
  signalTrackRecord,
  WHOLE_MARKET,
  yearlyFunding,
  type DecimalString,
  type FigureIndex,
  type MetricFigure,
  type MarketSignal,
  type SignalKind,
  type SignalObservation,
} from '@defigents/core';
import type { MetricRow } from './market-repository.ts';
import type { AssetMeta } from './positioning-views.ts';

const REGIME_COINS = ['BTC', 'ETH'] as const;
/** The venues whose funding is read (SM-2h), per hour in the figures. */
const FUNDING_VENUES = [
  'hyperliquid',
  'binance',
  'bybit',
  'okx',
  'bitget',
  'gate',
  'aster',
  'dydx',
  'lighter',
  'pacifica',
  'extended',
];
/** The venues whose open interest is read, in USD. */
const OPEN_INTEREST_VENUES = ['binance', 'bybit', 'okx', 'hyperliquid', 'bitget', 'gate', 'dydx'];
const SHARE_PLACES = 4;

/** The moments the market tab compares. */
export interface MarketSnapshots {
  readonly now: FigureIndex;
  readonly dayAgo: FigureIndex;
  readonly weekAgo: FigureIndex;
  readonly monthAgo: FigureIndex;
  /** The liquidations of the last 24 hours, added up per venue and coin (SM-2h). */
  readonly liquidations: FigureIndex;
}

/** The best traders on a coin at the last positioning reading. */
export interface SmartRow {
  readonly asset: string;
  readonly longs: number;
  readonly shorts: number;
  readonly longUsd: string;
  readonly shortUsd: string;
}

export function regimesView(now: FigureIndex): RegimeView[] {
  return REGIME_COINS.flatMap((coin) => {
    const regime = regimeOf(now, coin);
    const return30d = now.get('binance', 'return-30d', coin);
    const sma200Distance = now.get('binance', 'sma-200-distance', coin);
    if (regime === undefined || return30d === null || sma200Distance === null) return [];
    return [{ coin, regime, return30d, sma200Distance }];
  });
}

export function fearGreedView(snapshots: MarketSnapshots, history: readonly MetricRow[]): FearGreedView | null {
  const read = (s: FigureIndex): DecimalString | null => s.get('alternative.me', 'fear-greed', WHOLE_MARKET);
  const value = read(snapshots.now);
  if (value === null) return null;
  return {
    value,
    weekAgo: read(snapshots.weekAgo),
    monthAgo: read(snapshots.monthAgo),
    history: history.map((r) => ({ at: r.ts.toISOString(), value: decimal(r.value) })),
  };
}

/** The coin whose share of the market is read, and where. */
export const DOMINANCE = { venue: 'coingecko', metric: 'dominance', coin: 'BTC' } as const;
const HISTORY_STEP_MS = 4 * 3_600_000;

/** The last reading of each 4-hour step: a month of hourly readings is too many points to draw. */
function everyFourHours(rows: readonly MetricRow[]): MetricRow[] {
  const last = new Map<number, MetricRow>();
  for (const row of rows) last.set(Math.floor(row.ts.getTime() / HISTORY_STEP_MS), row);
  return [...last.values()];
}

export function dominanceView(snapshots: MarketSnapshots, history: readonly MetricRow[]): DominanceView | null {
  const read = (s: FigureIndex): DecimalString | null => s.get(DOMINANCE.venue, DOMINANCE.metric, DOMINANCE.coin);
  const value = read(snapshots.now);
  if (value === null) return null;
  return {
    coin: DOMINANCE.coin,
    value,
    dayAgo: read(snapshots.dayAgo),
    weekAgo: read(snapshots.weekAgo),
    monthAgo: read(snapshots.monthAgo),
    history: everyFourHours(history).map((r) => ({ at: r.ts.toISOString(), value: decimal(r.value) })),
  };
}

export function stablecoinsView(snapshots: MarketSnapshots): StablecoinsView | null {
  const read = (s: FigureIndex): DecimalString | null => s.get('defillama', 'stablecoin-supply', WHOLE_MARKET);
  const valueUsd = read(snapshots.now);
  if (valueUsd === null) return null;
  return {
    valueUsd,
    change7d: relativeChange(valueUsd, read(snapshots.weekAgo)),
    change30d: relativeChange(valueUsd, read(snapshots.monthAgo)),
    chains: stablecoinChains(snapshots),
  };
}

/** Stablecoins on each network read, the largest first, with their change in a week. */
function stablecoinChains(snapshots: MarketSnapshots): StablecoinsView['chains'] {
  const supply = (f: MetricFigure): boolean =>
    f.venue === 'defillama' && f.metric === 'stablecoin-supply' && f.subject !== WHOLE_MARKET;
  return snapshots.now.figures
    .filter(supply)
    .map((f) => {
      const valueUsd = decimal(f.value);
      const weekAgo = snapshots.weekAgo.get('defillama', 'stablecoin-supply', f.subject);
      return { chain: f.subject, valueUsd, change7d: relativeChange(valueUsd, weekAgo) };
    })
    .toSorted((a, b) => compareDecimals(b.valueUsd, a.valueUsd));
}

/** A figure of each major now and a day before, for the majors that have it. */
function majorGauges(snapshots: MarketSnapshots, venue: string, metric: string): MajorGaugeView[] {
  return REGIME_COINS.flatMap((coin) => {
    const value = snapshots.now.get(venue, metric, coin);
    return value === null ? [] : [{ coin, value, dayAgo: snapshots.dayAgo.get(venue, metric, coin) }];
  });
}

export function volatilityView(snapshots: MarketSnapshots): MajorGaugeView[] {
  return majorGauges(snapshots, 'deribit', 'implied-volatility');
}

export function coinbasePremiumView(snapshots: MarketSnapshots): MajorGaugeView[] {
  return majorGauges(snapshots, 'coinbase', 'coinbase-premium');
}

export function optionsView(snapshots: MarketSnapshots): OptionsView[] {
  return REGIME_COINS.flatMap((coin) => {
    const putCallRatio = snapshots.now.get('deribit', 'put-call-ratio', coin);
    const skew25d = snapshots.now.get('deribit', 'skew-25d', coin);
    if (putCallRatio === null && skew25d === null) return [];
    return [{ coin, putCallRatio, skew25d, skew25dDayAgo: snapshots.dayAgo.get('deribit', 'skew-25d', coin) }];
  });
}

/** The next meeting with odds (`today` as `YYYY-MM-DD`): the soonest not past, else the last one. */
export function fedView(now: FigureIndex, today: string): FedView | null {
  const meetings = new Map<string, FedView['outcomes']>();
  for (const row of now.figures) {
    if (row.metric !== 'fed-decision' || row.venue !== 'polymarket') continue;
    const [meeting = '', outcome = ''] = row.subject.split('|');
    meetings.set(meeting, [...(meetings.get(meeting) ?? []), { outcome, probability: decimal(row.value) }]);
  }
  const dates = [...meetings.keys()].toSorted((a, b) => a.localeCompare(b));
  const meeting = dates.find((d) => d >= today) ?? dates.at(-1);
  if (meeting === undefined) return null;
  const outcomes = (meetings.get(meeting) ?? []).toSorted((a, b) =>
    compareDecimals(decimal(b.probability), decimal(a.probability)),
  );
  return { meeting, outcomes };
}

function crowdOf(now: FigureIndex, coin: string): CrowdView | null {
  const crowd = {
    topTraders: now.get('binance', 'top-trader-long-share', coin),
    binanceAccounts: now.get('binance', 'account-long-share', coin),
    bybitAccounts: now.get('bybit', 'account-long-share', coin),
    okxAccounts: now.get('okx', 'account-long-share', coin),
    takerBuySell: now.get('binance', 'taker-buy-sell-ratio', coin),
  };
  return Object.values(crowd).every((v) => v === null) ? null : crowd;
}

function smartOf(row: SmartRow | undefined): SmartSideView | null {
  if (row === undefined || row.longs + row.shorts === 0) return null;
  const longShare = divideDecimals(decimal(String(row.longs)), decimal(String(row.longs + row.shorts)), SHARE_PLACES);
  return {
    longs: row.longs,
    shorts: row.shorts,
    longShare: longShare ?? decimal('0'),
    netUsd: netExposure({ longUsd: decimal(row.longUsd), shortUsd: decimal(row.shortUsd) }),
  };
}

/** Yearly funding on each venue that lists the coin, the highest first. */
export function fundingsOf(now: FigureIndex, coin: string): VenueFundingView[] {
  return FUNDING_VENUES.flatMap((venue) => {
    const yearly = yearlyFunding(now.get(venue, 'funding', coin));
    return yearly === null ? [] : [{ venue, yearly }];
  }).toSorted((a, b) => compareDecimals(decimal(b.yearly), decimal(a.yearly)));
}

/** Open interest over the venues read, null when none is. */
export function openInterestTotalOf(now: FigureIndex, coin: string): OpenInterestTotalView | null {
  const venues = OPEN_INTEREST_VENUES.flatMap((venue) => {
    const usd = now.get(venue, 'open-interest', coin);
    return usd === null ? [] : [{ venue, usd }];
  }).toSorted((a, b) => compareDecimals(decimal(b.usd), decimal(a.usd)));
  if (venues.length === 0) return null;
  return { usd: venues.reduce((sum, v) => addDecimals(sum, v.usd), decimal('0')), venues };
}

/** The coins described on Hyperliquid, the most traded first, with the crowd and the best traders. */
export function coinsView(
  snapshots: MarketSnapshots,
  positioning: readonly SmartRow[],
  meta: AssetMeta,
): MarketCoinView[] {
  const { now, dayAgo } = snapshots;
  const smart = new Map(positioning.map((r) => [r.asset, r]));
  return describedCoins(now).map((coin) => {
    const asset = perpAssetId(HYPERLIQUID, coin);
    const openInterest = now.get('hyperliquid', 'open-interest', coin);
    return {
      asset,
      symbol: coin,
      logoUrl: meta.get(asset)?.logoUrl ?? null,
      coin,
      price: now.get('hyperliquid', 'price', coin),
      change24h: now.get('hyperliquid', 'price-change-24h', coin),
      volume24hUsd: now.get('hyperliquid', 'volume-24h', coin),
      openInterestUsd: openInterest,
      openInterestChange24h: relativeChange(openInterest, dayAgo.get('hyperliquid', 'open-interest', coin)),
      funding: fundingsOf(now, coin),
      openInterestTotal: openInterestTotalOf(now, coin),
      liquidations24h: coinLiquidationsOf(snapshots.liquidations, coin),
      crowd: crowdOf(now, coin),
      smartMoney: smartOf(smart.get(asset)),
    };
  });
}

const ZERO = decimal('0');
const SIDES: Readonly<Record<string, keyof Sides>> = { 'liquidations-long': 'long', 'liquidations-short': 'short' };

interface Sides {
  long: DecimalString;
  short: DecimalString;
}

const sidesView = (s: Sides): LiquidationSidesView => ({ longUsd: s.long, shortUsd: s.short });
const sidesTotal = (s: LiquidationSidesView): DecimalString => addDecimals(decimal(s.longUsd), decimal(s.shortUsd));
const largestFirst = <T extends LiquidationSidesView>(rows: T[]): T[] =>
  rows.toSorted((a, b) => compareDecimals(sidesTotal(b), sidesTotal(a)));

/** Liquidations added up by a key of each figure (its venue, its coin). */
function liquidationsBy(
  figures: readonly MetricFigure[],
  key: (f: { venue: string; subject: string }) => string,
): Map<string, Sides> {
  const out = new Map<string, Sides>();
  for (const f of figures) {
    const side = SIDES[f.metric];
    if (side === undefined) continue;
    const k = key(f);
    const s = out.get(k) ?? { long: ZERO, short: ZERO };
    s[side] = addDecimals(s[side], decimal(f.value));
    out.set(k, s);
  }
  return out;
}

/** A coin's liquidations of the last 24 hours, each venue's apart; null before any is read. */
export function coinLiquidationsOf(sums: FigureIndex, coin: string): CoinLiquidationsView | null {
  const mine = sums.figures.filter((f) => f.subject === coin);
  const venues = liquidationsBy(mine, (f) => f.venue);
  if (venues.size === 0) return null;
  const total = liquidationsBy(mine, () => coin).get(coin) ?? { long: ZERO, short: ZERO };
  return {
    ...sidesView(total),
    venues: largestFirst([...venues].map(([venue, s]) => ({ venue, ...sidesView(s) }))),
  };
}

/** The most liquidated coins listed with the whole market's liquidations. */
const LIQUIDATED_COINS = 5;

/** The whole market's liquidations of the last 24 hours; null before any is read. */
export function liquidationsView(sums: FigureIndex): LiquidationsView | null {
  const venues = liquidationsBy(sums.figures, (f) => f.venue);
  if (venues.size === 0) return null;
  const total = liquidationsBy(sums.figures, () => WHOLE_MARKET).get(WHOLE_MARKET) ?? { long: ZERO, short: ZERO };
  const coins = [...liquidationsBy(sums.figures, (f) => f.subject)].map(([coin, s]) => ({ coin, ...sidesView(s) }));
  return {
    ...sidesView(total),
    venues: largestFirst([...venues].map(([venue, s]) => ({ venue, ...sidesView(s) }))),
    coins: largestFirst(coins).slice(0, LIQUIDATED_COINS),
  };
}

export function signalsView(signals: readonly MarketSignal[]): MarketSignalView[] {
  return signals.map((s) => ({ kind: s.kind, coin: s.subject, direction: s.direction, facts: { ...s.facts } }));
}

/** A recorded signal as the track record reads it; rows of an unknown rule or side are left out. */
export interface ObservationRow {
  readonly kind: string;
  readonly direction: string;
  readonly price: string;
  readonly after1d: string | null;
  readonly after3d: string | null;
  readonly after7d: string | null;
}

const KNOWN: ReadonlySet<string> = new Set(SIGNAL_KINDS);
const isKind = (kind: string): kind is SignalKind => KNOWN.has(kind);

const orNull = (value: string | null): DecimalString | null => (value === null ? null : decimal(value));

export function trackRecordView(rows: readonly ObservationRow[]): SignalRecordView[] {
  const observations = rows.flatMap((r): SignalObservation[] => {
    if (!isKind(r.kind) || (r.direction !== 'up' && r.direction !== 'down')) return [];
    return [
      {
        kind: r.kind,
        direction: r.direction,
        price: decimal(r.price),
        after: { '1d': orNull(r.after1d), '3d': orNull(r.after3d), '7d': orNull(r.after7d) },
      },
    ];
  });
  return signalTrackRecord(observations).map((r) => ({
    kind: r.kind,
    observations: r.observations,
    after1d: r.horizons['1d'],
    after3d: r.horizons['3d'],
    after7d: r.horizons['7d'],
  }));
}
