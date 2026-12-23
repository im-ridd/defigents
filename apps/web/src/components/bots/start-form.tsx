'use client';

import type { BacktestStrategy, BotMode, BotsResponse, BotStrategy } from '@defigents/api-contract';
import { useState, type JSX, type SubmitEvent } from 'react';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import type { StartChoice } from '@/lib/strategies.ts';
import { Select, strategyKey } from './select.tsx';

/** Why no wallet can take another bot of a mode. */
const NO_ROOM: Readonly<Record<BotMode, string>> = {
  paper: 'No managed wallet has room for another paper bot: stop one, or add a wallet in Agents.',
  live: 'Every managed wallet runs a live bot: stop one, or add a wallet in Agents.',
};

const MODES = { paper: { value: 'paper', label: 'Paper' }, live: { value: 'live', label: 'Live' } } as const;

/** The market choice that starts one paper bot on each of the strategy's markets. */
const ALL_MARKETS = 'all';

function marketsOf(strategy: BacktestStrategy, mode: BotMode): { value: string; label: string }[] {
  const each = strategy.markets.map((m) => ({ value: m, label: m }));
  if (mode === 'live' || each.length < 2) return each;
  return [...each, { value: ALL_MARKETS, label: `All (${strategy.markets.join(', ')})` }];
}

function budgetNote(mode: BotMode, market: string): string {
  if (mode === 'live') return 'from the wallet';
  return market === ALL_MARKETS ? 'simulated, for each bot' : 'simulated';
}

interface Draft {
  readonly walletId: string;
  readonly strategy: string;
  readonly market: string;
  readonly budget: string;
  readonly risk: string;
  readonly sides: string;
  readonly mode: BotMode;
}

function draftFor(strategy: BotStrategy, walletId: string, mode: BotMode = 'paper'): Draft {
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

/** The first draft of the form: the strategy asked for, set up as asked where it allows it. */
function firstDraft(strategies: readonly BotStrategy[], choice: StartChoice | undefined): Draft | null {
  const asked = strategies.find((s) => strategyKey(s) === choice?.strategy);
  const strategy = asked ?? strategies[0];
  if (strategy === undefined) return null;
  const draft = draftFor(strategy, choice?.walletId ?? '', choice?.mode);
  if (asked === undefined || choice === undefined) return draft;
  const sides = strategy.sides.find((s) => s === choice.sides);
  return {
    ...draft,
    market: choice.market ?? draft.market,
    budget: choice.budget ?? draft.budget,
    risk: choice.risk ?? draft.risk,
    sides: sides ?? draft.sides,
  };
}

/** Why the strategy does not run live yet; null when it may. */
function paperNote({ modes, paperOnly }: BotStrategy): string | null {
  if (modes.includes('live')) return null;
  return paperOnly
    ? 'This draft runs only in paper: its results do not justify real money yet.'
    : 'This strategy is still in paper: move it to live, in Strategies, to trade real funds with it.';
}

/**
 * Starts a bot on a managed wallet: in paper on one market or on all of the strategy's at once, one
 * bot each; live with the passkey, on one.
 */
export function StartForm({
  tenantId,
  data,
  choice,
  onChanged,
  onStarted,
}: Readonly<{
  tenantId: string;
  data: BotsResponse;
  /** What was picked before opening the form. */
  choice?: StartChoice | undefined;
  onChanged: () => void;
  onStarted: () => void;
}>): JSX.Element {
  const [draft, setDraft] = useState<Draft | null>(() => firstDraft(data.strategies, choice));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (draft === null) {
    return (
      <p className="text-sm text-zinc-500">
        Strategies not published yet run only in your own workspace: switch to it to start a bot.
      </p>
    );
  }
  const strategy = data.strategies.find((s) => strategyKey(s) === draft.strategy) ?? data.strategies[0];
  if (strategy === undefined) return <p className="text-sm text-zinc-500">The catalog has no strategy yet.</p>;
  const mode = strategy.modes.includes(draft.mode) ? draft.mode : 'paper';
  const note = paperNote(strategy);
  const free = data.wallets.filter((w) => w.free[mode]);
  const walletId = free.some((w) => w.id === draft.walletId) ? draft.walletId : (free[0]?.id ?? '');
  const markets = marketsOf(strategy, mode);
  const market = markets.some((m) => m.value === draft.market) ? draft.market : (strategy.markets[0] ?? '');
  const set = (field: keyof Draft) => (value: string) => {
    setDraft({ ...draft, [field]: value });
  };
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    const chosen = market === ALL_MARKETS ? strategy.markets : [market];
    const start = async (): Promise<void> => {
      // One after the other: if one is refused, the ones before it run and the list shows them.
      for (const one of chosen) {
        await api.startBot(tenantId, {
          walletId,
          strategy: strategy.id,
          version: strategy.version,
          market: one,
          budget: draft.budget,
          risk: draft.risk as BacktestStrategy['risk'],
          sides: draft.sides as BacktestStrategy['defaultSides'],
          mode,
        });
      }
    };
    (mode === 'live' ? withReauth(start) : start())
      .then(onStarted)
      .catch((reason: unknown) => {
        setFailure(errorMessage(reason));
      })
      .finally(() => {
        setBusy(false);
        onChanged();
      });
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-zinc-400">{strategy.summary}</p>
      <div className="grid grid-cols-2 gap-3">
        <Select
          label="Mode"
          value={mode}
          options={strategy.modes.map((m) => MODES[m])}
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
        <Select label="Market" value={market} options={markets} onChange={set('market')} />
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
          hint={`${strategy.budget.min}–${strategy.budget.max}, ${budgetNote(mode, market)}`}
          onChange={(event) => {
            set('budget')(event.target.value);
          }}
        />
      </div>
      {note === null ? null : <p className="text-xs text-zinc-500">{note}</p>}
      {free.length === 0 ? <Alert tone="warning">{NO_ROOM[mode]}</Alert> : null}
      {mode === 'live' ? (
        <Alert tone="warning">
          A live bot trades this wallet on Hyperliquid with real funds. Its mandate, confirmed with your passkey, lets
          it open orders on this market within ±50% of the price now, for 30 days; its exits always go. While it runs,
          the wallet takes no manual orders; Close, Protect and Flatten pause it.
        </Alert>
      ) : null}
      {failure ? <Alert tone="error">{failure}</Alert> : null}
      <Button type="submit" className="w-full" busy={busy} disabled={free.length === 0}>
        {mode === 'live' ? 'Start live' : 'Start in paper'}
      </Button>
    </form>
  );
}
