import type {
  CrowdView,
  FearGreedView,
  FedView,
  MarketCoinView,
  RegimeView,
  SmartSideView,
  StablecoinsView,
  VolatilityView,
} from '@defigents/api-contract';
import {
  addDecimals,
  compareDecimals,
  decimal,
  divideDecimals,
  HYPERLIQUID,
  multiplyDecimals,
  netExposure,
  perpAssetId,
  WHOLE_MARKET,
  type DecimalString,
} from '@defigents/core';
import type { MetricRow } from './market-repository.ts';
import type { HistoryRow } from './positioning-repository.ts';
import type { AssetMeta } from './positioning-views.ts';

const PLACES = 8;
const MINUS_ONE = decimal('-1');
const HOURS_PER_YEAR = decimal('8760');
const REGIME_COINS = ['BTC', 'ETH'] as const;
const REGIMES: Readonly<Record<string, RegimeView['regime']>> = { '1': 'bull', '0': 'range', '-1': 'bear' };

/** The figures of one moment, by venue, metric and subject. */
export class Snapshot {
  readonly #values = new Map<string, DecimalString>();
  readonly rows: readonly MetricRow[];

  constructor(rows: readonly MetricRow[]) {
    this.rows = rows;
    for (const row of rows) this.#values.set(Snapshot.#key(row.venue, row.metric, row.subject), decimal(row.value));
  }

  static #key(venue: string, metric: string, subject: string): string {
    return `${venue}|${metric}|${subject}`;
  }

  get(venue: string, metric: string, subject: string): DecimalString | null {
    return this.#values.get(Snapshot.#key(venue, metric, subject)) ?? null;
  }
}

/** The moments the market tab compares. */
export interface MarketSnapshots {
  readonly now: Snapshot;
  readonly dayAgo: Snapshot;
  readonly weekAgo: Snapshot;
  readonly monthAgo: Snapshot;
}

/** `now` over `before`, minus one; null without both or from zero. */
export function relativeChange(now: DecimalString | null, before: DecimalString | null): DecimalString | null {
  if (now === null || before === null) return null;
  const ratio = divideDecimals(now, before, PLACES);
  return ratio === undefined ? null : addDecimals(ratio, MINUS_ONE);
}

export function regimesView(now: Snapshot): RegimeView[] {
  return REGIME_COINS.flatMap((coin) => {
    const regime = REGIMES[now.get('binance', 'regime', coin) ?? ''];
    const return30d = now.get('binance', 'return-30d', coin);
    const sma200Distance = now.get('binance', 'sma-200-distance', coin);
    if (regime === undefined || return30d === null || sma200Distance === null) return [];
    return [{ coin, regime, return30d, sma200Distance }];
  });
}

export function fearGreedView(snapshots: MarketSnapshots, history: readonly MetricRow[]): FearGreedView | null {
  const read = (s: Snapshot): DecimalString | null => s.get('alternative.me', 'fear-greed', WHOLE_MARKET);
  const value = read(snapshots.now);
  if (value === null) return null;
  return {
    value,
    weekAgo: read(snapshots.weekAgo),
    monthAgo: read(snapshots.monthAgo),
    history: history.map((r) => ({ at: r.ts.toISOString(), value: decimal(r.value) })),
  };
}

export function stablecoinsView(snapshots: MarketSnapshots): StablecoinsView | null {
  const read = (s: Snapshot): DecimalString | null => s.get('defillama', 'stablecoin-supply', WHOLE_MARKET);
  const valueUsd = read(snapshots.now);
  if (valueUsd === null) return null;
  return {
    valueUsd,
    change7d: relativeChange(valueUsd, read(snapshots.weekAgo)),
    change30d: relativeChange(valueUsd, read(snapshots.monthAgo)),
  };
}

export function volatilityView(snapshots: MarketSnapshots): VolatilityView[] {
  return REGIME_COINS.flatMap((coin) => {
    const value = snapshots.now.get('deribit', 'implied-volatility', coin);
    return value === null ? [] : [{ coin, value, dayAgo: snapshots.dayAgo.get('deribit', 'implied-volatility', coin) }];
  });
}

/** The next meeting with odds (`today` as `YYYY-MM-DD`): the soonest not past, else the last one. */
export function fedView(now: Snapshot, today: string): FedView | null {
  const meetings = new Map<string, FedView['outcomes']>();
  for (const row of now.rows) {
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

function crowdOf(now: Snapshot, coin: string): CrowdView | null {
  const crowd = {
    topTraders: now.get('binance', 'top-trader-long-share', coin),
    binanceAccounts: now.get('binance', 'account-long-share', coin),
    bybitAccounts: now.get('bybit', 'account-long-share', coin),
    takerBuySell: now.get('binance', 'taker-buy-sell-ratio', coin),
  };
  return Object.values(crowd).every((v) => v === null) ? null : crowd;
}

function smartOf(row: HistoryRow | undefined): SmartSideView | null {
  if (row === undefined || row.longs + row.shorts === 0) return null;
  const longShare = divideDecimals(decimal(String(row.longs)), decimal(String(row.longs + row.shorts)), 4);
  return {
    longs: row.longs,
    shorts: row.shorts,
    longShare: longShare ?? decimal('0'),
    netUsd: netExposure({ longUsd: decimal(row.longUsd), shortUsd: decimal(row.shortUsd) }),
  };
}

const yearly = (hourly: DecimalString | null): DecimalString | null =>
  hourly === null ? null : multiplyDecimals(hourly, HOURS_PER_YEAR);

/** The coins described on Hyperliquid, the most traded first, with the crowd and the best traders. */
export function coinsView(
  snapshots: MarketSnapshots,
  positioning: readonly HistoryRow[],
  meta: AssetMeta,
): MarketCoinView[] {
  const { now, dayAgo } = snapshots;
  const smart = new Map(positioning.map((r) => [r.asset, r]));
  const volumes = now.rows.filter((r) => r.venue === 'hyperliquid' && r.metric === 'volume-24h');
  return volumes
    .toSorted((a, b) => compareDecimals(decimal(b.value), decimal(a.value)) || a.subject.localeCompare(b.subject))
    .map(({ subject: coin }) => {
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
        funding: {
          hyperliquid: yearly(now.get('hyperliquid', 'funding', coin)),
          binance: yearly(now.get('binance', 'funding', coin)),
          bybit: yearly(now.get('bybit', 'funding', coin)),
        },
        crowd: crowdOf(now, coin),
        smartMoney: smartOf(smart.get(asset)),
      };
    });
}
