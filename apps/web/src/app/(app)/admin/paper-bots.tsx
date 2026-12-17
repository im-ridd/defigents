'use client';

import type { BacktestStrategy, BotStatus, BotTradeView, BotView, BotsResponse } from '@defigents/api-contract';
import { useCallback, useEffect, useState, type JSX, type SubmitEvent } from 'react';
import { Alert, Badge, Button, Card, Field, Stat } from '@/components/ui.tsx';
import { ValueChart } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { formatAgo, formatDateTime, formatPrice, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { Select, strategyKey } from './backtests.tsx';

/** The list reads again this often: the engine writes a point of the curve each hour, trades when they close. */
const POLL_MS = 30_000;

const STATUS: Readonly<Record<BotStatus, { label: string; tone: 'good' | 'warn' | 'neutral' }>> = {
  running: { label: 'Running', tone: 'good' },
  paused: { label: 'Paused', tone: 'warn' },
  stopped: { label: 'Stopped', tone: 'neutral' },
};

interface Draft {
  readonly walletId: string;
  readonly strategy: string;
  readonly market: string;
  readonly budget: string;
  readonly risk: string;
  readonly sides: string;
}

function draftFor(strategy: BacktestStrategy, walletId: string): Draft {
  return {
    walletId,
    strategy: strategyKey(strategy),
    market: strategy.markets[0] ?? '',
    budget: '1000',
    risk: strategy.risk,
    sides: strategy.defaultSides,
  };
}

function StartForm({
  tenantId,
  data,
  onStarted,
}: Readonly<{ tenantId: string; data: BotsResponse; onStarted: () => void }>): JSX.Element {
  const free = data.wallets.filter((w) => w.free);
  const [first] = data.strategies;
  const [draft, setDraft] = useState<Draft | null>(first ? draftFor(first, free[0]?.id ?? '') : null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (draft === null) {
    return (
      <p className="text-sm text-zinc-500">
        The draft strategies run only in your own workspace: switch to it to start a paper bot.
      </p>
    );
  }
  const strategy = data.strategies.find((s) => strategyKey(s) === draft.strategy) ?? first;
  if (strategy === undefined) return <p className="text-sm text-zinc-500">The catalog has no strategy yet.</p>;
  if (free.length === 0) {
    return (
      <p className="text-sm text-zinc-500">Every managed wallet runs a bot: stop one, or add a wallet in Agents.</p>
    );
  }
  const walletId = free.some((w) => w.id === draft.walletId) ? draft.walletId : (free[0]?.id ?? '');
  const set = (field: keyof Draft) => (value: string) => {
    setDraft({ ...draft, [field]: value });
  };
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    api
      .startBot(tenantId, {
        walletId,
        strategy: strategy.id,
        version: strategy.version,
        market: draft.market,
        budget: draft.budget,
        risk: draft.risk as BacktestStrategy['risk'],
        sides: draft.sides as BacktestStrategy['defaultSides'],
        mode: 'paper',
      })
      .then(onStarted)
      .catch((reason: unknown) => {
        setFailure(errorMessage(reason));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Select
          label="Wallet"
          value={walletId}
          options={free.map((w) => ({ value: w.id, label: w.name }))}
          onChange={set('walletId')}
        />
        <Select
          label="Strategy"
          value={draft.strategy}
          options={data.strategies.map((s) => ({ value: strategyKey(s), label: `${s.name} v${String(s.version)}` }))}
          onChange={(value) => {
            const next = data.strategies.find((s) => strategyKey(s) === value);
            if (next) setDraft(draftFor(next, walletId));
          }}
        />
        <Select
          label="Market"
          value={draft.market}
          options={strategy.markets.map((m) => ({ value: m, label: m }))}
          onChange={set('market')}
        />
        <Select
          label="Risk"
          value={draft.risk}
          options={['low', 'medium', 'high'].map((r) => ({ value: r, label: r }))}
          onChange={set('risk')}
        />
        <Select
          label="Sides"
          value={draft.sides}
          options={strategy.sides.map((s) => ({ value: s, label: s }))}
          onChange={set('sides')}
        />
        <Field
          label="Budget (USDC)"
          inputMode="decimal"
          value={draft.budget}
          hint={`${strategy.budget.min}–${strategy.budget.max}, simulated`}
          onChange={(event) => {
            set('budget')(event.target.value);
          }}
        />
      </div>
      {failure ? <Alert tone="error">{failure}</Alert> : null}
      <Button type="submit" busy={busy}>
        Start in paper
      </Button>
    </form>
  );
}

function positionLine(bot: BotView): string {
  const { position } = bot;
  if (position === null) return 'No position';
  const side = position.side === 'long' ? 'Long' : 'Short';
  const stop = position.stop === null ? '' : ` · stop ${formatPrice(position.stop)}`;
  return `${side} ${position.size} ${bot.params.market} at ${formatPrice(position.entryPrice)}, ${String(position.leverage)}x${stop}`;
}

function TradeTable({ trades }: Readonly<{ trades: readonly BotTradeView[] }>): JSX.Element {
  if (trades.length === 0) return <p className="text-xs text-zinc-500">No closed position yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs tabular-nums">
        <thead className="text-zinc-500">
          <tr>
            <th className="py-1 pr-3 font-medium">Closed</th>
            <th className="py-1 pr-3 font-medium">Side</th>
            <th className="py-1 pr-3 font-medium">Size</th>
            <th className="py-1 pr-3 font-medium">Entry</th>
            <th className="py-1 pr-3 font-medium">Exit</th>
            <th className="py-1 pr-3 font-medium">Reason</th>
            <th className="py-1 pr-3 font-medium">Fees</th>
            <th className="py-1 pr-3 font-medium">Funding</th>
            <th className="py-1 font-medium">Net</th>
          </tr>
        </thead>
        <tbody className="text-zinc-200">
          {trades.map((t) => (
            <tr key={`${t.openedAt}-${t.closedAt}`} className="border-t border-zinc-800">
              <td className="py-1 pr-3">{formatDateTime(t.closedAt)}</td>
              <td className="py-1 pr-3">{t.side}</td>
              <td className="py-1 pr-3">{t.size}</td>
              <td className="py-1 pr-3">{formatPrice(t.entryPrice)}</td>
              <td className="py-1 pr-3">{formatPrice(t.exitPrice)}</td>
              <td className="py-1 pr-3">{t.reason}</td>
              <td className="py-1 pr-3">{formatUsd(t.fees)}</td>
              <td className="py-1 pr-3">{formatUsd(t.funding)}</td>
              <td className="py-1">{formatUsd(t.net)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BotDetail({ tenantId, botId }: Readonly<{ tenantId: string; botId: string }>): JSX.Element {
  const fetcher = useCallback(() => api.bot(tenantId, botId), [tenantId, botId]);
  const { data, error } = useApiData(fetcher, cacheKey('bot', tenantId, botId));
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="mt-3 text-sm text-zinc-500">Loading…</p>;
  const points = data.curve.map((p) => ({ ts: p.at, value: p.equity }));
  return (
    <div className="mt-4 space-y-4">
      {points.length > 1 ? (
        <ValueChart points={points} busy={false} />
      ) : (
        <p className="text-xs text-zinc-500">The curve starts with the first hours.</p>
      )}
      <TradeTable trades={data.trades} />
      <ul className="space-y-1 text-xs">
        {data.events.map((e) => (
          <li key={`${e.at}-${e.kind}-${e.message}`} className="text-zinc-300">
            <span className="text-zinc-500">{formatDateTime(e.at)} · </span>
            {e.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

function BotRow({
  tenantId,
  bot,
  open,
  onToggle,
  onChanged,
}: Readonly<{ tenantId: string; bot: BotView; open: boolean; onToggle: () => void; onChanged: () => void }>) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const status = STATUS[bot.status];
  const stop = (): void => {
    if (!globalThis.confirm('Stop this bot for good? A paper position closes at the market price.')) return;
    setBusy(true);
    setFailure(null);
    api
      .stopBot(tenantId, bot.id)
      .then(onChanged)
      .catch((reason: unknown) => {
        setFailure(errorMessage(reason));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 space-y-1 text-sm">
          <p className="font-medium text-zinc-100">
            {bot.strategyName} v{bot.version} · {bot.params.market} · {bot.walletName}{' '}
            <Badge tone={status.tone}>{status.label}</Badge> <Badge>{bot.mode}</Badge>
          </p>
          <p className="text-xs text-zinc-500">
            budget {bot.params.budget} · risk {bot.params.risk} · {bot.params.sides} · started{' '}
            {formatAgo(bot.createdAt)}
            {bot.reason ? ` · ${bot.reason}` : ''}
          </p>
          <p className="text-xs text-zinc-300">{positionLine(bot)}</p>
          {failure ? <Alert tone="error">{failure}</Alert> : null}
        </div>
        <div className="flex gap-2">
          {bot.status === 'stopped' ? null : (
            <Button variant="danger" className="px-3 py-1.5 text-xs" busy={busy} onClick={stop}>
              Stop
            </Button>
          )}
          <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={onToggle}>
            {open ? 'Hide' : 'Details'}
          </Button>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <Stat label="Equity" value={bot.equity === null ? '—' : formatUsd(bot.equity)} />
        <Stat label="Result" value={bot.result === null ? '—' : formatUsd(bot.result)} />
        <Stat label="Trades" value={String(bot.trades)} />
      </div>
      {open ? <BotDetail tenantId={tenantId} botId={bot.id} /> : null}
    </li>
  );
}

/**
 * Bots in paper on the platform's own wallets (Agents 4-6, ADR 0044): the engine runs the strategy
 * on the real candles and fills its orders in simulated books at the live price, with the backtest's
 * costs. The users' Bots tab comes in 4-9.
 */
export function PaperBotsPanel(): JSX.Element | null {
  const { tenant } = useSession();
  const tenantId = tenant?.id;
  const fetcher = useCallback(() => (tenantId ? api.bots(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const { data, error, reload } = useApiData(fetcher, cacheKey('bots', tenantId));
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const timer = setInterval(() => {
      reload().catch(() => undefined);
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [reload]);
  if (tenantId === undefined) return null;
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const changed = (): void => {
    reload().catch(() => undefined);
  };
  return (
    <Card
      title="Paper bots"
      description="A strategy of the catalog on a managed wallet of this workspace, with simulated money: it decides on the real candles, its orders fill at the live price with the backtest's fees and slippage, its exits follow the live price, and it pays the funding Hyperliquid published. Nothing reaches the venue."
    >
      <StartForm tenantId={tenantId} data={data} onStarted={changed} />
      {data.bots.length > 0 ? (
        <ul className="mt-4 divide-y divide-zinc-800 border-t border-zinc-800">
          {data.bots.map((bot) => (
            <BotRow
              key={bot.id}
              tenantId={tenantId}
              bot={bot}
              open={open === bot.id}
              onToggle={() => {
                setOpen(open === bot.id ? null : bot.id);
              }}
              onChanged={changed}
            />
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
