'use client';

import type { BotDetailResponse, BotView } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, type JSX } from 'react';
import { Alert, Card, Stat } from '@/components/ui.tsx';
import { ValueChart } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { exitPrice } from '@/lib/bots.ts';
import { formatAgo, formatDateTime, formatPrice, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { BotActions } from './bot-actions.tsx';
import { BotChart } from './bot-chart.tsx';
import { BotBadges, Result, resultPercent, signedUsd, WaitingFor } from './parts.tsx';
import { TradeTable } from './trade-table.tsx';
import { VersionNotice } from './version-notice.tsx';

const POLL_MS = 15_000;

function mandateLine(bot: BotView): string | null {
  const { mandate } = bot;
  if (mandate === null) return bot.mode === 'live' && bot.status !== 'stopped' ? 'No mandate in force: renew it' : null;
  const band = [
    mandate.maxBuyPrice === null ? null : `buys up to ${formatPrice(mandate.maxBuyPrice)}`,
    mandate.minSellPrice === null ? null : `sells down to ${formatPrice(mandate.minSellPrice)}`,
  ].filter((part) => part !== null);
  return (
    `Mandate until ${formatDateTime(mandate.expiresAt)}: ${band.join(', ')}, ` +
    `${formatUsd(mandate.maxOrderNotional)} an order, ${formatUsd(mandate.maxTotalNotional)} in all`
  );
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
      <Stat
        label="Stop"
        value={position.stop === null ? '—' : formatPrice(position.stop)}
        hint="Closes at once when touched"
      />
      <Stat label="Exit" value={exit === null ? '—' : formatPrice(exit)} hint="Closes if the candle ends past it" />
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
          {bot.walletName} · budget {params.budget} USDC · {params.risk} risk ·{' '}
          {params.sides === 'both' ? 'long and short' : `${params.sides} only`} · started {formatAgo(bot.createdAt)}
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
  onChanged,
}: Readonly<{ tenantId: string; data: BotDetailResponse; onChanged: () => void }>): JSX.Element {
  const { bot } = data;
  const mandate = mandateLine(bot);
  const wins = data.trades.filter((t) => Number(t.net) > 0).length;
  const points = data.curve.map((p) => ({ ts: p.at, value: p.equity }));
  return (
    <>
      <Header bot={bot} />
      <VersionNotice tenantId={tenantId} bot={bot} />
      <BotActions tenantId={tenantId} bot={bot} onChanged={onChanged} />
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Stat label="Result" value={<Result value={bot.result} />} hint={resultPercent(bot)} />
        <Stat label="Equity" value={bot.equity === null ? '—' : formatUsd(bot.equity)} hint="USDC, open result in" />
        <Stat
          label="Trades"
          value={String(bot.trades)}
          hint={data.trades.length > 0 ? `${String(wins)} won` : 'Closed'}
        />
      </div>
      <Card
        title={bot.position === null ? 'What it waits for' : 'Its position'}
        description={`${marketNow(bot)}. It decides when each ${bot.timeframe} candle closes.`}
      >
        <div className="space-y-4">
          {bot.position === null ? <WaitingFor bot={bot} /> : <PositionTiles bot={bot} />}
          <BotChart tenantId={tenantId} bot={bot} trades={data.trades} />
          {mandate === null ? null : <p className="text-xs text-zinc-500">{mandate}</p>}
        </div>
      </Card>
      <Card title="Equity" description="Its budget with what it made or lost, hour by hour.">
        {points.length > 1 ? (
          <ValueChart points={points} busy={false} />
        ) : (
          <p className="text-sm text-zinc-500">The curve starts with the first hours.</p>
        )}
      </Card>
      <Card title="Trades" description={tradesNote(data)}>
        <TradeTable trades={data.trades} />
      </Card>
      <Card title="Log">
        <ul className="space-y-2 text-sm">
          {data.events.map((e) => (
            <li key={`${e.at}-${e.kind}-${e.message}`} className="text-zinc-300">
              <span className="block text-xs text-zinc-500">{formatDateTime(e.at)}</span>
              <span className="break-words">{e.message}</span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

function marketNow(bot: BotView): string {
  const { market } = bot.params;
  return bot.price === null ? market : `${market} at ${formatPrice(bot.price)}`;
}

function tradesNote({ trades }: BotDetailResponse): string | undefined {
  if (trades.length === 0) return undefined;
  const net = trades.reduce((sum, t) => sum + Number(t.net), 0);
  return `${signedUsd(net)} after fees and funding.`;
}

/** One bot: its chart with the prices it waits for, its result, its trades and what it did. */
export function BotPage({ tenantId, botId }: Readonly<{ tenantId: string; botId: string }>): JSX.Element {
  const fetcher = useCallback(() => api.bot(tenantId, botId), [tenantId, botId]);
  const { data, error, reload } = useApiData(fetcher, cacheKey('bot', tenantId, botId));
  usePoll(reload, POLL_MS, data?.bot.status !== 'stopped');
  const changed = (): void => {
    reload().catch(() => undefined);
  };
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <Link href="/agents/bots" className="inline-flex text-sm text-zinc-400 hover:text-zinc-100">
        ← Bot lab
      </Link>
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {data ? <Detail tenantId={tenantId} data={data} onChanged={changed} /> : null}
      {data === undefined && error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
    </div>
  );
}
