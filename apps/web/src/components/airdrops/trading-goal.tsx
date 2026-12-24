'use client';

import type { PlanCampaign, TradingGoal } from '@defigents/api-contract';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState, type JSX } from 'react';
import { StartPlan } from '@/components/bots/start-plan.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Badge, Button } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { goalDraft, pointsPlanHref } from '@/lib/points-plans.ts';
import { askedByText, goalText, planFor, planProgress } from '@/lib/trading-goal.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

/** The paper plan of the campaign with what it did, or the form that starts one, already filled in. */
function CampaignPlan({ goal, campaign }: Readonly<{ goal: TradingGoal; campaign: PlanCampaign }>): JSX.Element | null {
  const router = useRouter();
  const { data, error } = useApiData(api.pointsPlans, cacheKey('points-plans'));
  const [starting, setStarting] = useState(false);
  const close = useCallback(() => {
    setStarting(false);
  }, []);
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (data === undefined) return null;
  const plan = planFor(campaign, data.plans);
  if (plan !== undefined) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge>Paper</Badge>
        <span>{planProgress(plan, campaign)}.</span>
        <Link href={pointsPlanHref(plan.id)} className="text-emerald-300 hover:underline">
          See the plan
        </Link>
      </p>
    );
  }
  return (
    <>
      <Button
        variant="secondary"
        className="px-3 py-1.5 text-xs"
        onClick={() => {
          setStarting(true);
        }}
      >
        Create plan
      </Button>
      <Sheet open={starting} title="New points plan" onClose={close}>
        <StartPlan
          data={data}
          initial={goalDraft(data, goal, campaign)}
          onStarted={(id) => {
            router.push(pointsPlanHref(id));
          }}
        />
      </Sheet>
    </>
  );
}

/**
 * The volume a trading task takes (Agents 6-2), told to everyone with who asks for it and, where no plan can
 * make it, why. The plans are the operator's alone (ADR 0047): the others see only what to trade.
 */
export function Goal({ goal, operator }: Readonly<{ goal: TradingGoal; operator: boolean }>): JSX.Element {
  return (
    <div className="mt-1 space-y-1.5 text-xs text-zinc-400">
      <p>
        <span className="text-zinc-300">{goalText(goal)}.</span> {askedByText(goal)}
      </p>
      {goal.noPlan === null ? null : <p>By hand: {goal.noPlan}</p>}
      {goal.campaign !== null && operator ? <CampaignPlan goal={goal} campaign={goal.campaign} /> : null}
    </div>
  );
}
