'use client';

import type { OwnSwapReferralsResponse, SwapReferralPaymentView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Button, Card, Empty, Field, Stat } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDate, formatUsd, shortAddress } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { linkNote, paymentUrl, referralLink } from '@/lib/swap-referrals.ts';

/** Where they want to be paid: saving it the first time makes the link. */
function AddressForm({
  saved,
  onSaved,
  onCancel,
}: Readonly<{ saved: string | undefined; onSaved: () => void; onCancel?: () => void }>): JSX.Element {
  const [typed, setTyped] = useState(saved ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const address = typed.trim();
  const save = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      await withReauth(() => api.chooseReferralAddress(address));
      onSaved();
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="space-y-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field
        label="Where should we pay you?"
        hint="An address of an EVM network (0x…) or of Solana, in a wallet of yours: not the deposit address of an exchange."
        placeholder="0x… or a Solana address"
        spellCheck={false}
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" busy={busy} disabled={address === '' || address === saved}>
          {saved === undefined ? 'Ask for my link' : 'Save'}
        </Button>
        {onCancel ? (
          <Button variant="secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function LinkLine({ code }: Readonly<{ code: string }>): JSX.Element {
  const [note, setNote] = useState<string | null>(null);
  // Rendered only once the figures are read, so never on the server.
  const link = referralLink(window.location.origin, code);
  const copy = (): void => {
    navigator.clipboard.writeText(link).then(
      () => {
        setNote('Copied');
      },
      () => {
        setNote('Select it and copy it');
      },
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="min-w-0 grow rounded-lg border border-line bg-page px-3 py-2 font-mono text-sm break-all text-ink select-all">
        {link}
      </p>
      <Button onClick={copy}>{note ?? 'Copy'}</Button>
    </div>
  );
}

function Payment({ payment }: Readonly<{ payment: SwapReferralPaymentView }>): JSX.Element {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
      <span className="font-medium text-ink tabular-nums">{formatUsd(payment.usd)}</span>
      <span className="text-sub">
        {formatDate(payment.paidAt)} to {shortAddress(payment.address)}
      </span>
      <a
        href={paymentUrl(payment.transaction)}
        target="_blank"
        rel="noreferrer"
        className="text-accent hover:underline"
      >
        Transaction
      </a>
    </li>
  );
}

function Address({ address, onChanged }: Readonly<{ address: string; onChanged: () => void }>): JSX.Element {
  const [editing, setEditing] = useState(false);
  const close = (): void => {
    setEditing(false);
  };
  if (editing) {
    return (
      <AddressForm
        saved={address}
        onSaved={() => {
          close();
          onChanged();
        }}
        onCancel={close}
      />
    );
  }
  return (
    <p className="text-sm text-sub">
      We pay you at <span className="font-mono break-all text-ink">{address}</span>{' '}
      <button
        type="button"
        onClick={() => {
          setEditing(true);
        }}
        className="text-accent hover:underline"
      >
        Change
      </button>
    </p>
  );
}

/** Their link, what they are owed and what was paid: how many swaps, never whose. */
export function OwnReferrals({
  mine,
  onChanged,
}: Readonly<{ mine: OwnSwapReferralsResponse; onChanged: () => void }>): JSX.Element {
  const { link, swaps, dueUsd, paidUsd, payments } = mine;
  const note = link && linkNote(link.status);
  return (
    <>
      <Card
        title="Your link"
        description="You get a part of our fee on every swap made through your link, your own aside. The price stays the same."
      >
        {link === null ? (
          <AddressForm saved={undefined} onSaved={onChanged} />
        ) : (
          <div className="space-y-4">
            <LinkLine code={link.code} />
            {note === null ? null : <Alert tone="warning">{note}</Alert>}
            <Address address={link.payoutAddress} onChanged={onChanged} />
          </div>
        )}
      </Card>
      {link === null ? null : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Swaps" value={swaps} />
            <Stat label="To receive" value={formatUsd(dueUsd)} />
            <Stat label="Received" value={formatUsd(paidUsd)} />
          </div>
          <Card title="Payments">
            {payments.length === 0 ? (
              <Empty>Nothing was paid yet. We pay by hand, and each payment shows here.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {payments.map((payment) => (
                  <Payment key={payment.transaction} payment={payment} />
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  );
}
