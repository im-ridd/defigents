'use client';

import type {
  DominanceView,
  FearGreedView,
  FedView,
  LiquidationsView,
  MarketResponse,
  RegimeView,
  StablecoinsView,
} from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import {
  averageText,
  dominanceText,
  fearGreedLabel,
  fearGreedTone,
  meetingDay,
  pointsText,
  premiumText,
  premiumWord,
  REGIME_WORDS,
  sharePercent,
  skewText,
  skewWord,
  venueName,
} from '@/lib/market.ts';
import { useMoney } from '@/lib/money.tsx';
import { plainPercent } from '@/lib/smart-money.ts';
import { Change, LiquidationSplit } from '../smart-money/figures.tsx';

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const ratio = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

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

function Explain({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return <p className="text-sm text-sub">{children}</p>;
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

/** A month of bitcoin's share, scaled to its own low and high so the moves show. */
function DominanceHistory({ history }: Readonly<{ history: DominanceView['history'] }>): JSX.Element | null {
  if (history.length < 2) return null;
  const values = history.map((h) => Number(h.value));
  const low = Math.min(...values);
  const span = Math.max(...values) - low || 1;
  const points = values
    .map((v, i) => `${String((i / (values.length - 1)) * 100)},${String(38 - ((v - low) / span) * 36)}`)
    .join(' ');
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-14 w-full" role="img" aria-label="Last month">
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
      <DominanceHistory history={dominance.history} />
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
      <p className="text-sm text-sub">
        {stable.change7d === null ? null : (
          <>
            <Change value={stable.change7d} places={2} /> in 7 days
          </>
        )}
        {stable.change7d !== null && stable.change30d !== null ? ' · ' : null}
        {stable.change30d === null ? null : (
          <>
            <Change value={stable.change30d} places={2} /> in 30 days
          </>
        )}
      </p>
      {stable.chains.length > 0 ? (
        <ul className="space-y-1.5">
          {stable.chains.map((c) => (
            <li key={c.chain} className="flex items-baseline justify-between gap-3 text-sm tabular-nums">
              <span className="truncate text-sub">{c.chain}</span>
              <span className="shrink-0">
                {money.format(c.valueUsd, 'compact')}{' '}
                <span className="text-xs">
                  {c.change7d === null ? null : (
                    <>
                      <Change value={c.change7d} places={1} /> <span className="text-mute">7d</span>
                    </>
                  )}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <Explain>
        Stablecoins in circulation, from DefiLlama: money parked in dollars, ready to buy. A growing supply means money
        coming into crypto; a shrinking one, money leaving. By network: where that money sits and where it moves.
      </Explain>
    </>
  );
}

function VolatilityDetail({ volatility }: Readonly<{ volatility: MarketResponse['volatility'] }>): JSX.Element {
  return (
    <>
      <ul className="space-y-1.5">
        {volatility.map((v) => (
          <li key={v.coin} className="flex items-baseline justify-between text-sm tabular-nums">
            <span className="text-sub">{v.coin}</span>
            <span>
              <span className="text-lg font-semibold">{whole.format(Number(v.value))}%</span>{' '}
              <span className="text-xs text-mute">
                {v.dayAgo === null ? '' : `${whole.format(Number(v.dayAgo))}% a day ago`}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <Explain>
        How big the moves the options market expects on Deribit (DVOL), over a year: 60% or more means big swings ahead,
        in either direction.
      </Explain>
    </>
  );
}

/** A figure of each major with the day before, as the details list them. */
function MajorRows({
  rows,
}: Readonly<{
  rows: readonly { coin: string; value: string; before: string | null; word?: ReactNode }[];
}>): JSX.Element {
  return (
    <ul className="space-y-1.5">
      {rows.map((r) => (
        <li key={r.coin} className="flex items-baseline justify-between gap-3 text-sm tabular-nums">
          <span className="text-sub">
            {r.coin} {r.word}
          </span>
          <span>
            <span className="text-lg font-semibold">{r.value}</span>{' '}
            <span className="text-xs text-mute">{r.before === null ? '' : `${r.before} a day ago`}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function PremiumDetail({ premium }: Readonly<{ premium: MarketResponse['coinbasePremium'] }>): JSX.Element {
  const rows = premium.map((p) => {
    const word = premiumWord(p.value);
    return {
      coin: p.coin,
      value: premiumText(p.value),
      before: p.dayAgo === null ? null : premiumText(p.dayAgo),
      word: <span className={`text-xs ${word.tone}`}>{word.label}</span>,
    };
  });
  return (
    <>
      <MajorRows rows={rows} />
      <Explain>
        The price on Coinbase, where US buyers and funds trade, against Binance&apos;s. Above +0.1% the US is buying
        harder than the rest of the world, which has often carried rallies; below −0.1% it is stepping back.
      </Explain>
    </>
  );
}

function OptionsDetail({ options }: Readonly<{ options: MarketResponse['options'] }>): JSX.Element {
  return (
    <>
      <ul className="space-y-3">
        {options.map((o) => {
          const word = o.skew25d === null ? null : skewWord(o.skew25d);
          return (
            <li key={o.coin} className="space-y-0.5 text-sm tabular-nums">
              <p className="flex items-baseline justify-between gap-3">
                <span className="text-sub">
                  {o.coin} {word ? <span className={`text-xs ${word.tone}`}>{word.label}</span> : null}
                </span>
                <span className="text-lg font-semibold">{o.skew25d === null ? '—' : skewText(o.skew25d)}</span>
              </p>
              <p className="flex justify-between gap-3 text-xs text-mute">
                <span>Put/call {o.putCallRatio === null ? '—' : ratio.format(Number(o.putCallRatio))}</span>
                <span>{o.skew25dDayAgo === null ? '' : `${skewText(o.skew25dDayAgo)} a day ago`}</span>
              </p>
            </li>
          );
        })}
      </ul>
      <Explain>
        From Deribit&apos;s options. The skew compares how much traders pay to protect against a fall with what they pay
        to bet on a rise, a month out: well above zero is fear, which often comes near lows; below zero, greed. Put/call
        counts the contracts open: above 1, more protection than bets.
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

function FedDetail({ fed }: Readonly<{ fed: FedView }>): JSX.Element {
  const shown = fed.outcomes.filter((o) => Number(o.probability) >= 0.01);
  return (
    <>
      <p className="text-sm text-sub">Decision on {meetingDay(fed)}</p>
      <ul className="space-y-2">
        {shown.map((o) => (
          <li key={o.outcome} className="grid grid-cols-[minmax(0,1fr)_3rem] items-center gap-3 text-sm">
            <div className="min-w-0">
              <p className="truncate text-ink">{o.outcome}</p>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-strong" aria-hidden="true">
                <div className="h-1.5 bg-accent/70" style={{ width: `${String(sharePercent(o.probability))}%` }} />
              </div>
            </div>
            <span className="text-right text-sub tabular-nums">{plainPercent(o.probability)}</span>
          </li>
        ))}
      </ul>
      <Explain>Odds on Polymarket. Higher rates usually weigh on crypto, cuts help it.</Explain>
    </>
  );
}

/** A figure of the mood: a trend by coin, or one of the others. */
export type Figure =
  | { kind: 'trend'; coin: string }
  | { kind: 'dominance' | 'fear' | 'stable' | 'vol' | 'premium' | 'options' | 'liquidations' | 'fed' };

const TITLES: Readonly<Record<Exclude<Figure['kind'], 'trend'>, string>> = {
  dominance: 'BTC dominance',
  fear: 'Fear & Greed',
  stable: 'Stablecoins',
  vol: 'Expected swings',
  premium: 'US demand',
  options: 'Options',
  liquidations: 'Liquidations in 24h',
  fed: 'Next Fed decision',
};

/** The title of a figure's panel. */
export function figureTitle(figure: Figure): string {
  return figure.kind === 'trend' ? `${figure.coin} trend` : TITLES[figure.kind];
}

/** The figures behind one of the mood, and what it means. */
export function FigureDetail({ figure, data }: Readonly<{ figure: Figure; data: MarketResponse }>): JSX.Element | null {
  switch (figure.kind) {
    case 'trend': {
      const regime = data.regimes.find((r) => r.coin === figure.coin);
      return regime ? <TrendDetail regime={regime} /> : null;
    }
    case 'dominance':
      return data.dominance ? <DominanceDetail dominance={data.dominance} /> : null;
    case 'fear':
      return data.fearGreed ? <FearDetail fear={data.fearGreed} /> : null;
    case 'stable':
      return data.stablecoins ? <StableDetail stable={data.stablecoins} /> : null;
    case 'vol':
      return <VolatilityDetail volatility={data.volatility} />;
    case 'premium':
      return <PremiumDetail premium={data.coinbasePremium} />;
    case 'options':
      return <OptionsDetail options={data.options} />;
    case 'liquidations':
      return data.liquidations ? <LiquidationsDetail liquidations={data.liquidations} /> : null;
    case 'fed':
      return data.fed ? <FedDetail fed={data.fed} /> : null;
  }
}
