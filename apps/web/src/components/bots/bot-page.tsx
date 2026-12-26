'use client';

import type { BotDetailResponse, BotPositionView, BotView } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, type JSX } from 'react';
import { OrdersList } from '@/components/agents/orders-list.tsx';
import { Alert, Card, Stat } from '@/components/ui.tsx';
import { ValueChart } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { exitPrice } from '@/lib/bots.ts';
import { formatAgo, formatAmount, formatDateTime, formatPrice, formatUsd, signedUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { LAB_HREF } from '@/lib/trials.ts';
import { strategyTrialHref } from '@/lib/strategies.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { PERP_VENUES } from '@/lib/venues.ts';
import { BotActions, MandateNotice } from './bot-actions.tsx';
import { BotChart } from './bot-chart.tsx';
import { BotLog } from './bot-log.tsx';
import { BotBadges, Result, resultPercent, sharePercent, WaitingFor } from './parts.tsx';
import { TradeList } from './trade-list.tsx';
import { VersionNotice } from './version-notice.tsx';

const POLL_MS = 15_000;

function mandateLine(bot: BotView): string | null {
  const { mandate } = bot;
  if (mandate === null) return null;
  const band = [
    mandate.maxBuyPrice === null ? null : `buys up to ${formatPrice(mandate.maxBuyPrice)}`,
    mandate.minSellPrice === null ? null : `sells down to ${formatPrice(mandate.minSellPrice)}`,
  ].filter((part) => part !== null);
  return (
    `Mandate until ${formatDateTime(mandate.expiresAt)}: ${band.join(', ')}, ` +
    `${formatUsd(mandate.maxOrderNotional)} an order, ${formatUsd(mandate.maxTotalNotional)} in all`
  );
}

function stopHint({ stop, stopFollows }: BotPositionView): string {
  if (stop === null) return 'Not known right now';
  return stopFollows ? 'Follows the price, closes when touched' : 'Closes at once when touched';
}

function PositionTiles({ bot }: Readonly<{ bot: BotView }>): JSX.Element | null {
  const { position } = bot;
  if (position === null) return null;
  const exit = exitPrice(bot);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Stat
        label={position.side}
        value={formatPrice(position.entryPrice)}
        hint={`${position.size} ${bot.params.market} · ${String(position.leverage)}x`}
      />
      <Stat label="Open result" value={<Result value={position.unrealized} />} hint="Before closing costs" />
      <Stat label="Stop" value={position.stop === null ? '—' : formatPrice(position.stop)} hint={stopHint(position)} />
      <Stat
        label="Exit"
        value={exit === null ? 'On a signal' : formatPrice(exit)}
        hint={exit === null ? 'Checked at each close' : 'Closes if the candle ends past it'}
      />
    </div>
  );
}

function Header({ bot }: Readonly<{ bot: BotView }>): JSX.Element {
  const { params } = bot;
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold text-zinc-50">
          {bot.strategyName} · {params.market} <BotBadges bot={bot} />
        </h1>
        <p className="mt-1 text-sm text-zinc-400">
          {bot.walletName} · {PERP_VENUES[bot.venue].name} · budget {formatAmount(params.budget)} USDC · {params.risk}{' '}
          risk · {params.sides === 'both' ? 'long and short' : `${params.sides} only`} · started{' '}
          {formatAgo(bot.createdAt)}
        </p>
        {/* A flat bot says it below, where it would wait for its entries. */}
        {bot.reason === null || bot.position === null ? null : (
          <p className="mt-1 text-sm text-zinc-400">{bot.reason}</p>
        )}
      </div>
    </header>
  );
}

