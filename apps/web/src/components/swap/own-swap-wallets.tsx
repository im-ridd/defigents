'use client';

import type { OwnSwapsResponse, OwnSwapWalletBody } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { KEPT_WALLETS, keptLines } from '@/lib/own-swaps.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { DETAILS, Row, SmallText } from './quote-parts.tsx';

type Family = OwnSwapWalletBody['family'];
type Place = (typeof KEPT_WALLETS)[number];

function WalletForm({
  place,
  saved,
  onSaved,
  onCancel,
}: Readonly<{ place: Place; saved: string | null; onSaved: () => void; onCancel: () => void }>): JSX.Element {
  const [typed, setTyped] = useState(saved ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const address = typed.trim();
  const save = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      await withReauth(() => api.chooseOwnSwapWallet({ family: place.family, address }));
      onSaved();
    } catch (failure) {
      setError(failure);
      setBusy(false);
    }
  };
  return (
    <form
      className="space-y-3 py-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field
        label={`Your address on ${place.networks}`}
        hint="In a wallet of yours, not the deposit address of an exchange. It holds from the next swap on."
        placeholder={place.placeholder}
        spellCheck={false}
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" busy={busy} disabled={address === '' || address === saved}>
          Save
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function WalletLine({
  place,
  saved,
  onChange,
}: Readonly<{ place: Place; saved: string | null; onChange: () => void }>): JSX.Element {
  return (
    <div className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="text-zinc-400">{place.networks}</p>
        {saved === null ? (
          <p className="text-xs text-amber-200">No address: nothing is kept here</p>
        ) : (
          <SmallText value={saved} />
        )}
      </div>
      <button
        type="button"
        aria-label={`${saved === null ? 'Add' : 'Change'} the address on ${place.networks}`}
        onClick={onChange}
        className="shrink-0 text-emerald-300 hover:text-emerald-200"
      >
        {saved === null ? 'Add' : 'Change'}
      </button>
    </div>
  );
}

/** For the operator: where the gas we put forward comes back, and how much of it did (plan S-3e-2). */
export function OwnSwapWallets({
  wallets,
  kept,
  onSaved,
}: Readonly<Pick<OwnSwapsResponse, 'wallets' | 'kept'> & { onSaved: () => void }>): JSX.Element {
  const [editing, setEditing] = useState<Family>();
  const close = (): void => {
    setEditing(undefined);
  };
  return (
    <div className="space-y-2">
      <h4 className="font-medium text-zinc-200">What comes back to you</h4>
      <p className="text-xs text-zinc-500">
        The gas we pay is already in the price of a swap. After the swap it goes to these addresses, in the coin that
        was sent.
      </p>
      <div className="grid items-start gap-3 lg:grid-cols-2">
        <div className={DETAILS}>
          {KEPT_WALLETS.map((place) =>
            editing === place.family ? (
              <WalletForm
                key={place.family}
                place={place}
                saved={wallets[place.family]}
                onSaved={() => {
                  close();
                  onSaved();
                }}
                onCancel={close}
              />
            ) : (
              <WalletLine
                key={place.family}
                place={place}
                saved={wallets[place.family]}
                onChange={() => {
                  setEditing(place.family);
                }}
              />
            ),
          )}
        </div>
        {kept.length === 0 ? (
          <p className="text-xs text-zinc-500">Nothing came back yet.</p>
        ) : (
          <dl className={DETAILS}>
            {keptLines(kept).map(({ asset, label, gas, fee, swaps }) => (
              <Row key={asset} label={label}>
                {gas === null ? null : <span className="block">{gas} of gas</span>}
                {fee === null ? null : <span className="block">{fee} of our fee</span>}
                <span className="block text-xs text-zinc-500">{swaps}</span>
              </Row>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}
