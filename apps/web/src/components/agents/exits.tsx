'use client';

import type { ProtectPositionBody, VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Field, Toggle } from '@/components/ui.tsx';
import { formatAmount, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { coinOf, EMPTY_EXITS, exitsOf, hasExits, type ExitDraft, type StepDraft } from '@/lib/trade.ts';

/**
 * The exits of an order or of an open position (Agents 3-7a): take profits in steps and a stop,
 * held by the venue, and the exits the engine keeps itself (trailing, break-even, a closing time).
 */

const MAX_STEPS = 4;
let stepCount = 0;

function newStepId(): string {
  stepCount += 1;
  return `tp-${stepCount}`;
}
const CHECKBOX = 'accent-emerald-400';

type Patch = (change: Partial<ExitDraft>) => void;

type ExitProps = Readonly<{ venueName: string; draft: ExitDraft; onChange: Patch }>;

function StepRow({
  step,
  index,
  many,
  onChange,
  onRemove,
}: Readonly<{
  step: StepDraft;
  index: number;
  many: boolean;
  onChange: (step: StepDraft) => void;
  onRemove: () => void;
}>): JSX.Element {
  return (
    <div className="flex items-end gap-2">
      <div className="min-w-0 flex-1">
        <Field
          label={many ? `Take profit ${index + 1}` : 'Take profit'}
          inputMode="decimal"
          autoComplete="off"
          placeholder="Optional"
          value={step.price}
          onChange={(event) => {
            onChange({ ...step, price: event.target.value });
          }}
        />
      </div>
      {many ? (
        <>
          <div className="w-20">
            <Field
              label="Share %"
              inputMode="numeric"
              autoComplete="off"
              value={step.percent}
              onChange={(event) => {
                onChange({ ...step, percent: event.target.value });
              }}
            />
          </div>
          <Button variant="ghost" onClick={onRemove} aria-label={`Remove take profit ${index + 1}`}>
            ✕
          </Button>
        </>
      ) : null}
    </div>
  );
}

function TakeProfits({ steps, onChange }: Readonly<{ steps: StepDraft[]; onChange: Patch }>): JSX.Element {
  const many = steps.length > 1;
  const set = (next: StepDraft[]): void => {
    const only = next[0];
    onChange({ takeProfits: next.length === 1 && only ? [{ ...only, percent: '100' }] : next });
  };
  const split = (): void => {
    const share = String(Math.floor(100 / (steps.length + 1)));
    const next = [...steps, { id: newStepId(), price: '', percent: share }].map((step) => ({
      ...step,
      percent: share,
    }));
    const rest = 100 - Number(share) * (next.length - 1);
    set(next.map((step, i) => (i === next.length - 1 ? { ...step, percent: String(rest) } : step)));
  };
  return (
    <div className="space-y-2">
      {steps.map((step, i) => (
        <StepRow
          key={step.id}
          step={step}
          index={i}
          many={many}
          onChange={(changed) => {
            set(steps.map((s, j) => (j === i ? changed : s)));
          }}
          onRemove={() => {
            set(steps.filter((_, j) => j !== i));
          }}
        />
      ))}
      {steps.length < MAX_STEPS ? (
        <button type="button" className="text-xs text-emerald-300 hover:underline" onClick={split}>
          {many ? 'Add a step' : 'Take profit in steps'}
        </button>
      ) : null}
    </div>
  );
}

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

function ManagedFields({ venueName, draft, onChange }: ExitProps): JSX.Element {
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
          The engine keeps these: it places a real stop or close on {venueName} and moves it. A moved stop goes on
          before the old one is cancelled, so the last one stays there even if our server stops.
        </p>
      </div>
    </details>
  );
}

/** Take profits, a stop, and the exits the engine keeps. */
export function ExitFields({ venueName, draft, onChange }: ExitProps): JSX.Element {
  return (
    <div className="space-y-3">
      <TakeProfits steps={draft.takeProfits} onChange={onChange} />
      <Field
        label="Stop loss"
        inputMode="decimal"
        autoComplete="off"
        placeholder="Optional"
        value={draft.stopLoss}
        onChange={(event) => {
          onChange({ stopLoss: event.target.value });
        }}
      />
      <ManagedFields venueName={venueName} draft={draft} onChange={onChange} />
    </div>
  );
}

/**
 * Exits for a position already open. They only reduce it: no passkey, allowed while the wallet is
 * paused.
 */
export function ProtectSheet({
  venueName,
  position,
  market,
  onClose,
  onProtect,
}: Readonly<{
  venueName: string;
  position: VenuePositionView;
  market: VenueMarketView | undefined;
  onClose: () => void;
  onProtect: (body: ProtectPositionBody) => Promise<void>;
}>): JSX.Element {
  const [draft, setDraft] = useState<ExitDraft>(EMPTY_EXITS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const coin = coinOf(position.market);
  const mark = market?.mark ?? null;
  const checked =
    mark === null
      ? { problem: 'This market has no price right now' }
      : exitsOf(draft, position.side === 'long', Number(mark), new Date());
  const body = 'value' in checked ? checked.value : null;
  const problem = 'problem' in checked ? checked.problem : undefined;
  const submit = (): void => {
    if (body === null) return;
    setBusy(true);
    setError(null);
    onProtect({ market: position.market, ...body })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Sheet open onClose={onClose} title={`Protect ${coin} ${position.side}`}>
      <div className="space-y-4">
        <p className="text-sm text-zinc-400">
          {formatAmount(position.size)} {coin}
          {position.entryPrice === null ? '' : ` from ${formatUsd(position.entryPrice)}`}
          {mark === null ? '' : ` · now ${formatUsd(mark)}`}
        </p>
        <ExitFields
          venueName={venueName}
          draft={draft}
          onChange={(change) => {
            setDraft((previous) => ({ ...previous, ...change }));
          }}
        />
        {problem ? <Alert tone="warning">{problem}</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button className="w-full" busy={busy} disabled={body === null || !hasExits(body)} onClick={submit}>
          Add exits
        </Button>
        <p className="text-center text-xs text-zinc-500">
          No passkey needed: these only close the position. They also work while the wallet is paused.
        </p>
      </div>
    </Sheet>
  );
}
