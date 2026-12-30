import type { BotPositionView, BotView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { ListTable, ListTableRow, type ColumnTitle } from '@/components/list-table.tsx';
import { cn } from '@/components/ui.tsx';
import { botHref, exitPrice } from '@/lib/bots.ts';
import { formatAmount, formatDay, formatPrice } from '@/lib/format.ts';
import { count } from '@/lib/trials.ts';
import { PERP_VENUES } from '@/lib/venues.ts';
import { BotBadges, Result, resultPercent, WaitingFor } from './parts.tsx';

/** The bot, what it holds or waits for, and its results; the state goes under the name where there is no room. */
const COLUMNS =
  '@xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_5.5rem_5rem] @min-[60rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_7rem_7rem]';
const MIDDLE = 'hidden @xl:block';
const HEAD: readonly ColumnTitle[] = [
  { label: 'Bot' },
  { label: 'Its position, or what it waits for', align: 'left' },
  { label: 'In all' },
  { label: 'Today' },
];

/** Long or short, in the colour of its side. */
export function SideText({ side }: Readonly<{ side: BotPositionView['side'] }>): JSX.Element {
  return <span className={side === 'long' ? 'text-gain' : 'text-loss'}>{side === 'long' ? 'Long' : 'Short'}</span>;
}

function Holding({ bot, position }: Readonly<{ bot: BotView; position: BotPositionView }>): JSX.Element {
  const exit = exitPrice(bot);
  return (
    <>
      <p className="flex items-baseline justify-between gap-2 tabular-nums">
        <span className="min-w-0 font-medium text-ink">
          <SideText side={position.side} /> from {formatPrice(position.entryPrice)}
        </span>
        <Result value={position.unrealized} className="font-medium" />
      </p>
      <p className="mt-0.5 text-xs text-sub tabular-nums">
        {position.size} {bot.params.market} · {position.leverage}x
        {position.stop === null ? '' : ` · stop ${formatPrice(position.stop)}`}
        {exit === null ? '' : ` · exit at ${formatPrice(exit)}`}
      </p>
    </>
  );
}

/** Since when, in how many trades and how it is set up; its result too, where no column says it. */
function Setup({ bot }: Readonly<{ bot: BotView }>): JSX.Element {
  const { params, trades } = bot;
  const facts = [
    count(trades, 'trade'),
    bot.walletName,
    `${formatAmount(params.budget)} USDC${bot.mode === 'paper' ? ' simulated' : ''}`,
    `${params.risk} risk`,
    ...(params.sides === 'both' ? [] : [`${params.sides} only`]),
  ];
  return (
    <p className="order-last col-span-full text-xs text-mute tabular-nums">
      Since {formatDay(bot.createdAt)}{' '}
      {bot.result === null ? null : (
        <span className="@xl:hidden">
          <Result value={bot.result} /> ({resultPercent(bot)}){' '}
        </span>
      )}
      · {facts.join(' · ')}
    </p>
  );
}

function BotRow({ bot, lab }: Readonly<{ bot: BotView; lab: boolean }>): JSX.Element {
  const { position } = bot;
  const name = `${bot.strategyName} · ${bot.params.market}`;
  return (
    <ListTableRow columns={COLUMNS} href={botHref(bot.id, lab)} label={name}>
      <div className="min-w-0">
        <p className="font-medium text-ink">{name}</p>
        <p className="mt-0.5 text-xs text-sub tabular-nums">
          {PERP_VENUES[bot.venue].name} · {bot.price === null ? '' : `${formatPrice(bot.price)} now · `}
          {bot.timeframe} candles
        </p>
        <p className="mt-1.5 flex flex-wrap gap-1.5">
          <BotBadges bot={bot} />
        </p>
      </div>
      <div className="order-last col-span-2 min-w-0 @xl:order-none @xl:col-span-1 @xl:pr-6">
        {position === null ? <WaitingFor bot={bot} /> : <Holding bot={bot} position={position} />}
      </div>
      <p className={cn(MIDDLE, 'text-right')}>
        <Result value={bot.result} className="block font-medium" />
        <span className="text-xs text-sub tabular-nums">{resultPercent(bot)}</span>
      </p>
      <p className="self-start text-right @xl:self-center">
        <Result value={bot.today} className="block font-medium" />
        <span className="text-xs text-sub @xl:hidden">today</span>
      </p>
      <Setup bot={bot} />
    </ListTableRow>
  );
}

/**
 * Bots one under the other: each with its day, its position or the prices it waits for. A row opens the
 * bot's page, whose way back leads to the Lab when the list is there (`lab`).
 */
export function BotTable({ bots, lab }: Readonly<{ bots: readonly BotView[]; lab: boolean }>): JSX.Element {
  return (
    <ListTable columns={COLUMNS} head={HEAD}>
      {bots.map((bot) => (
        <BotRow key={bot.id} bot={bot} lab={lab} />
      ))}
    </ListTable>
  );
}
