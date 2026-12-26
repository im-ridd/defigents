'use client';

import type { AccountVenueSlug, BotMode, BotsResponse, BotStrategy } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX, type SubmitEvent } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Field, Toggle } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { withReauth } from '@/lib/passkeys.ts';
import {
  ALL_MARKETS,
  capWarning,
  liveTerms,
  marketChoices,
  modeNote,
  noWalletNote,
  riskNote,
  startDraft,
  venueChoices,
  venueFor,
  withMode,
  type StartDraft,
} from '@/lib/start-bot.ts';
import { strategyKey, type StartChoice } from '@/lib/strategies.ts';
import { PERP_VENUES } from '@/lib/venues.ts';
import { Choices, WIDE } from './choices.tsx';
import { Select } from './select.tsx';
import { useAction } from './use-action.ts';
import { WalletFunds } from './wallet-funds.tsx';

/** Why no wallet can take another bot of a mode. */
const MODE_LABEL: Readonly<Record<BotMode, string>> = { paper: 'Paper', live: 'Live' };
const RISK_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
] as const;
const SIDES_LABEL = { both: 'Both', long: 'Long only', short: 'Short only' } as const;

/** Why the strategy does not run live yet; null when it may. */
function paperNote({ modes, paperOnly }: BotStrategy): string | null {
  if (modes.includes('live')) return null;
  return paperOnly
    ? 'This draft runs only in paper: its results do not justify real money yet.'
    : 'This strategy is still in paper: move it to live, in Strategies, to trade real funds with it.';
}

/** What a live start puts at stake, and what its passkey allows (the mandate, Agents 4-7). */
function LiveTermsNote({
  strategy,
  draft,
  maxOrder,
}: Readonly<{ strategy: BotStrategy; draft: StartDraft; maxOrder: string }>): JSX.Element | null {
  const { limits } = strategy;
  const terms = liveTerms(limits, draft.risk, draft.budget);
  const cap = capWarning(limits, draft.risk, draft.budget, maxOrder);
  if (terms === null) return null;
  return (
    <>
      {cap === null ? null : <Alert tone="warning">{cap}</Alert>}
      <Alert tone="warning">
        <p className="font-semibold">This uses real money and you can lose it.</p>
        <p className="mt-1">
          The bot stops opening positions after losing {terms.dailyLoss} in a day or {terms.totalLoss} in all. In a fast
          market the loss can be larger.
        </p>
      </Alert>
      <div className="text-sm">
        <p className="font-semibold text-zinc-100">What your passkey allows</p>
        <p className="mt-1 text-zinc-400">
          {draft.market} orders up to {terms.largestOrder} each, within 50% of the price now, for 30 days. Closing a
          position is always allowed. While the bot runs, the wallet takes no manual orders; Close, TP / SL and Flatten
          pause it.
        </p>
      </div>
    </>
  );
}

/** The DEX the bot trades on; nothing to choose where only one allows the mode. */
function VenueChoice({
  venues,
  value,
  onChange,
}: Readonly<{
  venues: readonly AccountVenueSlug[];
  value: AccountVenueSlug;
  onChange: (venue: AccountVenueSlug) => void;
}>): JSX.Element | null {
  if (venues.length < 2) return null;
  return (
    <Toggle
      label="DEX"
      options={venues.map((slug) => ({ value: slug, label: PERP_VENUES[slug].name }))}
      value={value}
      onChange={onChange}
      className={WIDE}
    />
  );
}

/** A wallet with room for the bot; for a live one, with what it holds on the venue. */
function WalletChoice({
  tenantId,
  wallets,
  value,
  mode,
  venue,
  budget,
  none,
  onWallets,
  onChange,
}: Readonly<{
  tenantId: string;
  wallets: BotsResponse['wallets'];
  value: string;
  mode: BotMode;
  venue: AccountVenueSlug;
  budget: string;
  /** What to say when there is no wallet to choose. */
  none: string;
  onWallets: (() => void) | undefined;
  onChange: (walletId: string) => void;
}>): JSX.Element {
  if (wallets.length === 0) {
    return (
      <Alert tone="warning">
        {none}{' '}
        <Link href="/agents?tab=wallets" onClick={() => onWallets?.()} className="font-medium underline">
          Go to wallets
        </Link>
      </Alert>
    );
  }
  return (
    <div className="space-y-1.5">
      <Select
        label="Wallet"
        value={value}
        options={wallets.map((w) => ({ value: w.id, label: w.name }))}
        onChange={onChange}
      />
      {mode === 'live' ? (
        <WalletFunds
          key={`${venue}:${value}`}
          tenantId={tenantId}
          walletId={value}
          venue={PERP_VENUES[venue]}
          budget={budget}
        />
      ) : null}
    </div>
  );
}

interface FormProps {
  readonly tenantId: string;
  readonly data: BotsResponse;
  /** The strategy to start, and how to set it up. */
  readonly choice?: StartChoice | undefined;
  /** In the Lab: any strategy, and in paper every market at once. */
  readonly lab: boolean;
  /** Opens the wallets where the form is already in Agents, whose address alone does not change the tab. */
  readonly onWallets?: () => void;
  readonly onChanged: () => void;
  readonly onStarted: () => void;
}

function strategyOf(strategies: readonly BotStrategy[], key: string | undefined): BotStrategy | undefined {
  return strategies.find((s) => strategyKey(s) === key);
}

