'use client';

import type {
  BacktestStrategy,
  BotMode,
  BotStatus,
  BotTradeView,
  BotView,
  BotsResponse,
} from '@defigents/api-contract';
import { useCallback, useEffect, useState, type JSX, type SubmitEvent } from 'react';
import { Alert, Badge, Button, Card, Field, Stat } from '@/components/ui.tsx';
import { ValueChart } from '@/components/value-chart.tsx';
import { api } from '@/lib/api.ts';
import { formatAgo, formatDateTime, formatPrice, formatUsd } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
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

const MODES = { paper: { value: 'paper', label: 'Paper' }, live: { value: 'live', label: 'Live' } } as const;

/** Why no wallet can take another bot of a mode. */
const NO_ROOM: Readonly<Record<BotMode, string>> = {
  paper: 'No managed wallet has room for another paper bot: stop one, or add a wallet in Agents.',
  live: 'Every managed wallet runs a live bot: stop one, or add a wallet in Agents.',
};

interface Draft {
  readonly walletId: string;
  readonly strategy: string;
  readonly market: string;
  readonly budget: string;
  readonly risk: string;
  readonly sides: string;
  readonly mode: BotMode;
}

function draftFor(strategy: BacktestStrategy, walletId: string, mode: BotMode = 'paper'): Draft {
  return {
    mode,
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
  const [first] = data.strategies;
  const [draft, setDraft] = useState<Draft | null>(first ? draftFor(first, '') : null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (draft === null) {
    return (
      <p className="text-sm text-zinc-500">
        The draft strategies run only in your own workspace: switch to it to start a bot.
      </p>
    );
  }
  const strategy = data.strategies.find((s) => strategyKey(s) === draft.strategy) ?? first;
  if (strategy === undefined) return <p className="text-sm text-zinc-500">The catalog has no strategy yet.</p>;
  const mode = strategy.paperOnly ? 'paper' : draft.mode;
  const free = data.wallets.filter((w) => w.free[mode]);
  const walletId = free.some((w) => w.id === draft.walletId) ? draft.walletId : (free[0]?.id ?? '');
  const set = (field: keyof Draft) => (value: string) => {
    setDraft({ ...draft, [field]: value });
  };
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    const start = () =>
      api.startBot(tenantId, {
        walletId,
        strategy: strategy.id,
        version: strategy.version,
        market: draft.market,
        budget: draft.budget,
        risk: draft.risk as BacktestStrategy['risk'],
        sides: draft.sides as BacktestStrategy['defaultSides'],
        mode,
      });
    (mode === 'live' ? withReauth(start) : start())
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
          label="Mode"
          value={mode}
          options={strategy.paperOnly ? [MODES.paper] : [MODES.paper, MODES.live]}
          onChange={(value) => {
            setDraft({ ...draft, mode: value === 'live' ? 'live' : 'paper' });
          }}
        />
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
            if (next) setDraft(draftFor(next, walletId, mode));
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
          hint={`${strategy.budget.min}–${strategy.budget.max}, ${mode === 'live' ? 'from the wallet' : 'simulated'}`}
          onChange={(event) => {
            set('budget')(event.target.value);
          }}
        />
      </div>
      {strategy.paperOnly ? (
        <p className="text-xs text-zinc-500">
          This draft runs only in paper: its results do not justify real money yet.
        </p>
      ) : null}
      {free.length === 0 ? <Alert tone="warning">{NO_ROOM[mode]}</Alert> : null}
      {mode === 'live' ? (
        <Alert tone="warning">
          A live bot trades this wallet on Hyperliquid with real funds. Its mandate, confirmed with your passkey, lets
          it open orders on this market within ±50% of the price now, for 30 days; its exits always go. While it runs,
          the wallet takes no manual orders; Close, Protect and Flatten pause it.
        </Alert>
      ) : null}
      {failure ? <Alert tone="error">{failure}</Alert> : null}
      <Button type="submit" busy={busy} disabled={free.length === 0}>
        {mode === 'live' ? 'Start live' : 'Start in paper'}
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

/** Asks how a live bot stops: its position closed at the market, or left with its exits. */
function stopChoice(bot: BotView): { closePosition: boolean } | null {
  if (bot.mode === 'paper') {
    return globalThis.confirm('Stop this bot for good? A paper position closes at the market price.')
      ? { closePosition: true }
      : null;
  }
  if (!globalThis.confirm('Stop this live bot for good? Its mandate is revoked.')) return null;
  return {
    closePosition: globalThis.confirm(
      'Close its position at the market now? OK closes it; Cancel leaves it open with its exits.',
    ),
  };
}

function BotActions({
  tenantId,
  bot,
  busy,
  act,
}: Readonly<{ tenantId: string; bot: BotView; busy: boolean; act: (action: () => Promise<unknown>) => void }>) {
  if (bot.status === 'stopped') return null;
  const live = bot.mode === 'live';
  const small = 'px-3 py-1.5 text-xs';
  const resume = () => api.resumeBot(tenantId, bot.id);
  return (
    <>
      {bot.status === 'running' ? (
        <Button
          variant="secondary"
          className={small}
          busy={busy}
          onClick={() => {
            act(() => api.pauseBot(tenantId, bot.id));
          }}
        >
          Pause
        </Button>
      ) : (
        <Button
          variant="secondary"
          className={small}
          busy={busy}
          onClick={() => {
            act(live ? () => withReauth(resume) : resume);
          }}
        >
          Resume
        </Button>
      )}
      {live ? (
        <Button
          variant="secondary"
          className={small}
          busy={busy}
          onClick={() => {
            act(() => withReauth(() => api.renewBot(tenantId, bot.id)));
          }}
        >
          Renew mandate
        </Button>
      ) : null}
      <Button
        variant="danger"
        className={small}
        busy={busy}
        onClick={() => {
          const choice = stopChoice(bot);
          if (choice !== null) act(() => api.stopBot(tenantId, bot.id, choice.closePosition));
        }}
      >
        Stop
      </Button>
    </>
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
  const mandate = mandateLine(bot);
  const act = (action: () => Promise<unknown>): void => {
    setBusy(true);
    setFailure(null);
    action()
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
          {mandate === null ? null : <p className="text-xs text-zinc-500">{mandate}</p>}
          {failure ? <Alert tone="error">{failure}</Alert> : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <BotActions tenantId={tenantId} bot={bot} busy={busy} act={act} />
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
 * Bots on the platform's own wallets (Agents 4-6, 4-7, ADR 0044): in paper the engine runs the
 * strategy on the real candles and fills its orders in simulated books at the live price, with the
 * backtest's costs; live it trades the wallet on Hyperliquid within its mandate. The users' Bots tab
 * comes in 4-9.
 */
export function BotsPanel(): JSX.Element | null {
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
      title="Bots"
      description="A strategy of the catalog on a managed wallet of this workspace. In paper, with simulated money: it decides on the real candles, its orders fill at the live price with the backtest's fees and slippage, and nothing reaches the venue. Live, it trades the wallet on Hyperliquid through the engine, within its mandate and the platform's caps."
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
