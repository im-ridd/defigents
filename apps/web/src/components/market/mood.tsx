'use client';

import type { MarketResponse } from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { formatAgo } from '@/lib/format.ts';
import {
  dominanceMove,
  dominanceText,
  fearGreedLabel,
  fearGreedTone,
  longLiquidatedPercent,
  meetingDay,
  premiumText,
  premiumWord,
  REGIME_WORDS,
  skewText,
  skewWord,
  volatilityWord,
} from '@/lib/market.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { plainPercent } from '@/lib/smart-money.ts';
import { Sheet } from '../sheet.tsx';
import { Change } from '../smart-money/figures.tsx';
import { Stat, TextButton, WorkArea } from '../ui.tsx';
import { FigureDetail, figureTitle, type Figure } from './mood-details.tsx';

/**
 * The market's mood (SM-2e): the five figures most visits need; behind one tap, the money in crypto
 * and DeFi, then what the large traders expect. Each one opens what is behind it and what it means.
 */

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** Fear & Greed on a half dial, coloured as its band. */
function Gauge({ value }: Readonly<{ value: string }>): JSX.Element {
  const arc = 'M4 30 A26 26 0 0 1 56 30';
  const filled = Math.min(100, Math.max(0, Number(value)));
  return (
    <svg viewBox="0 0 60 34" className="h-5 w-9 shrink-0" aria-hidden="true">
      <path d={arc} pathLength={100} fill="none" stroke="currentColor" strokeWidth="7" className="text-strong" />
      <path
        d={arc}
        pathLength={100}
        fill="none"
        stroke="currentColor"
        strokeWidth="7"
        strokeDasharray={`${String(filled)} 100`}
        className={fearGreedTone(value)}
      />
    </svg>
  );
}

interface MoodFigure {
  readonly figure: Figure;
  readonly label: string;
  readonly value: ReactNode;
  readonly hint: ReactNode;
}

/** Bitcoin's price and trend: its trend only, when the coins have not been read. */
function bitcoin(data: MarketResponse, money: Money): MoodFigure | undefined {
  const regime = data.regimes.find((r) => r.coin === 'BTC');
  if (!regime) return undefined;
  const coin = data.coins.find((c) => c.coin === 'BTC');
  const words = REGIME_WORDS[regime.regime];
  const trend = <span className={words.tone}>{words.label}</span>;
  return {
    figure: { kind: 'trend', coin: 'BTC' },
    label: 'Bitcoin',
    value: coin ? money.format(coin.price, 'compact') : trend,
    hint: (
      <>
        <Change value={regime.return30d} /> in 30d{coin ? <> · {trend}</> : null}
      </>
    ),
  };
}

function dominance({ dominance: read }: MarketResponse): MoodFigure | undefined {
  if (!read) return undefined;
  return {
    figure: { kind: 'dominance' },
    label: `${read.coin} dominance`,
    value: dominanceText(read.value),
    hint: dominanceMove(read) ?? 'of the market',
  };
}

function fearGreed({ fearGreed: read }: MarketResponse): MoodFigure | undefined {
  if (!read) return undefined;
  return {
    figure: { kind: 'fear' },
    label: 'Fear & Greed',
    value: (
      <span className="flex items-center gap-1.5">
        <Gauge value={read.value} />
        <span className={fearGreedTone(read.value)}>{read.value}</span>
      </span>
    ),
    hint: fearGreedLabel(read.value),
  };
}

function swings({ volatility }: MarketResponse): MoodFigure | undefined {
  const read = volatility[0];
  if (!read) return undefined;
  return {
    figure: { kind: 'vol' },
    label: `${read.coin} swings`,
    value: `${whole.format(Number(read.value))}%`,
    hint: volatilityWord(read.value),
  };
}

function liquidated({ liquidations: read }: MarketResponse, money: Money): MoodFigure | undefined {
  if (!read) return undefined;
  const longs = longLiquidatedPercent(read);
  return {
    figure: { kind: 'liquidations' },
    label: 'Liquidations',
    value: money.format(String(Number(read.longUsd) + Number(read.shortUsd)), 'compact'),
    hint: longs === null ? '24h' : `24h · longs ${String(longs)}%`,
  };
}

function stablecoins({ stablecoins: read }: MarketResponse, money: Money): MoodFigure | undefined {
  if (!read) return undefined;
  return {
    figure: { kind: 'stable' },
    label: 'Stablecoins',
    value: money.format(read.valueUsd, 'compact'),
    hint: (
      <>
        <Change value={read.change30d ?? read.change7d} places={1} /> in {read.change30d === null ? '7d' : '30d'}
      </>
    ),
  };
}

function cryptoMarket({ marketCap: read }: MarketResponse, money: Money): MoodFigure | undefined {
  if (!read) return undefined;
  return {
    figure: { kind: 'cap' },
    label: 'Crypto market',
    value: money.format(read.valueUsd, 'compact'),
    hint:
      read.change24h === null ? (
        'All coins'
      ) : (
        <>
          <Change value={read.change24h} /> in 24h
        </>
      ),
  };
}