/** One bot per market chosen, one after the other: if one is refused, those before it run. */
async function startBots(tenantId: string, strategy: BotStrategy, draft: StartDraft): Promise<void> {
  const { venue, market, walletId, budget, risk, sides, mode } = draft;
  for (const one of market === ALL_MARKETS ? strategy.markets : [market]) {
    await api.startBot(tenantId, {
      walletId,
      venue,
      strategy: strategy.id,
      version: strategy.version,
      market: one,
      budget: budget.trim(),
      risk,
      sides,
      mode,
    });
  }
}

/**
 * Starts a bot on a managed wallet: in paper with simulated money, live with the passkey, after what
 * it puts at stake. What the strategy does not allow is not offered.
 */
function StartForm({ tenantId, data, choice, lab, onWallets, onChanged, onStarted }: FormProps): JSX.Element {
  const { strategies, wallets, maxOrderNotional: maxOrder } = data;
  const [draft, setDraft] = useState<StartDraft | null>(() => {
    const first = strategyOf(strategies, choice?.strategy);
    if (first !== undefined) return startDraft(first, maxOrder, choice);
    return strategies[0] === undefined || !lab ? null : startDraft(strategies[0], maxOrder);
  });
  const { busy, failure, act } = useAction();
  const strategy = strategyOf(strategies, draft?.strategy);
  if (draft === null || strategy === undefined) {
    return (
      <p className="text-sm text-zinc-500">
        {lab
          ? 'Strategies not published yet run only in your own workspace: switch to it to start a bot.'
          : 'This strategy cannot be started in this workspace.'}
      </p>
    );
  }
  const { mode } = draft;
  const venue = venueFor(data.venues, draft);
  const withRoom = wallets.filter((w) => w.free[mode]);
  const free = withRoom.filter((w) => w.venues.includes(venue));
  const walletId = free.some((w) => w.id === draft.walletId) ? draft.walletId : (free[0]?.id ?? '');
  const note = lab ? paperNote(strategy) : null;
  const set = (change: Partial<StartDraft>): void => {
    setDraft({ ...draft, ...change });
  };
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const start = () => startBots(tenantId, strategy, { ...draft, venue, walletId });
    act(async () => {
      try {
        await (mode === 'live' ? withReauth(start) : start());
        onStarted();
      } finally {
        onChanged();
      }
    });
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {lab ? (
        <Select
          label="Strategy"
          value={draft.strategy}
          options={strategies.map((s) => ({ value: strategyKey(s), label: `${s.name} v${String(s.version)}` }))}
          onChange={(value) => {
            const next = strategyOf(strategies, value);
            if (next) setDraft(startDraft(next, maxOrder, { mode, walletId }));
          }}
        />
      ) : null}
      <div className="space-y-1.5">
        {strategy.modes.length > 1 ? (
          <Toggle
            label="Money"
            options={strategy.modes.map((m) => ({ value: m, label: MODE_LABEL[m] }))}
            value={mode}
            onChange={(next) => {
              setDraft(withMode(draft, next, strategy, maxOrder));
            }}
            className={WIDE}
          />
        ) : null}
        <VenueChoice
          venues={venueChoices(data.venues, mode)}
          value={venue}
          onChange={(next) => {
            set({ venue: next });
          }}
        />
        <p className="text-xs text-zinc-500">{modeNote(mode, venue)}</p>
      </div>
      <WalletChoice
        tenantId={tenantId}
        wallets={free}
        value={walletId}
        mode={mode}
        venue={venue}
        budget={draft.budget}
        none={noWalletNote(mode, venue, withRoom.length > 0)}
        onWallets={onWallets}
        onChange={(value) => {
          set({ walletId: value });
        }}
      />
      <Choices
        label="Market"
        options={marketChoices(strategy, mode, lab)}
        value={draft.market}
        note={draft.market === ALL_MARKETS ? 'One bot for each market, each with the budget below.' : undefined}
        onChange={(market) => {
          set({ market });
        }}
      />
      <Field
        label="Budget (USDC)"
        inputMode="decimal"
        autoComplete="off"
        value={draft.budget}
        hint={`From ${strategy.budget.min} to ${strategy.budget.max}, ${mode === 'live' ? 'within what the wallet holds' : 'simulated'}.`}
        onChange={(event) => {
          set({ budget: event.target.value });
        }}
      />
      <Choices
        label="Risk"
        options={RISK_OPTIONS}
        value={draft.risk}
        note={riskNote(strategy.limits, draft.risk)}
        onChange={(risk) => {
          set({ risk });
        }}
      />
      <Choices
        label="Direction"
        options={strategy.sides.map((s) => ({ value: s, label: SIDES_LABEL[s] }))}
        value={draft.sides}
        onChange={(sides) => {
          set({ sides });
        }}
      />
      {note === null ? null : <p className="text-xs text-zinc-500">{note}</p>}
      {mode === 'live' ? <LiveTermsNote strategy={strategy} draft={draft} maxOrder={maxOrder} /> : null}
      {failure === null ? null : <Alert tone="error">{failure}</Alert>}
      <Button type="submit" className="w-full" busy={busy} disabled={free.length === 0}>
        {mode === 'live' ? 'Start live with passkey' : 'Start in paper'}
      </Button>
    </form>
  );
}

/** The form in its panel, named after the strategy it starts. */
export function StartSheet({
  open,
  onClose,
  ...form
}: Omit<FormProps, 'data'> &
  Readonly<{ data: BotsResponse | undefined; open: boolean; onClose: () => void }>): JSX.Element {
  const { data } = form;
  const name = strategyOf(data?.strategies ?? [], form.choice?.strategy)?.name;
  return (
    <Sheet
      open={open && data !== undefined}
      onClose={onClose}
      title={name === undefined || form.lab ? 'New bot' : `Start ${name}`}
    >
      {data === undefined ? null : <StartForm {...form} data={data} />}
    </Sheet>
  );
}
