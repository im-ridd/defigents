'use client';

import { useCallback, useContext, useState, type JSX } from 'react';
import { EyeTestRow } from '@/components/eye-test/lab-section.tsx';
import { SectionShown } from '@/components/section-shown.ts';
import { TradeIdeasRow } from '@/components/trade-ideas/lab-section.tsx';
import { Alert, Button, Empty, Fold, Folds, Section, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { coinBasketOf } from '@/lib/coin-baskets.ts';
import { formatDay, signedUsd } from '@/lib/format.ts';
import { fundingTrialOf, ordersTrial } from '@/lib/funding-trials.ts';
import { ichimokuOf } from '@/lib/ichimoku.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { tone } from '@/lib/pnl.ts';
import { pointsPlanOf } from '@/lib/points-plans.ts';
import { btcSwingsLine, strategyTrial } from '@/lib/strategy-trials.ts';
import { swapTrial } from '@/lib/swap-comparison.ts';
import { count, labSummary, trialsOf, type Trial, type TrialGroup } from '@/lib/trials.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { FigureRow } from './back-page.tsx';
import { CallPanel, CallRow } from './call-row.tsx';
import { NewTrial, type TrialForms } from './new-trial.tsx';
import { FinishedTrials, TrialTable } from './trial-parts.tsx';

const POLL_MS = 30_000;

interface GroupText {
  readonly group: TrialGroup;
  readonly title: string;
  readonly hint: string;
}

/** What there is to follow day by day. */
const GROUPS: readonly GroupText[] = [
  { group: 'trading', title: 'Trading', hint: 'Bots that buy and sell by a rule, to gain from the price.' },
  {
    group: 'funding',
    title: 'Funding',
    hint: 'Earning what traders pay each other to keep a position open, whatever the price does.',
  },
];
/** Folded under the others. */
const FOLDED: readonly GroupText[] = [
  { group: 'points', title: 'Airdrop points', hint: 'Trading to earn points for an airdrop, at the least cost.' },
  { group: 'swaps', title: 'Swaps', hint: 'What each way to swap for a user would cost them, and leave us.' },
];

interface LabData {
  /** Of what was read so far. */
  readonly trials: readonly Trial[];
  /** Something was not read yet, and may still come. */
  readonly loading: boolean;
  readonly failure: unknown;
  /** Whether Bitcoin is calm, in a line; null while it is not known. */
  readonly btc: string | null;
  /** Null until all that a new trial needs is there. */
  readonly forms: TrialForms | null;
}

/** What a new trial needs, once it was all read. */
const formsOf = (
  funding: TrialForms['funding'] | undefined,
  baskets: TrialForms['baskets'] | undefined,
  plans: TrialForms['plans'] | undefined,
  ichimoku: TrialForms['ichimoku'] | undefined,
): TrialForms | null =>
  funding === undefined || baskets === undefined || plans === undefined || ichimoku === undefined
    ? null
    : { funding, baskets, plans, ichimoku };

/** Everything the platform's own account has on trial, read again every half minute while it shows. */
function useLab(tenantId: string): LabData {
  const loadBots = useCallback(() => api.bots(tenantId), [tenantId]);
  const bots = useApiData(loadBots, cacheKey('bots', tenantId));
  const strategies = useApiData(api.operatorStrategies, cacheKey('operator-strategies'));
  const funding = useApiData(api.fundingTrials, cacheKey('funding-trials'));
  const orders = useApiData(api.fundingOrders, cacheKey('funding-orders'));
  const plans = useApiData(api.pointsPlans, cacheKey('points-plans'));
  const baskets = useApiData(api.coinBaskets, cacheKey('coin-baskets'));
  const ichimoku = useApiData(api.ichimoku, cacheKey('ichimoku'));
  const swaps = useApiData(api.swapComparison, cacheKey('swap-comparison'));
  const reloadBots = bots.reload;
  const reloadStrategies = strategies.reload;
  const reloadFunding = funding.reload;
  const reloadOrders = orders.reload;
  const reloadPlans = plans.reload;
  const reloadBaskets = baskets.reload;
  const reloadIchimoku = ichimoku.reload;
  const reloadSwaps = swaps.reload;
  const reload = useCallback(
    () =>
      Promise.all([
        reloadBots(),
        reloadStrategies(),
        reloadFunding(),
        reloadOrders(),
        reloadPlans(),
        reloadBaskets(),
        reloadIchimoku(),
        reloadSwaps(),
      ]),
    [
      reloadBots,
      reloadStrategies,
      reloadFunding,
      reloadOrders,
      reloadPlans,
      reloadBaskets,
      reloadIchimoku,
      reloadSwaps,
    ],
  );
  usePoll(reload, POLL_MS, useContext(SectionShown));
  const sources = [bots, strategies, funding, orders, plans, baskets, ichimoku, swaps];
  const ownBots = bots.data?.bots;
  const btc = bots.data?.btcSwings ?? null;
  const swapWays = swaps.data === undefined ? undefined : swapTrial(swaps.data);
  const fundingTrials = funding.data?.trials ?? [];
  return {
    trials: [
      ...(ownBots === undefined ? [] : (strategies.data?.strategies ?? []).map((s) => strategyTrial(s, ownBots))),
      ...fundingTrials.map((t) => fundingTrialOf(t)),
      // They are tried on the pairs of the funding trials.
      ...(orders.data === undefined || fundingTrials.length === 0 ? [] : [ordersTrial(orders.data)]),
      ...(baskets.data?.baskets ?? []).map((b) => coinBasketOf(b)),
      ...(ichimoku.data?.trials ?? []).map((t) => ichimokuOf(t)),
      ...(plans.data?.plans ?? []).map((p) => pointsPlanOf(p)),
      ...(swapWays === undefined ? [] : [swapWays]),
    ],
    loading: sources.some((s) => s.data === undefined && s.error === undefined),
    failure: sources.find((s) => s.error !== undefined)?.error,
    btc: btc === null ? null : btcSwingsLine(btc),
    forms: formsOf(funding.data, baskets.data, plans.data, ichimoku.data),
  };
}

const dayOf = (at: number): string => formatDay(new Date(at).toISOString());

/** How many trials run, what they made together, what comes next and when the first one tells. */
function Summary({ trials }: Readonly<{ trials: readonly Trial[] }>): JSX.Element {
  const { running, realFunds, money, next, answer } = labSummary(trials);
  return (
    <FigureRow>
      <Stat
        bare
        label="Result so far"
        value={money === null ? '—' : <span className={tone(money.value)}>{signedUsd(money.value)}</span>}
        hint={
          money === null
            ? 'No trial traded yet'
            : `Simulated money: ${String(money.inProfit)} in profit, ${String(money.inLoss)} in loss`
        }
      />
      <Stat
        bare
        label="Running"
        value={count(running, 'trial')}
        hint={realFunds === 0 ? 'All with simulated money' : `${String(realFunds)} with real funds`}
      />
      <Stat bare label="Next step" value={next === null ? '—' : dayOf(next.at)} hint={next?.text ?? 'No date yet'} />
      <Stat
        bare
        label="First answer"
        value={answer === null ? '—' : dayOf(answer.at)}
        hint={answer === null ? 'No date yet' : `More or less, from “${answer.name}”`}
      />
    </FigureRow>
  );
}

/** What waits for a decision of the operator: the trials, by name, then the trade ideas. */
function ForYou({ trials }: Readonly<{ trials: readonly Trial[] }>): JSX.Element {
  const { needsYou } = labSummary(trials);
  return (
    <CallPanel>
      {needsYou.map((t) => (
        <CallRow key={t.key} href={t.href} title={`For you: ${t.name}`} waiting={t.needsYou} action="Open the trial" />
      ))}
      <TradeIdeasRow />
    </CallPanel>
  );
}

function Trials({ trials, loading }: Readonly<{ trials: readonly Trial[]; loading: boolean }>): JSX.Element {
  if (trials.length === 0) return <Empty>{loading ? 'Loading…' : 'None now.'}</Empty>;
  return <TrialTable trials={trials} />;
}

/**
 * The Lab tab of Agents: everything the platform's own account is trying out before any real money (ADR 0044,
 * 0045, 0047, 0048, 0059), by what it is for and told in one way. Each trial opens its page.
 */
export function Lab({ tenantId }: Readonly<{ tenantId: string }>): JSX.Element {
  const { trials, loading, failure, btc, forms } = useLab(tenantId);
  const [starting, setStarting] = useState(false);
  const close = useCallback(() => {
    setStarting(false);
  }, []);
  const finished = trials.filter((t) => t.finished);
  return (
    <div className="space-y-10">
      <div className="flex items-start justify-between gap-4">
        <p className="text-sm text-sub">
          Ideas on trial before using real money, and when each one gives an answer. Only you see them.
        </p>
        <Button
          className="shrink-0"
          disabled={forms === null}
          onClick={() => {
            setStarting(true);
          }}
        >
          New trial
        </Button>
      </div>
      {failure === undefined ? null : <Alert tone="error">{errorMessage(failure)}</Alert>}
      {loading ? null : <Summary trials={trials} />}
      <ForYou trials={trials} />
      {GROUPS.map(({ group, title, hint }) => (
        <Section key={group} title={title} hint={group === 'trading' && btc !== null ? `${hint} ${btc}` : hint}>
          <Trials trials={trialsOf(trials, group)} loading={loading} />
        </Section>
      ))}
      <Folds>
        {FOLDED.map(({ group, title, hint }) => {
          const own = trialsOf(trials, group);
          return (
            <Fold key={group} bare title={title} count={own.length} hint={hint}>
              <Trials trials={own} loading={loading} />
            </Fold>
          );
        })}
        {finished.length === 0 ? null : (
          <Fold bare title="Finished" count={finished.length}>
            <FinishedTrials trials={finished} />
          </Fold>
        )}
        <EyeTestRow />
      </Folds>
      {starting && forms !== null ? <NewTrial forms={forms} onClose={close} /> : null}
    </div>
  );
}