function inDefi({ defiTvl: read }: MarketResponse, money: Money): MoodFigure | undefined {
  if (!read) return undefined;
  return {
    figure: { kind: 'defi' },
    label: 'In DeFi',
    value: money.format(read.valueUsd, 'compact'),
    hint: (
      <>
        <Change value={read.change30d ?? read.change7d} /> in {read.change30d === null ? '7d' : '30d'}
      </>
    ),
  };
}

function dexVolume({ dexVolume: read }: MarketResponse, money: Money): MoodFigure | undefined {
  if (!read) return undefined;
  return {
    figure: { kind: 'dex' },
    label: 'DEX volume',
    value: money.format(read.volume24hUsd, 'compact'),
    hint:
      read.change7d === null ? (
        '24h'
      ) : (
        <>
          24h · <Change value={read.change7d} /> in 7d
        </>
      ),
  };
}

function stolen({ hacks: read }: MarketResponse, money: Money): MoodFigure | undefined {
  if (!read) return undefined;
  return {
    figure: { kind: 'hacks' },
    label: 'Hacks',
    value: money.format(read.lostUsd, 'compact'),
    hint: `${whole.format(read.count)} in 30d`,
  };
}

/** What US buyers do, against the rest of the world (SM-2h). */
function usDemand({ coinbasePremium }: MarketResponse): MoodFigure | undefined {
  const read = coinbasePremium[0];
  if (!read) return undefined;
  const word = premiumWord(read.value);
  return {
    figure: { kind: 'premium' },
    label: 'US demand',
    value: <span className={word.tone}>{word.label}</span>,
    hint: `${read.coin} ${premiumText(read.value)}`,
  };
}

/** What the options say (SM-2h). */
function optionsMood({ options }: MarketResponse): MoodFigure | undefined {
  const read = options.find((o) => o.skew25d !== null);
  if (!read?.skew25d) return undefined;
  const word = skewWord(read.skew25d);
  return {
    figure: { kind: 'options' },
    label: `${read.coin} options`,
    value: <span className={word.tone}>{word.label}</span>,
    hint: `Skew ${skewText(read.skew25d)}`,
  };
}

function nextFed({ fed }: MarketResponse): MoodFigure | undefined {
  const likely = fed?.outcomes[0];
  if (!fed || !likely) return undefined;
  return {
    figure: { kind: 'fed' },
    label: `Fed · ${meetingDay(fed)}`,
    value: plainPercent(likely.probability),
    hint: likely.outcome,
  };
}

type Read = (data: MarketResponse, money: Money) => MoodFigure | undefined;

const MAIN: readonly Read[] = [bitcoin, dominance, fearGreed, swings, liquidated];
/** The money: how much there is, how much waits in dollars, how much works in DeFi, moves there and is lost. */
const MONEY: readonly Read[] = [cryptoMarket, stablecoins, inDefi, dexVolume, stolen];
const EXPECTED: readonly Read[] = [usDemand, optionsMood, nextFed];

/** The figures that exist in this reading, in reading order. */
const readAll = (reads: readonly Read[], data: MarketResponse, money: Money): MoodFigure[] =>
  reads.flatMap((read) => read(data, money) ?? []);

/** The market's mood on the page's light ground; `all` when nothing else on the page needs the room. */
export function Mood({ data, all = false }: Readonly<{ data: MarketResponse; all?: boolean }>): JSX.Element {
  const money = useMoney();
  const [more, setMore] = useState(all);
  const [open, setOpen] = useState<Figure>();
  const others = [MONEY, EXPECTED].map((reads) => readAll(reads, data, money)).filter((group) => group.length > 0);
  const shown = [readAll(MAIN, data, money), ...(more ? others : [])];
  return (
    <WorkArea>
      <section className="space-y-4">
        <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-lg font-semibold tracking-tight text-ink">The market today</h2>
          {data.updatedAt ? <span className="text-xs text-mute">Updated {formatAgo(data.updatedAt)}</span> : null}
        </header>
        <div className="space-y-5">
          {shown.map((group) => (
            <div
              key={group[0]?.figure.kind ?? 'none'}
              className="grid grid-cols-3 items-start gap-x-3 gap-y-5 sm:gap-x-4 @2xl:grid-cols-5"
            >
              {group.map(({ figure, ...stat }) => (
                <Stat
                  key={figure.kind}
                  compact
                  {...stat}
                  onClick={() => {
                    setOpen(figure);
                  }}
                />
              ))}
            </div>
          ))}
        </div>
        {others.length > 0 ? (
          <TextButton
            onClick={() => {
              setMore(!more);
            }}
          >
            {more ? 'Fewer figures' : 'Market size, DeFi, hacks, US demand, Fed'}
          </TextButton>
        ) : null}
      </section>
      <Sheet
        open={open !== undefined}
        onClose={() => {
          setOpen(undefined);
        }}
        title={open ? figureTitle(open) : ''}
      >
        {open ? <FigureDetail figure={open} data={data} /> : null}
      </Sheet>
    </WorkArea>
  );
}
