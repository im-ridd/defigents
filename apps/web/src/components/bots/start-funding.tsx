'use client';

import type { FundingObjective, OperatorFundingTrialsResponse } from '@defigents/api-contract';
import { useState, type JSX, type SubmitEvent } from 'react';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatAmount } from '@/lib/format.ts';
import { OBJECTIVES, SUGGESTED_VENUES } from '@/lib/funding.ts';
import { Choices } from './choices.tsx';
import { useAction } from './use-action.ts';
import { VenueBoxes } from './venue-boxes.tsx';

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
      <VenueBoxes
        legend="Venues"
        venues={data.venues.map(({ id, points }) => ({ id, about: points ? 'Gives points' : 'No points' }))}
        chosen={venues}
        note="The capital is split in equal parts: money on a venue is margin only there."
        onChange={setVenues}
      />
      {data.available ? null : <Alert tone="warning">The worker is not reachable: trials cannot run here.</Alert>}
      {failure === null ? null : <Alert tone="error">{failure}</Alert>}
      <Button type="submit" className="w-full" busy={busy} disabled={!data.available || venues.length < 2}>
        Start in paper
      </Button>
    </form>
  );
}
