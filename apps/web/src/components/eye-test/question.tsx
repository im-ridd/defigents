'use client';

import type { EyeTestDeckView, EyeTestOutcomeResponse, EyeTestQuestion } from '@defigents/api-contract';
import type { Plan, Side } from '@defigents/eye-test/plan';
import { useCallback, useMemo, useState, type JSX } from 'react';
import { Alert, Button } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { firstPlan, isOrderField, levelLines, planLines, toggledLevel, withPrice } from '@/lib/eye-test/order.ts';
import { duration } from '@/lib/eye-test/text.ts';
import { useCall } from '@/lib/use-call.ts';
import { ChartPanel, type Timeframe } from './chart-panel.tsx';
import { OrderPanel, type Reasons } from './order-panel.tsx';
import { OutcomePanel } from './outcome-panel.tsx';

const WAITS = [5, 15, 60, 240];
const NO_REASONS: Reasons = { picked: [], note: '' };

/** Long, short or pass; or let some time go by first. */
function DecisionPanel({
  deck,
  question,
  busy,
  onSide,
  onPass,
  onWait,
}: Readonly<{
  deck: EyeTestDeckView;
  question: EyeTestQuestion;
  busy: boolean;
  onSide: (side: Side) => void;
  onPass: () => void;
  onWait: (minutes: number) => void;
}>): JSX.Element {
  const { waitedMinutes, waitLeftMinutes } = question;
  const watched =
    waitedMinutes === 0
      ? 'Not sure yet? Let time go by:'
      : `Watched for ${duration(waitedMinutes)}, ${duration(waitLeftMinutes)} left:`;
  return (
    <div className="space-y-3">
      <p className="hidden text-sm text-zinc-400 lg:block">{deck.question}</p>
      <div>
        <p className="mb-1.5 text-xs text-zinc-400">{watched}</p>
        <div className="flex gap-2">
          {WAITS.map((minutes) => (
            <Button
              key={minutes}
              variant="ghost"
              className="min-h-10 flex-1 px-0 ring-1 ring-zinc-800"
              disabled={busy || minutes > waitLeftMinutes}
              onClick={() => {
                onWait(minutes);
              }}
            >
              +{duration(minutes)}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex gap-2">
        <Button
          className="min-h-12 flex-1"
          disabled={busy}
          onClick={() => {
            onSide('long');
          }}
        >
          Long
        </Button>
        <Button
          className="min-h-12 flex-1 bg-rose-500 hover:bg-rose-400 focus-visible:outline-rose-300"
          disabled={busy}
          onClick={() => {
            onSide('short');
          }}
        >
          Short
        </Button>
        <Button variant="secondary" className="min-h-12 flex-1" busy={busy} onClick={onPass}>
          Pass
        </Button>
      </div>
      <p className="hidden text-xs text-zinc-500 lg:block">
        Click on a chart to draw a support or a resistance, and on a line to remove it. Yellow is the average of 50
        candles, blue of 200.
      </p>
    </div>
  );
}

/**
 * One question: the chart, the order, then what happened. On wide screens two charts of the same moment. Kept by the
 * number of the question: a wait changes the candles, not what was drawn.
 */
export function EyeTestQuestionView({
  deck,
  question,
  onWaited,
  onNext,
}: Readonly<{
  deck: EyeTestDeckView;
  question: EyeTestQuestion;
  onWaited: (minutes: number) => Promise<void>;
  onNext: () => Promise<void>;
}>): JSX.Element {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [reasons, setReasons] = useState(NO_REASONS);
  const [levels, setLevels] = useState<readonly number[]>([]);
  const [outcome, setOutcome] = useState<EyeTestOutcomeResponse | null>(null);
  const { busy, error, run } = useCall();
  const settled = outcome !== null;

  const lines = useMemo(
    () => [...levelLines(levels), ...planLines(plan, question, !settled)],
    [levels, plan, question, settled],
  );
  const onDrag = useCallback((id: string, price: number) => {
    if (isOrderField(id)) setPlan((now) => now && withPrice(now, id, price));
  }, []);
  const onPick = useCallback(
    (price: number, near: number) => {
      if (!settled) setLevels((now) => toggledLevel(now, price, near));
    },
    [settled],
  );
  const answer = (given: Plan | null): void => {
    const { picked, note } = given === null ? NO_REASONS : reasons;
    run(async () => {
      const body = {
        question: question.number,
        waitedMinutes: question.waitedMinutes,
        plan: given,
        levels: [...levels],
      };
      setOutcome(await api.eyeTestAnswer(deck.id, { ...body, reasons: [...picked], note: note.trim() }));
    });
  };
  const next = (): void => {
    run(onNext);
  };

  const chart = (first: Timeframe, className: string): JSX.Element => (
    <ChartPanel
      charts={outcome?.charts ?? question.charts}
      first={first}
      lines={lines}
      mark={outcome?.trade ?? null}
      onPick={onPick}
      onDrag={onDrag}
      className={className}
    />
  );
  const panel = (): JSX.Element => {
    if (outcome !== null) return <OutcomePanel outcome={outcome} question={question} busy={busy} onNext={next} />;
    if (plan === null) {
      return (
        <DecisionPanel
          deck={deck}
          question={question}
          busy={busy}
          onSide={(side) => {
            setPlan(firstPlan(side, question));
          }}
          onPass={() => {
            answer(null);
          }}
          onWait={(minutes) => {
            run(() => onWaited(minutes));
          }}
        />
      );
    }
    return (
      <OrderPanel
        plan={plan}
        question={question}
        reasons={reasons}
        busy={busy}
        onPlan={setPlan}
        onReasons={setReasons}
        onCancel={() => {
          setPlan(null);
        }}
        onPlace={() => {
          answer(plan);
        }}
      />
    );
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      {chart('4h', 'flex-1')}
      {chart('15m', 'hidden flex-1 border-l border-zinc-800 lg:flex')}
      <aside className="max-h-[62dvh] shrink-0 space-y-2 overflow-y-auto overscroll-contain border-t border-zinc-800 px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:max-h-none lg:w-80 lg:border-t-0 lg:border-l lg:p-4">
        {error === null ? null : (
          <Alert tone="error">
            {error}{' '}
            <button type="button" className="font-medium underline" onClick={next}>
              Reload
            </button>
          </Alert>
        )}
        {panel()}
      </aside>
    </div>
  );
}
