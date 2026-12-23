'use client';

import type { FundingObjective, OperatorFundingTrialsResponse } from '@defigents/api-contract';
import { useState, type JSX, type SubmitEvent } from 'react';
import { Alert, Button, cn, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatAmount } from '@/lib/format.ts';
import { OBJECTIVES, SUGGESTED_VENUES } from '@/lib/funding.ts';
import { venueName } from '@/lib/market.ts';
import { Choices } from './choices.tsx';
import { useAction } from './use-action.ts';

function VenueChoice({
  venues,
  chosen,
  onChange,
}: Readonly<{
  venues: OperatorFundingTrialsResponse['venues'];
  chosen: readonly string[];
  onChange: (venues: string[]) => void;
}>): JSX.Element {
  return (
    <fieldset className="space-y-1.5 text-sm">
      <legend className="font-medium text-zinc-200">Venues</legend>
      <div className="grid grid-cols-2 gap-2">
        {venues.map(({ id, points }) => {
          const checked = chosen.includes(id);
          return (
            <label
              key={id}
              className={cn(
                'flex cursor-pointer items-center gap-2.5 rounded-xl border bg-zinc-900/60 p-3',
                checked ? 'border-emerald-400' : 'border-zinc-700',
              )}
            >
              <input
                type="checkbox"
                checked={checked}
                className="size-4 shrink-0 accent-emerald-500"
                onChange={() => {
                  onChange(checked ? chosen.filter((v) => v !== id) : [...chosen, id]);
                }}
              />
              <span className="min-w-0">
                <span className="block font-medium text-zinc-100">{venueName(id)}</span>
                <span className="block text-xs text-zinc-500">{points ? 'Gives points' : 'No points'}</span>
              </span>
            </label>
          );
        })}
      </div>
      <p className="text-xs text-zinc-500">
        The capital is split in equal parts: money on a venue is margin only there.
      </p>
    </fieldset>
  );
}

/** A new paper trial of the funding between venues (Agents 5-1): what for, how much and where. */
export function StartFunding({
  data,
  onStarted,
}: Readonly<{ data: OperatorFundingTrialsResponse; onStarted: (id: string) => void }>): JSX.Element {
  const [objective, setObjective] = useState<FundingObjective>('income');
  const [capital, setCapital] = useState('1000');
  const [venues, setVenues] = useState<readonly string[]>(SUGGESTED_VENUES.income);
  const { busy, failure, act } = useAction();
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    act(async () => {
      const trial = await api.startFundingTrial({ objective, capital: capital.trim(), venues: [...venues] });
      onStarted(trial.id);
    });
  };
  const { min, max } = data.capital;
  return (
    <form onSubmit={submit} className="space-y-4">
      <Choices
        label="Objective"
        options={(['income', 'points'] as const).map((value) => ({ value, label: OBJECTIVES[value].label }))}
        value={objective}
        note={OBJECTIVES[objective].note}
        onChange={(next) => {
          setObjective(next);
          setVenues(SUGGESTED_VENUES[next]);
        }}
      />
      <Field
        label="Capital (USDC)"
        inputMode="decimal"
        autoComplete="off"
        value={capital}
        hint={`From ${formatAmount(String(min))} to ${formatAmount(String(max))}, simulated.`}
        onChange={(event) => {
          setCapital(event.target.value);
        }}
      />
      <VenueChoice venues={data.venues} chosen={venues} onChange={setVenues} />
      {data.available ? null : <Alert tone="warning">The worker is not reachable: trials cannot run here.</Alert>}
      {failure === null ? null : <Alert tone="error">{failure}</Alert>}
      <Button type="submit" className="w-full" busy={busy} disabled={!data.available || venues.length < 2}>
        Start in paper
      </Button>
    </form>
  );
}
