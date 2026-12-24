'use client';

import type { OperatorCoinBasketsResponse } from '@defigents/api-contract';
import { useState, type JSX, type SubmitEvent } from 'react';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { firstOrders } from '@/lib/coin-baskets.ts';
import { formatAmount } from '@/lib/format.ts';
import { useAction } from './use-action.ts';

/** A new paper trial of the funding between coins (Agents 7): its rules are fixed, only the capital is chosen. */
export function StartBasket({
  data,
  onStarted,
}: Readonly<{ data: OperatorCoinBasketsResponse; onStarted: (id: string) => void }>): JSX.Element {
  const [capital, setCapital] = useState('1000');
  const { busy, failure, act } = useAction();
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    act(async () => {
      const basket = await api.startCoinBasket({ capital: capital.trim() });
      onStarted(basket.id);
    });
  };
  const { min, max } = data.capital;
  return (
    <form onSubmit={submit} className="space-y-4">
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
      <p className="rounded-xl bg-zinc-900/60 p-3 text-xs text-zinc-400">
        <span className="font-medium text-zinc-200">{firstOrders(data.firstReviewAt)}</span> It puts 40% of the capital
        on each side and changes the coins every Monday. The rules are the ones of the simulation, so there is nothing
        else to choose.
      </p>
      {data.available ? null : <Alert tone="warning">The worker is not reachable: trials cannot run here.</Alert>}
      {failure === null ? null : <Alert tone="error">{failure}</Alert>}
      <Button type="submit" className="w-full" busy={busy} disabled={!data.available}>
        Start in paper
      </Button>
    </form>
  );
}
