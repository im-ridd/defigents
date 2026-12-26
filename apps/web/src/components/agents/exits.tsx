'use client';

import type { JSX } from 'react';
import { Field, Toggle } from '@/components/ui.tsx';
import type { ExitDraft, ExitFrame } from '@/lib/exit-draft.ts';
import { ExitSteps } from './exit-steps.tsx';

/**
 * The exits of an order or of an open position (Agents 3-7a, 8-4d): take profits and stops held by
 * the venue, each for a share of it, and the exits the engine keeps itself (a break-even, a closing
 * time, a trailing stop through the venue's own, ADR 0058).
 */

const CHECKBOX = 'accent-emerald-400';

type Patch = (change: Partial<ExitDraft>) => void;

type ExitProps = Readonly<{
  venueName: string;
  coin: string;
  /** What percents, gains and losses are measured against; null while unknown. */
  frame: ExitFrame | null;
  /** The share of the position the stops already set close: none for a new order. */
  covered?: number;
  /** The venue closes a position whole: an exit has no share to choose (`PerpVenue.wholePositions`). */
  whole?: boolean;
  draft: ExitDraft;
  onChange: Patch;
}>;

function Check({
  label,
  checked,
  onChange,
}: Readonly<{ label: string; checked: boolean; onChange: (checked: boolean) => void }>): JSX.Element {
  return (
    <label className="flex items-center gap-2 text-sm text-zinc-200">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className={CHECKBOX}
      />
      {label}
    </label>
  );
}

function TrailingFields({ draft, onChange }: Readonly<{ draft: ExitDraft; onChange: Patch }>): JSX.Element {
  const trailing = draft.trailing;
  const set = (change: Partial<ExitDraft['trailing']>): void => {
    onChange({ trailing: { ...trailing, ...change } });
  };
  return (
    <div className="space-y-2">
      <Check
        label="Trailing stop"
        checked={trailing.on}
        onChange={(on) => {
          set({ on });
        }}
      />
      {trailing.on ? (
        <div className="grid grid-cols-2 gap-3 pl-6">
          <div className="space-y-2">
            <Field
              label={trailing.unit === 'percent' ? 'Distance (%)' : 'Distance (USD)'}
              inputMode="decimal"
              autoComplete="off"
              value={trailing.value}
              onChange={(event) => {
                set({ value: event.target.value });
              }}
            />
            <Toggle
              label="Distance in"
              options={[
                { value: 'percent', label: '%' },
                { value: 'usdc', label: 'USD' },
              ]}
              value={trailing.unit}
              onChange={(unit) => {
                set({ unit, value: '' });
              }}
              className="w-fit"
            />
          </div>
          <Field
            label="Starts at (USD)"
            inputMode="decimal"
            autoComplete="off"
            placeholder="Right away"
            value={trailing.activation}
            onChange={(event) => {
              set({ activation: event.target.value });
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

function ManagedFields({
  venueName,
  draft,
  onChange,
}: Pick<ExitProps, 'venueName' | 'draft' | 'onChange'>): JSX.Element {
  const { breakeven, closeAt } = draft;
  return (
    <details
      className="rounded-lg border border-zinc-800 px-3 py-2"
      open={draft.trailing.on || breakeven.on || closeAt.on}
    >
      <summary className="cursor-pointer text-sm font-medium text-zinc-200">
        Trailing stop, break-even, closing time
      </summary>
      <div className="mt-3 space-y-3">
        <TrailingFields draft={draft} onChange={onChange} />
        <Check
          label="Move the stop to break-even after a gain"
          checked={breakeven.on}
          onChange={(on) => {
            onChange({ breakeven: { ...breakeven, on } });
          }}
        />
        {breakeven.on ? (
          <div className="pl-6">
            <Field
              label="After a gain of (%)"
              inputMode="decimal"
              autoComplete="off"
              value={breakeven.percent}
              onChange={(event) => {
                onChange({ breakeven: { ...breakeven, percent: event.target.value } });
              }}
              hint="The stop goes to the entry price plus 0.1% for the fees."
            />
          </div>
        ) : null}
        <Check
          label="Close at a set time"
          checked={closeAt.on}
          onChange={(on) => {
            onChange({ closeAt: { ...closeAt, on } });
          }}
        />
        {closeAt.on ? (
          <div className="pl-6">
            <Field
              label="Close at"
              type="datetime-local"
              value={closeAt.at}
              onChange={(event) => {
                onChange({ closeAt: { ...closeAt, at: event.target.value } });
              }}
            />
          </div>
        ) : null}
        <p className="text-xs text-zinc-500">
          The trailing stop is held by {venueName}, which moves it by itself even if our server stops. Break-even and
          the closing time are ours: we place a real stop or close on {venueName} when their moment comes.
        </p>
      </div>
    </details>
  );
}

/** Take profits, stops, and the exits the engine keeps. */
export function ExitFields({
  venueName,
  coin,
  frame,
  covered = 0,
  whole = false,
  draft,
  onChange,
}: ExitProps): JSX.Element {
  return (
    <div className="space-y-4">
      <ExitSteps
        kind="take-profit"
        steps={draft.takeProfits}
        frame={frame}
        coin={coin}
        whole={whole}
        onChange={(takeProfits) => {
          onChange({ takeProfits });
        }}
      />
      <ExitSteps
        kind="stop"
        steps={draft.stopLosses}
        frame={frame}
        coin={coin}
        whole={whole}
        covered={covered}
        onChange={(stopLosses) => {
          onChange({ stopLosses });
        }}
      />
      <ManagedFields venueName={venueName} draft={draft} onChange={onChange} />
    </div>
  );
}
