'use client';

import type {
  OperatorCoinBasketsResponse,
  OperatorFundingTrialsResponse,
  OperatorPointsPlansResponse,
} from '@defigents/api-contract';
import { useRouter } from 'next/navigation';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Button } from '@/components/ui.tsx';
import { BASKET_GUIDE, BASKET_NAME, coinBasketHref } from '@/lib/coin-baskets.ts';
import { FUNDING_GUIDE, FUNDING_NAME, fundingTrialHref } from '@/lib/funding-trials.ts';
import { pointsPlanHref } from '@/lib/points-plans.ts';
import { StartBasket } from './start-basket.tsx';
import { StartFunding } from './start-funding.tsx';
import { StartPlan } from './start-plan.tsx';

const KINDS = ['income', 'basket', 'points', 'plan'] as const;
type Kind = (typeof KINDS)[number];

const ABOUT: Readonly<Record<Kind, { name: string; what: string }>> = {
  income: { name: FUNDING_NAME.income, what: FUNDING_GUIDE.income.what },
  basket: { name: BASKET_NAME, what: BASKET_GUIDE.what },
  points: { name: FUNDING_NAME.points, what: FUNDING_GUIDE.points.what },
  plan: {
    name: 'Points plan',
    what: 'Trades the volume you choose on the exchanges with a points campaign, every few days, as cheaply as it can.',
  },
};

export interface TrialForms {
  readonly funding: OperatorFundingTrialsResponse;
  readonly baskets: OperatorCoinBasketsResponse;
  readonly plans: OperatorPointsPlansResponse;
}

function KindChoice({
  kind,
  blocked,
  onPick,
}: Readonly<{ kind: Kind; /** Why it cannot start now. */ blocked: string | null; onPick: () => void }>): JSX.Element {
  const { name, what } = ABOUT[kind];
  return (
    <button
      type="button"
      disabled={blocked !== null}
      onClick={onPick}
      className="block w-full rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-left transition enabled:hover:border-zinc-600 disabled:cursor-not-allowed disabled:opacity-60"
    >
      <span className="block font-semibold text-zinc-100">{name}</span>
      <span className="mt-1 block text-sm text-zinc-400">{what}</span>
      {blocked === null ? null : <span className="mt-1 block text-xs text-amber-300">{blocked}</span>}
    </button>
  );
}

function StartForm({ kind, forms }: Readonly<{ kind: Kind; forms: TrialForms }>): JSX.Element {
  const router = useRouter();
  const opens = (href: (id: string) => string) => (id: string) => {
    router.push(href(id));
  };
  if (kind === 'basket') return <StartBasket data={forms.baskets} onStarted={opens(coinBasketHref)} />;
  if (kind === 'plan') return <StartPlan data={forms.plans} onStarted={opens(pointsPlanHref)} />;
  return <StartFunding objective={kind} data={forms.funding} onStarted={opens(fundingTrialHref)} />;
}

/** Starts a trial with simulated money: first which one, with what it does, then its form. */
export function NewTrial({ forms, onClose }: Readonly<{ forms: TrialForms; onClose: () => void }>): JSX.Element {
  const [kind, setKind] = useState<Kind | null>(null);
  // The rules are fixed: a second one at the same time would hold the same coins.
  const basketRuns = forms.baskets.baskets.some((b) => b.status !== 'stopped');
  return (
    <Sheet open title={kind === null ? 'New trial' : ABOUT[kind].name} onClose={onClose}>
      {kind === null ? (
        <>
          <p className="text-sm text-zinc-400">All of them use simulated money, on the real prices.</p>
          <div className="space-y-2">
            {KINDS.map((k) => (
              <KindChoice
                key={k}
                kind={k}
                blocked={k === 'basket' && basketRuns ? 'One is running: a second would hold the same coins.' : null}
                onPick={() => {
                  setKind(k);
                }}
              />
            ))}
          </div>
          <p className="text-xs text-zinc-500">For a trading strategy, open it in the list and start a bot there.</p>
        </>
      ) : (
        <>
          <Button
            variant="ghost"
            className="-ml-2 px-2 py-1 text-xs"
            onClick={() => {
              setKind(null);
            }}
          >
            ← All kinds
          </Button>
          <p className="text-sm text-zinc-400">{ABOUT[kind].what}</p>
          <StartForm kind={kind} forms={forms} />
        </>
      )}
    </Sheet>
  );
}
