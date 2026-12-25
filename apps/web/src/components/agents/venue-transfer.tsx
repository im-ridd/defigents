'use client';

import type { VenueAccountResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Field, Toggle } from '@/components/ui.tsx';
import { toBaseUnits } from '@/lib/agents-send.ts';
import { formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { transferLimit, type TransferDirection } from '@/lib/venue-funds.ts';

const USDC_DECIMALS = 6;

const DIRECTIONS: readonly { value: TransferDirection; label: string }[] = [
  { value: 'to-perp', label: 'Spot → Perp' },
  { value: 'to-spot', label: 'Perp → Spot' },
];

/**
 * USDC between the spot and the perp balances of the venue's account (Agents 3-7c). Nothing
 * leaves the account, so no passkey, and it works while paused.
 */
export function TransferSheet({
  venueName,
  account,
  onClose,
  onTransfer,
}: Readonly<{
  venueName: string;
  account: VenueAccountResponse;
  onClose: () => void;
  onTransfer: (direction: TransferDirection, units: string) => Promise<void>;
}>): JSX.Element {
  const [direction, setDirection] = useState<TransferDirection>(Number(account.spotUsdc) > 0 ? 'to-perp' : 'to-spot');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const limit = transferLimit(account, direction);
  const units = toBaseUnits(typed, USDC_DECIMALS);
  const over = units !== null && BigInt(units) > BigInt(toBaseUnits(limit, USDC_DECIMALS) ?? '0');
  const submit = (): void => {
    if (units === null) return;
    setBusy(true);
    setError(null);
    onTransfer(direction, units)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Sheet open onClose={onClose} title="Move between spot and perp">
      <div className="space-y-4">
        <Toggle
          label="Direction"
          options={DIRECTIONS}
          value={direction}
          onChange={(value) => {
            setDirection(value);
            setTyped('');
          }}
        />
        <Field
          label="Amount (USDC)"
          inputMode="decimal"
          autoComplete="off"
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
          hint={
            direction === 'to-perp'
              ? `Up to ${formatUsd(account.spotUsdc)} on spot. Orders use the perp balance only.`
              : `Up to ${formatUsd(account.withdrawable)}: what the open positions do not need as margin.`
          }
        />
        <Button
          variant="ghost"
          disabled={Number(limit) <= 0}
          onClick={() => {
            setTyped(limit);
          }}
        >
          Max
        </Button>
        {over ? <Alert tone="warning">That is more than this side holds.</Alert> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
        <Button className="w-full" busy={busy} disabled={units === null || over} onClick={submit}>
          Move
        </Button>
        <p className="text-center text-xs text-zinc-500">The USDC stays in this {venueName} account.</p>
      </div>
    </Sheet>
  );
}
