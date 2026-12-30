'use client';

import type { BotDetailResponse, BotPositionView, BotView } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, type JSX, type ReactNode } from 'react';
import { OrdersList } from '@/components/agents/orders-list.tsx';
import { Alert, Columns, Empty, Section, Stat } from '@/components/ui.tsx';
import { ValueChart } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { exitPrice } from '@/lib/bots.ts';
import { strategyHref } from '@/lib/catalog.ts';
import { formatAgo, formatAmount, formatDateTime, formatPrice, formatUsd, signedUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { LAB_HREF } from '@/lib/trials.ts';
import { strategyKey, strategyTrialHref } from '@/lib/strategies.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { PERP_VENUES } from '@/lib/venues.ts';
import { BackPage, FigureRow } from './back-page.tsx';
import { BotActions, MandateNotice } from './bot-actions.tsx';
import { BotChart } from './bot-chart.tsx';
import { BotLog } from './bot-log.tsx';
import { SideText } from './bot-row.tsx';
import { BotBadges, Result, resultPercent, sharePercent, WaitingFor } from './parts.tsx';
import { TradeList } from './trade-list.tsx';
import { VersionNotice } from './version-notice.tsx';

const POLL_MS = 15_000;
/** Of what it did, before asking for the rest. */
const EVENTS_SHOWN = 6;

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

/** What it holds: from where, where it closes, and the result so far. */
function PositionFigures({ bot, position }: Readonly<{ bot: BotView; position: BotPositionView }>): JSX.Element {
  const exit = exitPrice(bot);
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-5 border-b border-line pb-5 md:grid-cols-4">
      <Stat
        compact
        label={<SideText side={position.side} />}
        value={formatPrice(position.entryPrice)}
        hint={`${position.size} ${bot.params.market} · ${String(position.leverage)}x`}
      />
      <Stat compact label="Open result" value={<Result value={position.unrealized} />} hint="Before closing costs" />
      <Stat
        compact
        label="Stop"
        value={position.stop === null ? '—' : formatPrice(position.stop)}
        hint={stopHint(position)}
      />
      <Stat
        compact
        label="Exit"
        value={exit === null ? 'On a signal' : formatPrice(exit)}
        hint={exit === null ? 'Checked at each close' : 'Closes if the candle ends past it'}
      />
    </div>
  );
}

function Header({ bot, actions }: Readonly<{ bot: BotView; actions: ReactNode }>): JSX.Element {
  const { params } = bot;
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight text-ink">
          {bot.strategyName} · {params.market} <BotBadges bot={bot} />
        </h1>
        <p className="mt-1 text-sm text-sub">
          {bot.walletName} · {PERP_VENUES[bot.venue].name} · budget {formatAmount(params.budget)} USDC · {params.risk}{' '}
          risk · {params.sides === 'both' ? 'long and short' : `${params.sides} only`} · started{' '}
          {formatAgo(bot.createdAt)}
        </p>
        {/* A flat bot says it below, where it would wait for its entries. */}
        {bot.reason === null || bot.position === null ? null : <p className="mt-1 text-sm text-sub">{bot.reason}</p>}
      </div>
      {actions}
    </header>
  );
}

function Totals({ data: { bot, trades } }: Readonly<{ data: BotDetailResponse }>): JSX.Element {
  const wins = trades.filter((t) => Number(t.net) > 0).length;
  return (
    <FigureRow>
      <Stat bare label="Total" value={<Result value={bot.result} />} hint={resultPercent(bot)} />
      <Stat bare label="Today" value={<Result value={bot.today} />} hint={sharePercent(bot, bot.today)} />
      <Stat
        bare
        label="Trades"
        value={String(bot.trades)}
        hint={trades.length > 0 ? `${String(wins)} won` : 'Closed'}
      />
      <Stat
        bare
        label="Capital"
        value={bot.equity === null ? '—' : formatUsd(bot.equity)}
        hint={`From ${formatUsd(bot.params.budget)}`}
      />
    </FigureRow>
  );
}

/** What the bot trades by, and the way to its page: the one of the Lab for who came from there. */
function Strategy({ tenantId, bot, lab }: Readonly<{ tenantId: string; bot: BotView; lab: boolean }>): JSX.Element {
  const load = useCallback(() => api.strategies(tenantId), [tenantId]);
  const { data } = useApiData(load, cacheKey('strategies', tenantId));
  const version = { id: bot.strategy, version: bot.version };
  const listed = data?.strategies.find((s) => strategyKey(s) === strategyKey(version));
  const href = lab ? strategyTrialHref(version) : listed && strategyHref(listed);
  return (
    <Section
      title="Strategy"
      actions={
        href ? (
          <Link href={href} className="text-sm font-medium text-accent hover:text-ink">
            Open
          </Link>
        ) : null
      }
    >
      <p className="text-sm text-sub">{listed?.summary ?? `${bot.strategyName}, version ${String(bot.version)}`}</p>
    </Section>
  );
}

/** Its money over time, what it did and its strategy: beside the chart where there is room. */
function Side({
  tenantId,
  data: { bot, curve, events },
  lab,
}: Readonly<{ tenantId: string; data: BotDetailResponse; lab: boolean }>): JSX.Element {
  const points = curve.map((p) => ({ ts: p.at, value: p.equity }));
  return (
    <>
      <Section title="Capital" hint="Its budget with what it made or lost, hour by hour.">
        {points.length > 1 ? (
          <ValueChart points={points} busy={false} />
        ) : (
          <Empty>The curve starts with the first hours.</Empty>
        )}
      </Section>
      <Section title="What it did">
        <BotLog events={events} first={EVENTS_SHOWN} />
      </Section>
      <Strategy tenantId={tenantId} bot={bot} lab={lab} />
    </>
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
  return (
    <>
      <Header
        bot={bot}
        actions={canManage ? <BotActions tenantId={tenantId} bot={bot} onChanged={onChanged} /> : null}
      />
      <MandateNotice tenantId={tenantId} bot={bot} canManage={canManage} onChanged={onChanged} />
      <VersionNotice tenantId={tenantId} bot={bot} lab={lab} canManage={canManage} />
      <Totals data={data} />
      <Columns side={<Side tenantId={tenantId} data={data} lab={lab} />}>
        <Section
          title={bot.position === null ? 'What it waits for' : 'Its position'}
          hint={`${marketNow(bot)}. ${decidesNote(bot)}`}
        >
          <div className="space-y-5">
            {bot.position === null ? <WaitingFor bot={bot} /> : <PositionFigures bot={bot} position={bot.position} />}
            <BotChart tenantId={tenantId} bot={bot} trades={data.trades} />
            {mandate === null ? null : <p className="text-xs text-mute">{mandate}</p>}
          </div>
        </Section>
        {bot.mode === 'live' ? (
          <Section title="Orders" hint={`What it sent to ${PERP_VENUES[bot.venue].name}.`}>
            {/* Nothing to cancel or move from here: the wallet's page does it. */}
            <OrdersList orders={data.orders} actions={undefined} />
          </Section>
        ) : null}
        <Section title="Trades" hint={tradesNote(data)}>
          <TradeList trades={data.trades} market={bot.params.market} />
        </Section>
      </Columns>
    </>
  );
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
    <BackPage
      href={lab ? labHref(data?.bot) : '/agents?tab=bots'}
      label={lab ? (data?.bot.strategyName ?? 'Lab') : 'Bots'}
    >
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
      {data === undefined && error === undefined ? <p className="text-sm text-mute">Loading…</p> : null}
    </BackPage>
  );
}
