'use client';

import type { VenuePositionView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Button, cn, Field } from '@/components/ui.tsx';
import { formatAmount } from '@/lib/format.ts';
import { closeShare, partOf } from '@/lib/position.ts';
import { coinOf } from '@/lib/trade.ts';

const SHARES = ['25', '50', '75', '100'] as const;

/**
 * How much of a position to close at the market: all of it, or a share. It only reduces the
 * position, so no passkey: choosing the share and confirming are the two taps.
 */
export function ClosePosition({
  position,
  onClose,
  onDone,
}: Readonly<{
  position: VenuePositionView;
  onClose: (percent: number) => Promise<void>;
  /** Closes the panel: done, or changed one's mind. */
  onDone: () => void;
}>): JSX.Element {
  const [typed, setTyped] = useState<string>('100');
  const [busy, setBusy] = useState(false);
  const percent = closeShare(typed);
  const confirm = (): void => {
    if (percent === null) return;
    setBusy(true);
    void onClose(percent).finally(() => {
      setBusy(false);
      onDone();
    });
  };
  const coins = percent === null ? null : `${formatAmount(partOf(position.size, percent))} ${coinOf(position.market)}`;
  return (
    <div className="space-y-3 border-t border-zinc-800 pt-3">
      <div className="grid grid-cols-4 gap-2" role="group" aria-label="Share to close">
        {SHARES.map((share) => (
          <button
            key={share}
            type="button"
            aria-pressed={typed === share}
            onClick={() => {
              setTyped(share);
            }}
            className={cn(
              'rounded-lg px-2 py-2 text-sm font-medium tabular-nums transition',
              typed === share ? 'bg-emerald-500/20 text-emerald-200' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700',
            )}
          >
            {share === '100' ? 'All' : `${share}%`}
          </button>
        ))}
      </div>
      <Field
        label="Share to close (%)"
        inputMode="numeric"
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
      {percent !== null && percent < 100 ? (
        <p className="text-xs text-zinc-500">
          Its take profits and stops keep their size and never close more than what is left: the first take profit may
          then close it all. Cancel and set them again with Protect to change them.
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="ghost" disabled={busy} onClick={onDone}>
          Back
        </Button>
        <Button variant="danger" busy={busy} disabled={percent === null} onClick={confirm}>
          {coins === null ? 'Enter 1 to 100' : `Close ${coins}`}
        </Button>
      </div>
    </div>
  );
}
