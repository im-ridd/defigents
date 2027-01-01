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
  REGIME_WORDS,
  sharePercent,
} from '@/lib/market.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { Sheet } from '../sheet.tsx';
import { Change } from '../smart-money/figures.tsx';
import { cn, WorkArea } from '../ui.tsx';
import { BarsArt, DialArt, LineArt, RingArt, SidesArt } from './mood-art.tsx';
import { FigureDetail, figureTitle, type Figure } from './mood-details.tsx';

/**
 * The market's mood (SM-2e): nine figures anyone can read, each over a drawing of its own data. Each
 * one opens what is behind it and what it means.
 */

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

interface MoodFigure {
  readonly figure: Figure;
  readonly label: string;
  readonly value: ReactNode;
  readonly hint: ReactNode;
  /** The drawing behind it, from its own data. */
  readonly art: JSX.Element | null;
}

const numbers = (history: readonly { value: string }[]): number[] => history.map((h) => Number(h.value));

/** Green for a rise, red for a fall, as the change written over it. */
function changeTone(change: string | null): string {
  if (change === null || Number(change) === 0) return 'text-accent';
  return Number(change) > 0 ? 'text-gain' : 'text-loss';
}

/** Bitcoin's price and trend: its trend only, when the coins have not been read. */
function bitcoin(data: MarketResponse, money: Money): MoodFigure | undefined {
  const regime = data.regimes.find((r) => r.coin === 'BTC');
  if (!regime) return undefined;
  const coin = data.coins.find((c) => c.coin === 'BTC');
  const words = REGIME_WORDS[regime.regime];
  return {
    figure: { kind: 'trend', coin: 'BTC' },
    label: 'Bitcoin',
    value: coin ? money.format(coin.price, 'compact') : <span className={words.tone}>{words.label}</span>,
    hint: (
      <>
        <Change value={regime.return30d} /> 30d
      </>
    ),
    art: <LineArt values={numbers(data.bitcoinPrices)} tone={changeTone(regime.return30d)} />,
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
          <Change value={read.change24h} /> 24h
        </>
      ),
    art: <LineArt values={numbers(read.history)} tone={changeTone(read.change24h)} />,
  };
}

function fearGreed({ fearGreed: read }: MarketResponse): MoodFigure | undefined {
  if (!read) return undefined;
  const tone = fearGreedTone(read.value);
  return {
    figure: { kind: 'fear' },
    label: 'Fear & Greed',
    value: <span className={tone}>{read.value}</span>,
    hint: fearGreedLabel(read.value),
    art: <DialArt value={Number(read.value)} tone={tone} />,
  };
}

function dominance({ dominance: read }: MarketResponse): MoodFigure | undefined {
  if (!read) return undefined;
  return {
    figure: { kind: 'dominance' },
    label: 'Dominance',
    value: dominanceText(read.value),
    hint: dominanceMove(read) ?? 'of the market',
    art: <RingArt percent={sharePercent(read.value)} />,
  };
}

function stablecoins({ stablecoins: read }: MarketResponse, money: Money): MoodFigure | undefined {
  if (!read) return undefined;
  const change = read.change30d ?? read.change7d;
  return {
    figure: { kind: 'stable' },
    label: 'Stablecoins',
    value: money.format(read.valueUsd, 'compact'),
    hint: (
      <>
        <Change value={change} places={2} /> {read.change30d === null ? '7d' : '30d'}
      </>
    ),
    art: <LineArt values={numbers(read.history)} tone={changeTone(change)} />,
  };
}

function liquidated({ liquidations: read }: MarketResponse, money: Money): MoodFigure | undefined {
  if (!read) return undefined;
  const longs = longLiquidatedPercent(read);
  return {
    figure: { kind: 'liquidations' },
    label: 'Liquidations',
    value: money.format(String(Number(read.longUsd) + Number(read.shortUsd)), 'compact'),
    hint: longs === null ? '24h' : `${String(longs)}% longs`,
    art: longs === null ? null : <SidesArt percent={longs} />,
  };
}

