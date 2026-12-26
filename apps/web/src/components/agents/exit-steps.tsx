'use client';

import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import {
  addStep,
  MAX_STEPS,
  removeStep,
  stepMove,
  stepOutcome,
  stepPrice,
  typedShare,
  type ExitFrame,
  type ExitKind,
  type StepDraft,
} from '@/lib/exit-draft.ts';
import { formatAmount, signedUsd } from '@/lib/format.ts';
import { pnlTone } from './risk-reward.tsx';

/**
 * Take profits or stops, one row each (Agents 8-4d): a price or a percent from the entry, whichever
 * is typed, and the share of the position it closes, with the coins and the gain or loss that makes.
 */

const TEXT = {
  'take-profit': { title: 'Take profit', move: 'Gain %' },
  stop: { title: 'Stop loss', move: 'Loss %' },
} as const;

const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_1.75rem] gap-2';
/** Without the share, where an exit closes the whole position. */
const WHOLE_COLUMNS = 'grid grid-cols-[minmax(0,1fr)_4.5rem] gap-2';

let stepCount = 0;

function newStepId(): string {
  stepCount += 1;
  return `step-${String(stepCount)}`;
}

function Cell({
  label,
  value,
  placeholder,
  numeric = false,
  onType,
}: Readonly<{
  label: string;
  value: string;
  placeholder?: string;
  /** Whole numbers only. */
  numeric?: boolean;
  onType: (typed: string) => void;
}>): JSX.Element {
  return (
    <input
      aria-label={label}
      inputMode={numeric ? 'numeric' : 'decimal'}
      autoComplete="off"
      placeholder={placeholder}
      value={value}
      onChange={(event) => {
        onType(event.target.value);
      }}
      className="block w-full min-w-0 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-sm text-zinc-100 tabular-nums placeholder:text-zinc-600 focus:border-emerald-400 focus:outline-none"
    />
  );
}

/** What the row does, in coins and in USDC; nothing until its price and the size are known. */
function RowOutcome({
  step,
  kind,
  frame,
  coin,
}: Readonly<{ step: StepDraft; kind: ExitKind; frame: ExitFrame | null; coin: string }>): JSX.Element | null {
  const outcome = frame === null ? null : stepOutcome(step, kind, frame);
  const { coins, pnl } = outcome ?? { coins: null, pnl: null };
  if (coins === null || pnl === null) return null;
  return (
    <p className="flex justify-between gap-3 text-xs text-zinc-500 tabular-nums">
      <span>
        Closes {formatAmount(String(coins))} {coin}
      </span>
      <span className={pnlTone(pnl)}>{signedUsd(pnl)}</span>
    </p>
  );
}

export function ExitSteps({
  kind,
  steps,
  frame,
  coin,
  covered = 0,
  whole = false,
  onChange,
}: Readonly<{
  kind: ExitKind;
  steps: readonly StepDraft[];
  /** Null while the price is unknown: a percent has no price then. */
  frame: ExitFrame | null;
  coin: string;
  /** The share of the position the stops already set close. */
  covered?: number;
  /** Each closes the whole position: one row, without a share. */
  whole?: boolean;
  onChange: (steps: StepDraft[]) => void;
}>): JSX.Element {
  const { title, move } = TEXT[kind];
  const many = steps.length > 1;
  const columns = whole ? WHOLE_COLUMNS : COLUMNS;
  const typed = typedShare(steps);
  const uncovered = 100 - covered - typed;
  const change = (id: string, patch: Partial<StepDraft>): void => {
    onChange(steps.map((step) => (step.id === id ? { ...step, ...patch } : step)));
  };
  return (
    <fieldset className="space-y-2">
      <legend className="sr-only">{title}</legend>
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-zinc-200" aria-hidden>
          {title}
        </span>
        {steps.length < MAX_STEPS && !whole ? (
          <button
            type="button"
            className="text-xs text-emerald-300 hover:underline"
            onClick={() => {
              onChange(addStep(steps, newStepId()));
            }}
          >
            Add {kind === 'stop' ? 'a stop' : 'a take profit'}
          </button>
        ) : null}
      </div>
      <div className={cn(columns, 'text-xs text-zinc-500')} aria-hidden>
        <span>Price (USD)</span>
        <span>{move}</span>
        {whole ? null : <span>Closes %</span>}
      </div>
      {steps.map((step, i) => {
        const name = many ? `${title} ${String(i + 1)}` : title;
        return (
          <div key={step.id} className="space-y-1">
            <div className={cn(columns, 'items-center')}>
              <Cell
                label={`${name}: price`}
                placeholder="Optional"
                value={step.by === 'price' ? step.typed : stepPrice(step, kind, frame)}
                onType={(typed) => {
                  change(step.id, { by: 'price', typed });
                }}
              />
              <Cell
                label={`${name}: ${move}`}
                value={step.by === 'move' ? step.typed : stepMove(step, kind, frame)}
                onType={(typed) => {
                  change(step.id, { by: 'move', typed });
                }}
              />
              {whole ? null : (
                <Cell
                  label={`${name}: share of the position it closes, %`}
                  numeric
                  value={step.percent}
                  onType={(percent) => {
                    change(step.id, { percent });
                  }}
                />
              )}
              {many ? (
                <button
                  type="button"
                  aria-label={`Remove ${name.toLowerCase()}`}
                  className="h-9 text-zinc-500 hover:text-zinc-100"
                  onClick={() => {
                    onChange(removeStep(steps, step.id));
                  }}
                >
                  ✕
                </button>
              ) : null}
            </div>
            <RowOutcome step={step} kind={kind} frame={frame} coin={coin} />
          </div>
        );
      })}
      {kind === 'stop' && typed > 0 && uncovered > 0 ? (
        <p className="text-xs text-amber-300">The other {uncovered}% has no stop.</p>
      ) : null}
    </fieldset>
  );
}