function Detail({
  tenantId,
  data,
  lab,
  canManage,
  onChanged,
}: Readonly<{
  tenantId: string;
  data: BotDetailResponse;
  lab: boolean;
  canManage: boolean;
  onChanged: () => void;
}>): JSX.Element {
  const { bot } = data;
  const mandate = mandateLine(bot);
  const wins = data.trades.filter((t) => Number(t.net) > 0).length;
  const points = data.curve.map((p) => ({ ts: p.at, value: p.equity }));
  return (
    <>
      <Header bot={bot} />
      <MandateNotice tenantId={tenantId} bot={bot} canManage={canManage} onChanged={onChanged} />
      <VersionNotice tenantId={tenantId} bot={bot} lab={lab} canManage={canManage} />
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Stat label="Today" value={<Result value={bot.today} />} hint={sharePercent(bot, bot.today)} />
        <Stat label="Total" value={<Result value={bot.result} />} hint={resultPercent(bot)} />
        <Stat
          label="Trades"
          value={String(bot.trades)}
          hint={data.trades.length > 0 ? `${String(wins)} won` : 'Closed'}
        />
      </div>
      {canManage ? <BotActions tenantId={tenantId} bot={bot} onChanged={onChanged} /> : null}
      <Card
        title={bot.position === null ? 'What it waits for' : 'Its position'}
        description={`${marketNow(bot)}. ${decidesNote(bot)}`}
      >
        <div className="space-y-4">
          {bot.position === null ? <WaitingFor bot={bot} /> : <PositionTiles bot={bot} />}
          <BotChart tenantId={tenantId} bot={bot} trades={data.trades} />
          {mandate === null ? null : <p className="text-xs text-zinc-500">{mandate}</p>}
        </div>
      </Card>
      <Card title="Capital" description={capitalNote(bot)}>
        {points.length > 1 ? (
          <ValueChart points={points} busy={false} />
        ) : (
          <p className="text-sm text-zinc-500">The curve starts with the first hours.</p>
        )}
      </Card>
      {bot.mode === 'live' ? (
        <Card title="Orders" description={`What it sent to ${PERP_VENUES[bot.venue].name}.`}>
          {/* Nothing to cancel or move from here: the wallet's page does it. */}
          <OrdersList orders={data.orders} actions={undefined} />
        </Card>
      ) : null}
      <Card title="Trades" description={tradesNote(data)}>
        <TradeList trades={data.trades} market={bot.params.market} />
      </Card>
      <Card title="What it did">
        <BotLog events={data.events} />
      </Card>
    </>
  );
}

function capitalNote({ equity }: BotView): string {
  const now = equity === null ? 'Its' : `${formatUsd(equity)} now: its`;
  return `${now} budget with what it made or lost, hour by hour.`;
}

function marketNow(bot: BotView): string {
  const { market } = bot.params;
  return bot.price === null ? market : `${market} at ${formatPrice(bot.price)}`;
}

/** Every bot decides on Hyperliquid's candles (ADR 0054): said where it trades elsewhere. */
function decidesNote({ venue, timeframe }: BotView): string {
  const candle = venue === 'hyperliquid' ? `${timeframe} candle` : `${timeframe} candle of Hyperliquid`;
  return `It decides when each ${candle} closes.`;
}

function tradesNote({ trades }: BotDetailResponse): string | undefined {
  if (trades.length === 0) return undefined;
  const net = trades.reduce((sum, t) => sum + Number(t.net), 0);
  return `${signedUsd(net)} after fees and funding.`;
}

/** Back to the trial of the bot's strategy, or to the Lab while the bot loads. */
const labHref = (bot: BotView | undefined): string =>
  bot === undefined ? LAB_HREF : strategyTrialHref({ id: bot.strategy, version: bot.version });

/** One bot: its chart with the prices it waits for, its result, its trades and what it did. */
export function BotPage({
  tenantId,
  botId,
  lab,
}: Readonly<{
  tenantId: string;
  botId: string;
  /** Opened from the Lab: the way back leads to its strategy there. */
  lab: boolean;
}>): JSX.Element {
  const loadStatus = useCallback(() => api.agents(tenantId), [tenantId]);
  const status = useApiData(loadStatus, cacheKey('agents', tenantId));
  const fetcher = useCallback(() => api.bot(tenantId, botId), [tenantId, botId]);
  const { data, error, reload } = useApiData(fetcher, cacheKey('bot', tenantId, botId));
  usePoll(reload, POLL_MS, data?.bot.status !== 'stopped');
  const changed = (): void => {
    reload().catch(() => undefined);
  };
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link
        href={lab ? labHref(data?.bot) : '/agents?tab=bots'}
        className="inline-flex text-sm text-zinc-400 hover:text-zinc-100"
      >
        {lab ? `← ${data?.bot.strategyName ?? 'Lab'}` : '← Bots'}
      </Link>
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {data ? (
        <Detail
          tenantId={tenantId}
          data={data}
          lab={lab}
          canManage={status.data?.canManage ?? false}
          onChanged={changed}
        />
      ) : null}
      {data === undefined && error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
    </div>
  );
}
