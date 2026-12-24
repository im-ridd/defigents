'use client';

import type { OperatorPointsPlansResponse } from '@defigents/api-contract';
import { useState, type JSX, type SubmitEvent } from 'react';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatPrice, formatUsd } from '@/lib/format.ts';
import { percentFormat } from '@/lib/pnl.ts';
import { planBody, planDraft, planEstimate, type PlanDraft } from '@/lib/points-plans.ts';
import { count } from '@/lib/trials.ts';
import { useAction } from './use-action.ts';
import { VenueBoxes } from './venue-boxes.tsx';

/** What an order costs on each venue. */
const withFees = (venues: OperatorPointsPlansResponse['campaigns']): { id: string; about: string }[] =>
  venues.map(({ id, takerFee }) => {
    const fee = Number(takerFee) * 100;
    return { id, about: fee === 0 ? 'No fees' : `${percentFormat(3).format(fee)}% of fees` };
  });

/** What the plan comes to before it starts: the money it needs, and the least its fees can be. */
function Estimate({
  draft,
  data,
}: Readonly<{ draft: PlanDraft; data: OperatorPointsPlansResponse }>): JSX.Element | null {
  const estimate = planEstimate(draft, data);
  if (estimate === null) return null;
  const { rounds, volume, fees, money } = estimate;
  const least = formatUsd(String(fees));
  const each = draft.campaigns.length > 1 ? ' on each campaign' : '';
  return (
    <div className="space-y-2">
      <p className="rounded-xl bg-zinc-900/60 p-3 text-xs text-zinc-400">
        <span className="font-medium text-zinc-200">
          {count(rounds, 'round')}, {formatPrice(String(volume))} of volume{each}.
        </span>{' '}
        It works with up to {formatPrice(String(money))} at {String(data.leverage)}x leverage, all simulated. The fees
        take at least {least}; the prices of the order books add something to them, the funding received takes something
        off.
      </p>
      {fees > Number(draft.maxCost) ? (
        <Alert tone="warning">
          The fees alone come to {least}: with this maximum it leaves out part of the volume, unless the funding makes
          up for them.
        </Alert>
      ) : null}
    </div>
  );
}

/** A new paper points plan (Agents 6): which campaigns, how much volume, how often, until when and for how much. */
export function StartPlan({
  data,
  initial,
  onStarted,
}: Readonly<{
  data: OperatorPointsPlansResponse;
  /** What the form starts from; by default every campaign without a plan. */
  initial?: PlanDraft;
  onStarted: (id: string) => void;
}>): JSX.Element {
  const [draft, setDraft] = useState<PlanDraft>(() => initial ?? planDraft(data));
  const { busy, failure, act } = useAction();
  const set = (change: Partial<PlanDraft>): void => {
    setDraft((before) => ({ ...before, ...change }));
  };
  const written = (field: 'volume' | 'everyDays' | 'until' | 'maxCost') => ({
    value: draft[field],
    onChange: (event: { target: { value: string } }) => {
      set({ [field]: event.target.value });
    },
  });
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    act(async () => {
      const plan = await api.startPointsPlan(planBody(draft));
      onStarted(plan.id);
    });
  };
  const { min, max } = data.volume;
  return (
    <form onSubmit={submit} className="space-y-4">
      <VenueBoxes
        legend="Campaigns"
        venues={withFees(data.campaigns)}
        chosen={draft.campaigns}
        note="Each one gets its own volume. Two of them can also be the opposite side of each other."
        onChange={(campaigns) => {
          set({ campaigns });
        }}
      />
      <VenueBoxes
        legend="Opposite positions on"
        venues={withFees(data.opposites)}
        chosen={draft.opposites}
        note="At every round it compares them, coin by coin, and uses the one that costs the least."
        onChange={(opposites) => {
          set({ opposites });
        }}
      />
      <div className="grid grid-cols-2 gap-3">
        <Field
          label={draft.campaigns.length > 1 ? 'Volume a round on each (USD)' : 'Volume a round (USD)'}
          inputMode="decimal"
          autoComplete="off"
          hint={`From ${formatPrice(String(min))} to ${formatPrice(String(max))}`}
          {...written('volume')}
        />
        <Field
          label="A round every (days)"
          inputMode="numeric"
          autoComplete="off"
          hint={`From ${String(data.everyDays.min)} to ${String(data.everyDays.max)}`}
          {...written('everyDays')}
        />
        <Field label="Last day" type="date" hint="Then it closes everything" {...written('until')} />
        <Field
          label="Maximum cost (USDC)"
          inputMode="decimal"
          autoComplete="off"
          hint="In all: it stops when it gets there"
          {...written('maxCost')}
        />
      </div>
      <Estimate draft={draft} data={data} />
      {data.available ? null : <Alert tone="warning">The worker is not reachable: plans cannot run here.</Alert>}
      {failure === null ? null : <Alert tone="error">{failure}</Alert>}
      <Button type="submit" className="w-full" busy={busy} disabled={!data.available}>
        Start in paper
      </Button>
    </form>
  );
}
