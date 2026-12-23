'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useContext, useState, type JSX, type ReactNode } from 'react';
import { SectionShown } from '@/components/section-shown.ts';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Fold, SectionTitle } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { fundingTrialHref, fundingTrialOf, ordersTrial, strategyTrial, type Trial } from '@/lib/trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { StartFunding } from './start-funding.tsx';
import { TrialList } from './trial-parts.tsx';

const POLL_MS = 30_000;

function Group({
  title,
  hint,
  trials,
  action,
}: Readonly<{ title: string; hint: string; trials: readonly Trial[] | null; action?: ReactNode }>): JSX.Element {
  let list = <p className="text-sm text-zinc-500">Loading…</p>;
  if (trials !== null) {
    list = trials.length > 0 ? <TrialList trials={trials} /> : <p className="text-sm text-zinc-500">None now.</p>;
  }
  return (
    <section>
      <SectionTitle title={title} hint={hint} actions={action} />
      {list}
    </section>
  );
}

const running = (trials: readonly Trial[] | null): readonly Trial[] | null =>
  trials?.filter((t) => !t.finished) ?? null;

/**
 * The Lab tab of Agents: everything the platform's own account is trying out before any real money (ADR 0044,
 * 0045), in one list told in one way. Each trial opens its page, with its bots and its figures.
 */
export function Lab({ tenantId }: Readonly<{ tenantId: string }>): JSX.Element {
  const router = useRouter();
  const loadBots = useCallback(() => api.bots(tenantId), [tenantId]);
  const bots = useApiData(loadBots, cacheKey('bots', tenantId));
  const strategies = useApiData(api.operatorStrategies, cacheKey('operator-strategies'));
  const funding = useApiData(api.fundingTrials, cacheKey('funding-trials'));
  const orders = useApiData(api.fundingOrders, cacheKey('funding-orders'));
  const [starting, setStarting] = useState(false);
  const reloadBots = bots.reload;
  const reloadStrategies = strategies.reload;
  const reloadFunding = funding.reload;
  const reloadOrders = orders.reload;
  const reload = useCallback(
    () => Promise.all([reloadBots(), reloadStrategies(), reloadFunding(), reloadOrders()]),
    [reloadBots, reloadStrategies, reloadFunding, reloadOrders],
  );
  usePoll(reload, POLL_MS, useContext(SectionShown));
  const failure = [bots, strategies, funding, orders].find((d) => d.error !== undefined)?.error;
  const botList = bots.data?.bots;
  const strategyTrials =
    strategies.data === undefined || botList === undefined
      ? null
      : strategies.data.strategies.map((s) => strategyTrial(s, botList));
  const fundingTrials =
    funding.data === undefined || orders.data === undefined
      ? null
      : [
          ...funding.data.trials.map(fundingTrialOf),
          ...(funding.data.trials.length > 0 ? [ordersTrial(orders.data)] : []),
        ];
  const finished = [...(strategyTrials ?? []), ...(fundingTrials ?? [])].filter((t) => t.finished);
  return (
    <div className="space-y-6">
      <p className="text-sm text-zinc-400">
        What we are trying out before using real money, and how far each trial is from an answer. Only you see it.
      </p>
      {failure === undefined ? null : <Alert tone="error">{errorMessage(failure)}</Alert>}
      <Group
        title="Strategies"
        hint="Bots that buy and sell by a rule, on the real market with simulated money."
        trials={running(strategyTrials)}
      />
      <Group
        title="Funding between exchanges"
        hint="Two opposite positions that cancel the price and keep the difference in funding, simulated."
        trials={running(fundingTrials)}
        action={
          <Button
            variant="secondary"
            className="px-3 py-1.5 text-xs"
            disabled={funding.data === undefined}
            onClick={() => {
              setStarting(true);
            }}
          >
            New trial
          </Button>
        }
      />
      {finished.length === 0 ? null : (
        <Fold title={`Finished (${String(finished.length)})`}>
          <TrialList trials={finished} />
        </Fold>
      )}
      <Sheet
        open={starting && funding.data !== undefined}
        title="New funding trial"
        onClose={() => {
          setStarting(false);
        }}
      >
        {funding.data === undefined ? null : (
          <StartFunding
            data={funding.data}
            onStarted={(id) => {
              router.push(fundingTrialHref(id));
            }}
          />
        )}
      </Sheet>
    </div>
  );
}
