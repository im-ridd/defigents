import type { BotView } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { botHref, exitPrice } from '@/lib/bots.ts';
import { formatAmount, formatDay, formatPrice } from '@/lib/format.ts';
import { PERP_VENUES } from '@/lib/venues.ts';
import { BotBadges, Result, resultPercent, WaitingFor } from './parts.tsx';

function Holding({ bot }: Readonly<{ bot: BotView }>): JSX.Element | null {
  const { position } = bot;
  if (position === null) return null;
  const exit = exitPrice(bot);
  return (
    <div className="rounded-lg bg-zinc-950/60 p-2.5">
      <p className="flex items-baseline justify-between gap-2 text-sm">
        <span className="min-w-0 font-semibold text-zinc-100 tabular-nums">
          <span className={position.side === 'long' ? 'text-emerald-300' : 'text-rose-300'}>
            {position.side === 'long' ? 'Long' : 'Short'}
          </span>{' '}
          from {formatPrice(position.entryPrice)}
        </span>
        <Result value={position.unrealized} className="font-semibold" />
      </p>
      <p className="mt-0.5 text-xs text-zinc-500 tabular-nums">
        {position.size} {bot.params.market} · {position.leverage}x
        {position.stop === null ? '' : ` · stop ${formatPrice(position.stop)}`}
        {exit === null ? '' : ` · exit at ${formatPrice(exit)}`}
      </p>
    </div>
  );
}

/** Since when, how much in all, in how many trades, and how it is set up. */
function Footer({ bot }: Readonly<{ bot: BotView }>): JSX.Element {
  const { params, trades } = bot;
  const facts = [
    trades === 1 ? '1 trade' : `${String(trades)} trades`,
    bot.walletName,
    `${formatAmount(params.budget)} USDC${bot.mode === 'paper' ? ' simulated' : ''}`,
    `${params.risk} risk`,
    ...(params.sides === 'both' ? [] : [`${params.sides} only`]),
  ];
  return (
    <p className="mt-auto text-xs text-zinc-500 tabular-nums">
      Since {formatDay(bot.createdAt)}{' '}
      {bot.result === null ? null : (
        <>
          <Result value={bot.result} /> ({resultPercent(bot)}){' '}
        </>
      )}
      · {facts.join(' · ')}
    </p>
  );
}

/**
 * One bot: its day, and its position or the prices it waits for. Opens its page, whose way back
 * leads to the Lab when the card is there (`lab`).
 */
export function BotCard({ bot, lab }: Readonly<{ bot: BotView; lab: boolean }>): JSX.Element {
  return (
    <Link
      href={botHref(bot.id, lab)}
      className="flex min-w-0 flex-col gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 transition hover:border-zinc-700 hover:bg-zinc-900"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-zinc-100">
            {bot.strategyName} · {bot.params.market}
          </p>
          <p className="mt-0.5 text-xs text-zinc-500 tabular-nums">
            {PERP_VENUES[bot.venue].name} · {bot.price === null ? '' : `${formatPrice(bot.price)} now · `}
            {bot.timeframe} candles
          </p>
        </div>
        <p className="shrink-0 text-right">
          <Result value={bot.today} className="block text-lg font-semibold" />
          <span className="text-xs text-zinc-500">today</span>
        </p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <BotBadges bot={bot} />
      </div>
      {bot.position === null ? <WaitingFor bot={bot} /> : <Holding bot={bot} />}
      <Footer bot={bot} />
    </Link>
  );
}