function inDefi({ defiTvl: read }: MarketResponse, money: Money): MoodFigure | undefined {
  if (!read) return undefined;
  const change = read.change30d ?? read.change7d;
  return {
    figure: { kind: 'defi' },
    label: 'In DeFi',
    value: money.format(read.valueUsd, 'compact'),
    hint: (
      <>
        <Change value={change} /> {read.change30d === null ? '7d' : '30d'}
      </>
    ),
    art: <LineArt values={numbers(read.history)} tone={changeTone(change)} />,
  };
}

/** What is traded on DEXs in a day; behind it, a bar for each of the most used. */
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
          <Change value={read.change7d} /> 7d
        </>
      ),
    art: <BarsArt values={read.dexs.map((d) => Number(d.volume24hUsd))} tone="text-accent" />,
  };
}

/** What hacks took in a month; behind it, a bar a day. */
function stolen({ hacks: read }: MarketResponse, money: Money): MoodFigure | undefined {
  if (!read) return undefined;
  return {
    figure: { kind: 'hacks' },
    label: 'Hacks',
    value: money.format(read.lostUsd, 'compact'),
    hint: `${whole.format(read.count)} in 30d`,
    art: <BarsArt values={numbers(read.days)} tone="text-loss" />,
  };
}

type Read = (data: MarketResponse, money: Money) => MoodFigure | undefined;

/** Three rows: how the market goes, where the money is, DeFi. */
const FIGURES: readonly Read[] = [
  bitcoin,
  cryptoMarket,
  fearGreed,
  dominance,
  stablecoins,
  liquidated,
  inDefi,
  dexVolume,
  stolen,
];

const TILE = 'relative h-19 min-w-0 overflow-hidden rounded-xl border border-line bg-panel sm:h-21';

function MoodTile({
  label,
  value,
  hint,
  art,
  onOpen,
}: Readonly<Omit<MoodFigure, 'figure'> & { onOpen: () => void }>): JSX.Element {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(TILE, 'flex flex-col justify-center px-2 text-left transition hover:border-edge sm:px-4')}
    >
      <span aria-hidden="true">{art}</span>
      <span className="relative block whitespace-nowrap">
        <span className="block text-xs text-sub">{label}</span>
        <span className="block text-base leading-5.5 font-medium text-ink tabular-nums sm:text-xl sm:leading-7">
          {value}
        </span>
        <span className="block text-xs text-sub">{hint}</span>
      </span>
    </button>
  );
}

const GRID = 'grid grid-cols-3 gap-1.5 sm:gap-3';

/** The tiles before their figures: the page keeps its shape when they land. */
export function MoodWaiting(): JSX.Element {
  return (
    <WorkArea>
      <section className="space-y-4" aria-busy="true">
        <h2 className="text-lg font-semibold tracking-tight text-ink">The market today</h2>
        <div className={GRID}>
          {FIGURES.map((_, place) => (
            <div key={String(place)} className={TILE} />
          ))}
        </div>
      </section>
    </WorkArea>
  );
}

/** The market's mood on the page's light ground. */
export function Mood({ data }: Readonly<{ data: MarketResponse }>): JSX.Element {
  const money = useMoney();
  const [open, setOpen] = useState<Figure>();
  const figures = FIGURES.flatMap((read) => read(data, money) ?? []);
  return (
    <WorkArea>
      <section className="space-y-4">
        <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 className="text-lg font-semibold tracking-tight text-ink">The market today</h2>
          {data.updatedAt ? <span className="text-xs text-mute">Updated {formatAgo(data.updatedAt)}</span> : null}
        </header>
        <div className={GRID}>
          {figures.map(({ figure, ...tile }) => (
            <MoodTile
              key={figure.kind}
              {...tile}
              onOpen={() => {
                setOpen(figure);
              }}
            />
          ))}
        </div>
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
