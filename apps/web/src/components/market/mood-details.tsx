'use client';

import type {
  DominanceView,
  FearGreedView,
  LiquidationsView,
  MarketResponse,
  RegimeView,
  StablecoinsView,
} from '@defigents/api-contract';
import type { JSX } from 'react';
import {
  averageText,
  dominanceText,
  fearGreedLabel,
  fearGreedTone,
  pointsText,
  REGIME_WORDS,
  venueName,
} from '@/lib/market.ts';
import { useMoney } from '@/lib/money.tsx';
import { Change, LiquidationSplit } from '../smart-money/figures.tsx';
import { DefiTvlDetail, DexVolumeDetail, HacksDetail, MarketCapDetail } from './mood-defi.tsx';
import { chainRows, Changes, Explain, MoneyRows, MonthLine } from './mood-parts.tsx';

/** A month of Fear & Greed, on its 0 to 100 scale. */
function FearHistory({ history }: Readonly<{ history: FearGreedView['history'] }>): JSX.Element | null {
  if (history.length < 2) return null;
  const points = history
    .map((h, i) => `${String((i / (history.length - 1)) * 100)},${String(40 - (Number(h.value) / 100) * 40)}`)
    .join(' ');
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-14 w-full" role="img" aria-label="Last month">
      <line x1="0" x2="100" y1="20" y2="20" className="stroke-line" strokeWidth="0.5" />
      <polyline
        points={points}
        fill="none"
        className="stroke-accent"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function TrendDetail({ regime }: Readonly<{ regime: RegimeView }>): JSX.Element {
  const words = REGIME_WORDS[regime.regime];
  return (
    <>
      <p className="text-2xl font-semibold">
        <span className={words.tone}>{words.label}</span>
      </p>
      <p className="text-sm text-ink">
        <Change value={regime.return30d} /> in 30 days · {averageText(regime.sma200Distance)}
      </p>
      <Explain>
        Read from the daily closes: the price against its 200-day average and its last 30 days. Traders&apos; results
        depend a lot on it, so a good trader in an uptrend may do poorly in a downtrend.
      </Explain>
    </>
  );
}

function FearDetail({ fear }: Readonly<{ fear: FearGreedView }>): JSX.Element {
  const before = [
    fear.weekAgo === null ? null : `A week ago ${fear.weekAgo}`,
    fear.monthAgo === null ? null : `a month ago ${fear.monthAgo}`,
  ].filter(Boolean);
  return (
    <>
      <p className="text-2xl font-semibold">
        <span className={fearGreedTone(fear.value)}>
          {fear.value} {fearGreedLabel(fear.value)}
        </span>
      </p>
      {before.length > 0 ? <p className="text-sm text-sub">{before.join(' · ')}</p> : null}
      <FearHistory history={fear.history} />
      <Explain>
        The mood of the crypto market from 0 (extreme fear) to 100 (extreme greed), by alternative.me. Extreme fear
        often comes near lows and extreme greed near highs, but it is never a timing tool.
      </Explain>
    </>
  );
}

function DominanceDetail({ dominance }: Readonly<{ dominance: DominanceView }>): JSX.Element {
  const before = [
    dominance.dayAgo === null ? null : `24h ${pointsText(dominance.value, dominance.dayAgo)}`,
    dominance.weekAgo === null ? null : `7d ${pointsText(dominance.value, dominance.weekAgo)}`,
    dominance.monthAgo === null ? null : `30d ${pointsText(dominance.value, dominance.monthAgo)}`,
  ].filter((text) => text !== null);
  return (
    <>
      <p className="text-2xl font-semibold tabular-nums">{dominanceText(dominance.value)}</p>
      {before.length > 0 ? <p className="text-sm text-sub tabular-nums">{before.join(' · ')}</p> : null}
      <MonthLine history={dominance.history} />
      <Explain>
        Bitcoin&apos;s share of the whole crypto market value, from CoinGecko (stablecoins count in the whole, so other
        sites may show a bit more). Rising: money leaves the other coins for bitcoin or for stablecoins, and altcoins
        tend to lag. Falling for weeks: money moving into the other coins. Read here every hour; the changes appear as
        the readings build up.
      </Explain>
    </>
  );
}

function StableDetail({ stable }: Readonly<{ stable: StablecoinsView }>): JSX.Element {
  const money = useMoney();
  return (
    <>
      <p className="text-2xl font-semibold tabular-nums">{money.format(stable.valueUsd, 'compact')}</p>
      <Changes
        places={2}
        changes={[
          { over: '7 days', value: stable.change7d },
          { over: '30 days', value: stable.change30d },
        ]}
      />
      <MoneyRows rows={chainRows(stable.chains)} />
      <Explain>
        Stablecoins in circulation, from DefiLlama: money parked in dollars, ready to buy. A growing supply means money
        coming into crypto; a shrinking one, money leaving. By network: where that money sits and where it moves.
      </Explain>
    </>
  );
}

function LiquidationsDetail({ liquidations }: Readonly<{ liquidations: LiquidationsView }>): JSX.Element {
  const money = useMoney();
  const format = (usd: string): string => money.format(usd, 'compact');
  return (
    <>
      <p className="text-xs text-mute">
        <span className="text-loss">Longs</span> · <span className="text-gain">shorts</span> liquidated
      </p>
      <ul className="space-y-2">
        <LiquidationSplit label="All" longUsd={liquidations.longUsd} shortUsd={liquidations.shortUsd} format={format} />
        {liquidations.venues.map((v) => (
          <LiquidationSplit
            key={v.venue}
            label={venueName(v.venue)}
            longUsd={v.longUsd}
            shortUsd={v.shortUsd}
            format={format}
          />
        ))}
      </ul>
      <p className="text-xs font-medium tracking-wide text-sub uppercase">Most liquidated</p>
      <ul className="space-y-2">
        {liquidations.coins.map((c) => (
          <LiquidationSplit key={c.coin} label={c.coin} longUsd={c.longUsd} shortUsd={c.shortUsd} format={format} />
        ))}
      </ul>
      <Explain>
        Positions closed by force on Binance, Bybit and OKX in the last 24 hours. A wave of long liquidations is forced
        selling, which often ends near a low; a wave of short ones, forced buying. Binance reports at most one a second
        per coin, so in a crash its part is too low.
      </Explain>
    </>
  );
}

/** A figure of the mood: a trend by coin, or one of the others. */
export type Figure =
  | { kind: 'trend'; coin: string }
  | {
      kind: 'dominance' | 'fear' | 'liquidations' | 'cap' | 'stable' | 'defi' | 'dex' | 'hacks';
    };

type Kind = Exclude<Figure['kind'], 'trend'>;

const TITLES: Readonly<Record<Kind, string>> = {
  dominance: 'BTC dominance',
  fear: 'Fear & Greed',
  cap: 'Crypto market',
  stable: 'Stablecoins',
  defi: 'Money in DeFi',
  dex: 'DEX volume in 24h',
  hacks: 'Stolen in hacks',
  liquidations: 'Liquidations in 24h',
};

/** The title of a figure's panel. */
export function figureTitle(figure: Figure): string {
  return figure.kind === 'trend' ? `${figure.coin} trend` : TITLES[figure.kind];
}

/** What each figure opens, null while it has not been read. */
const DETAILS: Readonly<Record<Kind, (data: MarketResponse) => JSX.Element | null>> = {
  dominance: ({ dominance }) => dominance && <DominanceDetail dominance={dominance} />,
  fear: ({ fearGreed }) => fearGreed && <FearDetail fear={fearGreed} />,
  liquidations: ({ liquidations }) => liquidations && <LiquidationsDetail liquidations={liquidations} />,
  cap: ({ marketCap }) => marketCap && <MarketCapDetail cap={marketCap} />,
  stable: ({ stablecoins }) => stablecoins && <StableDetail stable={stablecoins} />,
  defi: ({ defiTvl }) => defiTvl && <DefiTvlDetail tvl={defiTvl} />,
  dex: ({ dexVolume }) => dexVolume && <DexVolumeDetail volume={dexVolume} />,
  hacks: ({ hacks }) => hacks && <HacksDetail hacks={hacks} />,
};

/** The figures behind one of the mood, and what it means. */
export function FigureDetail({ figure, data }: Readonly<{ figure: Figure; data: MarketResponse }>): JSX.Element | null {
  if (figure.kind !== 'trend') return DETAILS[figure.kind](data);
  const regime = data.regimes.find((r) => r.coin === figure.coin);
  return regime ? <TrendDetail regime={regime} /> : null;
}
