'use client';

import type { VenueMarketView, VenuePositionView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Field, Toggle } from '@/components/ui.tsx';
import { isPositive } from '@/lib/decimal-text.ts';
import { priceOnVenue } from '@/lib/exit-draft.ts';
import { formatAmount, signedUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { closeShare, partOf, pnlAt } from '@/lib/position.ts';
import { coinOf } from '@/lib/trade.ts';
import { pnlTone } from './risk-reward.tsx';
import { ShareButtons } from './share-buttons.tsx';

/** How much to close (whole percent), at the market or at a limit. */
export interface CloseChoice {
  percent: number;
  price?: string;
}

const TYPES = [
  { value: 'market', label: 'Market' },
  { value: 'limit', label: 'Limit' },
] as const;

/** What closing gives from the entry, about; nothing while a figure is missing. */
function Outcome({ pnl }: Readonly<{ pnl: number | null }>): JSX.Element | null {
  if (pnl === null) return null;
  return (
    <p className="flex justify-between gap-3 text-xs text-zinc-400 tabular-nums">
      <span>From the entry, before fees</span>
      <span className={pnlTone(pnl)}>≈ {signedUsd(pnl)}</span>
    </p>
  );
}

/**
 * How much of a position to close, at the market or at a limit that waits (Agents 8-4d). It only
 * reduces the position, so no passkey: choosing and confirming are the two taps.
 */
export function ClosePosition({
  position,
  market,
  whole,
  onClose,
  onDone,
}: Readonly<{
  position: VenuePositionView;
  market: VenueMarketView | undefined;
  /** The venue only closes all of it, at the market. */
  whole: boolean;
  onClose: (choice: CloseChoice) => Promise<void>;
  /** Closes the panel: done, or changed one's mind. */
  onDone: () => void;
}>): JSX.Element {
  const [type, setType] = useState<'market' | 'limit'>('market');
  const [limit, setLimit] = useState('');
  const [typed, setTyped] = useState<string>('100');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mark = market?.mark ?? null;
  const percent = closeShare(typed);
  const price = type === 'limit' ? limit.trim() : mark;
  const priced = price !== null && isPositive(Number(price));
  const ready = percent !== null && (type === 'market' || priced);
  const part = percent === null ? null : partOf(position.size, percent);
  const confirm = (): void => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    onClose(type === 'limit' ? { percent, price: limit.trim() } : { percent })
      .then(onDone)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
        setBusy(false);
      });
  };
  return (
    <div className="space-y-3 border-t border-zinc-800 pt-3">
      {whole ? null : (
        <Toggle
          label="Close at"
          options={TYPES}
          value={type}
          onChange={(next) => {
            setType(next);
            if (limit === '' && market && mark !== null) setLimit(priceOnVenue(Number(mark), market.price));
          }}
          className="w-fit"
        />
      )}
      {type === 'limit' ? (
        <Field
          label="Limit price (USD)"
          inputMode="decimal"
          autoComplete="off"
          value={limit}
          onChange={(event) => {
            setLimit(event.target.value);
          }}
          hint="It waits for this price or better. Take profits and stops stay on meanwhile."
        />
      ) : null}
      {whole ? null : (
        <>
          <ShareButtons
            label="Share to close"
            all="All"
            pressed={(share) => typed === String(share)}
            onPick={(share) => {
              setTyped(String(share));
            }}
          />
          <Field
            label="Share to close (%)"
            inputMode="numeric"
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
          />
        </>
      )}
      <Outcome pnl={priced && part !== null ? pnlAt(position.side, position.entryPrice, price, part) : null} />
      {percent !== null && percent < 100 ? (
        <p className="text-xs text-zinc-500">
          Its take profits and stops keep their size and never close more than what is left: the first take profit may
          then close it all. TP / SL changes them.
        </p>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="ghost" disabled={busy} onClick={onDone}>
          Back
        </Button>
        <Button variant="danger" busy={busy} disabled={!ready} onClick={confirm}>
          {part === null ? 'Enter 1 to 100' : `Close ${formatAmount(part)} ${coinOf(position.market)}`}
        </Button>
      </div>
    </div>
  );
}
