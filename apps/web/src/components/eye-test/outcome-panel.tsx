import type { EyeTestOutcomeResponse, EyeTestQuestion } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Button, cn } from '@/components/ui.tsx';
import { change } from '@/lib/eye-test/order.ts';
import { duration, signedRisks } from '@/lib/eye-test/text.ts';
import { tone } from '@/lib/pnl.ts';

interface Told {
  readonly title: string;
  readonly text: string;
  readonly colour: string;
}

function told({ status, trade }: EyeTestOutcomeResponse, { holdHours, fillHours }: EyeTestQuestion): Told {
  const plain = 'text-zinc-100';
  if (status === 'passed') {
    return { title: 'Passed', text: `The chart shows the next ${String(holdHours)} hours.`, colour: plain };
  }
  if (trade === null) {
    const text = `The price did not get to your limit in ${String(fillHours)} hours. It does not count as a trade.`;
    return { title: 'Never filled', text, colour: plain };
  }
  const ended = {
    stop: 'Stopped out',
    target: 'Target reached',
    time: `Closed after ${String(holdHours)} hours`,
  }[trade.reason];
  const after = duration(trade.exitMinutes - trade.entryMinutes);
  return {
    title: `${signedRisks(trade.risks)} R`,
    text: `${ended}, ${after} after the entry: ${change(trade.net)} on the position, costs included. 1 R is what you were ready to lose.`,
    colour: tone(trade.risks),
  };
}

/** How it went, and the way to the next question. */
export function OutcomePanel({
  outcome,
  question,
  busy,
  onNext,
}: Readonly<{
  outcome: EyeTestOutcomeResponse;
  question: EyeTestQuestion;
  busy: boolean;
  onNext: () => void;
}>): JSX.Element {
  const { title, text, colour } = told(outcome, question);
  return (
    <div className="space-y-2" aria-live="polite">
      <p className={cn('text-2xl font-semibold tabular-nums', colour)}>{title}</p>
      <p className="text-sm text-zinc-300">{text}</p>
      <Button className="min-h-11 w-full" busy={busy} onClick={onNext}>
        Next question
      </Button>
    </div>
  );
}
