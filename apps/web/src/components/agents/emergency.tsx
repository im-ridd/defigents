'use client';

import type { FlattenView, LiquidationGuardBody } from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Badge, Button, Field } from '@/components/ui.tsx';
import { flattenNotice, guardDraft, guardOf, type GuardDraft } from '@/lib/emergency.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import type { PerpVenue } from '@/lib/venues.ts';

/**
 * Emergencies on a venue (Agents 3-7b): Flatten (cancel every order, close every position at the
 * market) and the liquidation guard (an alert, then automatic reductions). Neither asks for the
 * passkey, except a guard change that protects less.
 */

const CHECKBOX = 'accent-accent';

/** An action in two taps: the first one asks, the second one does it. */
export function ConfirmButton({
  label,
  confirm,
  onConfirm,
  disabled,
  title,
}: Readonly<{
  label: string;
  /** What the button says once tapped. */
  confirm: string;
  onConfirm: () => Promise<void>;
  disabled?: boolean;
  title?: string | undefined;
}>): JSX.Element {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const tap = (): void => {
    if (!asking) {
      setAsking(true);
      return;
    }
    setBusy(true);
    void onConfirm().finally(() => {
      setBusy(false);
      setAsking(false);
    });
  };
  return (
    <Button variant={asking ? 'danger' : 'ghost'} busy={busy} disabled={disabled} title={title} onClick={tap}>
      {asking ? confirm : label}
    </Button>
  );
}

export function FlattenNotice({ flatten }: Readonly<{ flatten: FlattenView | null | undefined }>): JSX.Element | null {
  if (!flatten) return null;
  const notice = flattenNotice(flatten);
  return <Alert tone={notice.tone}>{notice.text}</Alert>;
}

/** A command of the account on one line, under its positions: its name, what it does, its button. */
export function AccountLine({
  name,
  text,
  children,
}: Readonly<{ name: string; text: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="flex min-h-14 items-center justify-between gap-4 py-2 text-sm">
      <p className="min-w-0 text-sub">
        <span className="font-medium text-ink">{name}</span> · {text}
      </p>
      <span className="shrink-0">{children}</span>
    </div>
  );
}

function guardText({ enabled, alertBps, reduceBps, reducePercent }: LiquidationGuardBody): string {
  if (!enabled) return 'Off';
  const at = (bps: number): string => `${String(bps / 100)}%`;
  return `On: alert at ${at(alertBps)}, closes ${String(reducePercent)}% at ${at(reduceBps)}`;
}

/** Whether the guard is on, beside "Trading on"; a tap opens it for those who manage the wallet. */
export function GuardBadge({
  guard,
  onEdit,
}: Readonly<{
  guard: LiquidationGuardBody | undefined;
  onEdit: (() => void) | undefined;
}>): JSX.Element | null {
  if (!guard) return null;
  const badge = <Badge tone={guard.enabled ? 'good' : 'warn'}>Liquidation guard {guard.enabled ? 'on' : 'off'}</Badge>;
  if (!onEdit)
    return (
      <span title={guardText(guard)} className="inline-flex">
        {badge}
      </span>
    );
  return (
    <button
      type="button"
      title={guardText(guard)}
      onClick={onEdit}
      className="-my-2 inline-flex cursor-pointer py-2 hover:brightness-125"
    >
      {badge}
    </button>
  );
}

function PercentField({
  label,
  value,
  hint,
  disabled,
  onChange,
}: Readonly<{
  label: string;
  value: string;
  hint: string;
  disabled: boolean;
  onChange: (value: string) => void;
}>): JSX.Element {
  return (
    <Field
      label={label}
      inputMode="decimal"
      autoComplete="off"
      value={value}
      disabled={disabled}
      hint={hint}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}

/** The guard's thresholds; saving one that protects less asks for the passkey. */
export function GuardSheet({
  venue,
  guard,
  onClose,
  onSave,
}: Readonly<{
  venue: PerpVenue;
  guard: LiquidationGuardBody;
  onClose: () => void;
  onSave: (guard: LiquidationGuardBody) => Promise<void>;
}>): JSX.Element {
  const [draft, setDraft] = useState<GuardDraft>(() => guardDraft(guard));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checked = guardOf(draft);
  const patch = (change: Partial<GuardDraft>): void => {
    setDraft((current) => ({ ...current, ...change }));
  };
  const save = (): void => {
    if ('problem' in checked) return;
    setBusy(true);
    setError(null);
    onSave(checked.guard)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const off = !draft.enabled;
  return (
    <Sheet open onClose={onClose} title="Liquidation guard">
      <div className="space-y-4">
        <p className="text-sm text-sub">
          The engine watches every position of this wallet on {venue.name}. Near the liquidation price it alerts you on
          Telegram, then closes part of the position with a reduce-only market order.
        </p>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            className={CHECKBOX}
            checked={draft.enabled}
            onChange={(event) => {
              patch({ enabled: event.target.checked });
            }}
          />
          On
        </label>
        <PercentField
          label="Alert at (% from liquidation)"
          value={draft.alert}
          hint="Between 2% and 50%. With high leverage it waits for half of the starting distance to be gone, then three quarters."
          disabled={off}
          onChange={(alert) => {
            patch({ alert });
          }}
        />
        <PercentField
          label="Reduce at (% from liquidation)"
          value={draft.reduce}
          hint="Closer than the alert; at most one reduction every 2 minutes."
          disabled={off}
          onChange={(reduce) => {
            patch({ reduce });
          }}
        />
        <PercentField
          label="Close each time (% of the position)"
          value={draft.share}
          hint="Between 10% and 100%; at least the venue's smallest order."
          disabled={off}
          onChange={(share) => {
            patch({ share });
          }}
        />
        {'problem' in checked ? <Alert tone="warning">{checked.problem}</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button className="w-full" busy={busy} disabled={'problem' in checked} onClick={save}>
          Save
        </Button>
        <p className="text-center text-xs text-mute">
          Turning it off, or alerting and reducing later or less, asks for your passkey.
        </p>
      </div>
    </Sheet>
  );
}
