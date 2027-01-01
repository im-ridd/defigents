import type {
  ChainPartView,
  CoinLiquidationsView,
  CrowdView,
  DefiTvlView,
  DexVolumeView,
  DominanceView,
  FearGreedView,
  FedView,
  HacksView,
  LiquidationSidesView,
  LiquidationsView,
  MajorGaugeView,
  MarketCapView,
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
  sumDecimals,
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
    history: points(history),
  };
}

/** A series as the web draws it. */
export const points = (rows: readonly MetricRow[]): { at: string; value: DecimalString }[] =>
  rows.map((r) => ({ at: r.ts.toISOString(), value: decimal(r.value) }));

/** The coin whose share of the market is read, and where. */
export const DOMINANCE = { venue: 'coingecko', metric: 'dominance', coin: 'BTC' } as const;
const HISTORY_STEP_MS = 4 * 3_600_000;

/** The last reading of each 4-hour step: a month of hourly readings is too many points to draw. */
export function everyFourHours(rows: readonly MetricRow[]): MetricRow[] {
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
    history: points(everyFourHours(history)),
  };
}

/** The whole market's value; its day comes from the source, the longer changes from the readings kept. */
export function marketCapView(snapshots: MarketSnapshots, history: readonly MetricRow[]): MarketCapView | null {
  const read = (s: FigureIndex): DecimalString | null => s.get('coingecko', 'market-cap', WHOLE_MARKET);
  const valueUsd = read(snapshots.now);
  if (valueUsd === null) return null;
  return {
    valueUsd,
    volume24hUsd: snapshots.now.get('coingecko', 'volume-24h', WHOLE_MARKET),
    change24h: snapshots.now.get('coingecko', 'market-cap-change-24h', WHOLE_MARKET),
    change7d: relativeChange(valueUsd, read(snapshots.weekAgo)),
    change30d: relativeChange(valueUsd, read(snapshots.monthAgo)),
    history: points(everyFourHours(history)),
  };
}

export function defiTvlView(snapshots: MarketSnapshots, history: readonly MetricRow[]): DefiTvlView | null {
  const read = (s: FigureIndex): DecimalString | null => s.get('defillama', 'tvl', WHOLE_MARKET);
  const valueUsd = read(snapshots.now);
  if (valueUsd === null) return null;
  return {
    valueUsd,
    change7d: relativeChange(valueUsd, read(snapshots.weekAgo)),
    change30d: relativeChange(valueUsd, read(snapshots.monthAgo)),
    history: points(history),
    chains: chainParts(snapshots, 'tvl'),
  };
}

/** One job writes every row of a source together, within this. */
const SAME_READING_MS = 10 * 60_000;

/** The rows the last reading wrote: what an earlier one wrote and this did not is no longer listed. */
function ofLastReading(rows: readonly MetricRow[]): MetricRow[] {
  const last = rows.reduce((max, r) => Math.max(max, r.updatedAt.getTime()), 0);
  return rows.filter((r) => r.updatedAt.getTime() >= last - SAME_READING_MS);
}

const largestValueFirst = (a: MetricRow, b: MetricRow): number => compareDecimals(decimal(b.value), decimal(a.value));

/** Trading on DEXs, from the volumes of the last days (every DEX read, and all of them together). */
export function dexVolumeView(now: FigureIndex, volumes: readonly MetricRow[]): DexVolumeView | null {
  const volume24hUsd = now.get('defillama', 'dex-volume-24h', WHOLE_MARKET);
  if (volume24hUsd === null) return null;
  const change = (name: string): DecimalString | null => now.get('defillama', 'dex-volume-change-7d', name);
  return {
    volume24hUsd,
    change7d: change(WHOLE_MARKET),
    dexs: ofLastReading(volumes)
      .filter((r) => r.subject !== WHOLE_MARKET)
      .toSorted(largestValueFirst)
      .map((r) => ({ name: r.subject, volume24hUsd: decimal(r.value), change7d: change(r.subject) })),
  };
}

const DAY_MS = 86_400_000;
const HACK_DAYS = 30;
/** The days a hack counts for. */
export const HACKS_WINDOW_MS = HACK_DAYS * DAY_MS;
const LARGEST_HACKS = 8;

/** What was stolen on each of the last 30 days, oldest first. */
function hackDays(hacks: readonly MetricRow[], now: number): HacksView['days'] {
  const today = Math.floor(now / DAY_MS);
  return Array.from({ length: HACK_DAYS }, (_, i) => {
    const day = today - (HACK_DAYS - 1 - i);
    const lost = hacks.filter((r) => Math.floor(r.ts.getTime() / DAY_MS) === day).map((r) => decimal(r.value));
    return { at: new Date(day * DAY_MS).toISOString(), value: sumDecimals(lost) };
  });
}

/** Crypto stolen in the last 30 days, from the hacks of the last 60; null before any is read. */
export function hacksView(rows: readonly MetricRow[], now: number): HacksView | null {
  if (rows.length === 0) return null;
  const listed = ofLastReading(rows);
  const recent = listed.filter((r) => r.ts.getTime() > now - HACKS_WINDOW_MS);
  const before = listed.filter((r) => r.ts.getTime() <= now - HACKS_WINDOW_MS);
  const lost = (hacks: readonly MetricRow[]): DecimalString => sumDecimals(hacks.map((r) => decimal(r.value)));
  return {
    lostUsd: lost(recent),
    count: recent.length,
    previousUsd: lost(before),
    days: hackDays(recent, now),
    largest: recent
      .filter((r) => Number(r.value) > 0)
      .toSorted(largestValueFirst)
      .slice(0, LARGEST_HACKS)
      .map((r) => ({ name: r.subject, at: r.ts.toISOString(), lostUsd: decimal(r.value) })),
  };
}

export function stablecoinsView(snapshots: MarketSnapshots, history: readonly MetricRow[]): StablecoinsView | null {
  const read = (s: FigureIndex): DecimalString | null => s.get('defillama', 'stablecoin-supply', WHOLE_MARKET);
  const valueUsd = read(snapshots.now);
  if (valueUsd === null) return null;
  return {
    valueUsd,
    change7d: relativeChange(valueUsd, read(snapshots.weekAgo)),
    change30d: relativeChange(valueUsd, read(snapshots.monthAgo)),
    history: points(history),
    chains: chainParts(snapshots, 'stablecoin-supply'),
  };
}

/** What each network read holds of a figure of DefiLlama's, the largest first, with the change in a week. */
function chainParts(snapshots: MarketSnapshots, metric: 'stablecoin-supply' | 'tvl'): ChainPartView[] {
  const ofChain = (f: MetricFigure): boolean =>
    f.venue === 'defillama' && f.metric === metric && f.subject !== WHOLE_MARKET;
  return snapshots.now.figures
    .filter(ofChain)
    .map((f) => {
      const valueUsd = decimal(f.value);
      const weekAgo = snapshots.weekAgo.get('defillama', metric, f.subject);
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
