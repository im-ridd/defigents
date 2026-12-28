'use client';

import type { EyeTestQuestion } from '@defigents/api-contract';
import type { Plan } from '@defigents/eye-test/plan';
import { useState, type JSX } from 'react';
import { Button, cn } from '@/components/ui.tsx';
import { distanceOf, nudged, planText, withEntry, withPrice, type OrderField } from '@/lib/eye-test/order.ts';

const FIELD_NAMES: Readonly<Record<OrderField, string>> = { limit: 'Price', stop: 'Stop', target: 'Target' };

function Step({ up, name, onPress }: Readonly<{ up: boolean; name: string; onPress: () => void }>): JSX.Element {
  return (
    <button
      type="button"
      aria-label={`${name} ${up ? 'up' : 'down'}`}
      onClick={onPress}
      className="grid size-10 shrink-0 touch-manipulation place-items-center rounded-lg bg-zinc-800 text-lg text-zinc-100 hover:bg-zinc-700 active:bg-zinc-600"
    >
      {up ? '+' : '−'}
    </button>
  );
}

/** A price of the order: typed, or moved a little at a time. The lines on the chart do the same. */
function PriceField({
  plan,
  field,
  question,
  onChange,
}: Readonly<{
  plan: Plan;
  field: OrderField;
  question: EyeTestQuestion;
  onChange: (plan: Plan) => void;
}>): JSX.Element {
  /** What is being typed; null when nobody types. */
  const [typed, setTyped] = useState<string | null>(null);
  const name = FIELD_NAMES[field];
  const value = (plan[field] ?? question.price).toFixed(2);
  const commit = (): void => {
    if (typed !== null) onChange(withPrice(plan, field, Number(typed.replace(',', '.'))));
    setTyped(null);
  };
  const step = (up: boolean) => (): void => {
    onChange(nudged(plan, field, up, question));
  };
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 text-xs text-zinc-400">{name}</span>
      <Step up={false} name={name} onPress={step(false)} />
      {/* 16 pixels: a phone zooms the page on anything smaller. */}
      <input
        aria-label={name}
        inputMode="decimal"
        value={typed ?? value}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        className="h-10 w-full min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 px-2 text-center text-base text-zinc-100 tabular-nums"
      />
      <Step up name={name} onPress={step(true)} />
      <span className="w-14 shrink-0 text-right text-xs text-zinc-400 tabular-nums">
        {distanceOf(plan, field, question)}
      </span>
    </div>
  );
}

function Chip({
  pressed,
  onPress,
  children,
}: Readonly<{ pressed: boolean; onPress: () => void; children: string }>): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onPress}
      className={cn(
        'min-h-9 shrink-0 rounded-full border px-3 text-xs font-medium whitespace-nowrap',
        pressed ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300' : 'border-zinc-700 text-zinc-300',
      )}
    >
      {children}
    </button>
  );
}

export interface Reasons {
  readonly picked: readonly string[];
  readonly note: string;
}

/** Why: at least one, picked or written. In one line that scrolls sideways, to leave room to the chart. */
function ReasonPicker({
  offered,
  reasons,
  onChange,
}: Readonly<{ offered: readonly string[]; reasons: Reasons; onChange: (reasons: Reasons) => void }>): JSX.Element {
  const [writing, setWriting] = useState(reasons.note !== '');
  const { picked, note } = reasons;
  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label="Why?"
        className="-mx-3 flex gap-1.5 overflow-x-auto overscroll-x-contain px-3 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:px-0"
      >
        <span className="self-center pr-1 text-xs text-zinc-400">Why?</span>
        {offered.map((x) => (
          <Chip
            key={x}
            pressed={picked.includes(x)}
            onPress={() => {
              onChange({ note, picked: picked.includes(x) ? picked.filter((y) => y !== x) : [...picked, x] });
            }}
          >
            {x}
          </Chip>
        ))}
        <Chip
          pressed={writing}
          onPress={() => {
            setWriting(!writing);
            if (writing) onChange({ picked, note: '' });
          }}
        >
          Write…
        </Chip>
      </div>
      {writing ? (
        <input
          aria-label="Reason in your own words"
          placeholder="In your own words"
          maxLength={300}
          value={note}
          onChange={(event) => {
            onChange({ picked, note: event.target.value });
          }}
          className="h-10 w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-base text-zinc-100"
        />
      ) : null}
    </div>
  );
}

/** The order being prepared, with the button that gives the answer. */
export function OrderPanel({
  plan,
  question,
  reasons,
  busy,
  onPlan,
  onReasons,
  onCancel,
  onPlace,
}: Readonly<{
  plan: Plan;
  question: EyeTestQuestion;
  reasons: Reasons;
  busy: boolean;
  onPlan: (plan: Plan) => void;
  onReasons: (reasons: Reasons) => void;
  onCancel: () => void;
  onPlace: () => void;
}>): JSX.Element {
  const waits = plan.limit !== null;
  const { problem, text } = planText(plan, question);
  const explained = reasons.picked.length > 0 || reasons.note.trim() !== '';
  const fields: readonly OrderField[] = waits ? ['limit', 'stop', 'target'] : ['stop', 'target'];
  return (
    <div className="space-y-2">
      <div className="flex gap-1 rounded-lg bg-zinc-900 p-1" role="group" aria-label="Entry">
        {[false, true].map((x) => (
          <button
            key={String(x)}
            type="button"
            aria-pressed={x === waits}
            onClick={() => {
              onPlan(withEntry(plan, x, question));
            }}
            className={cn(
              'min-h-9 flex-1 rounded-md text-xs font-medium',
              x === waits ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400',
            )}
          >
            {x ? `Limit, waits up to ${String(question.fillHours)}h` : 'At market'}
          </button>
        ))}
      </div>
      {fields.map((field) => (
        <PriceField key={field} plan={plan} field={field} question={question} onChange={onPlan} />
      ))}
      <ReasonPicker offered={question.reasons} reasons={reasons} onChange={onReasons} />
      <p className={cn('text-xs', problem ? 'text-amber-300' : 'text-zinc-400')}>{text}</p>
      <div className="flex gap-2">
        <Button variant="secondary" className="min-h-11" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button className="min-h-11 flex-1" busy={busy} disabled={problem || !explained} onClick={onPlace}>
          {explained ? `Place the ${plan.side}` : 'Pick a reason first'}
        </Button>
      </div>
    </div>
  );
}
