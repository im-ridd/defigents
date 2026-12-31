'use client';

import type { SwapReferralPersonView } from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { AddressLine } from '@/components/agents/parts.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Empty, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDate, formatUsd, plural } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { dollarsTyped, paymentProblem, sharePercent } from '@/lib/swap-referrals.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

/** Written down after the money was sent: the app moves none. */
function PaymentForm({
  person,
  onPaid,
}: Readonly<{ person: SwapReferralPersonView; onPaid: () => void }>): JSX.Element {
  const [usd, setUsd] = useState(person.dueUsd);
  const [transaction, setTransaction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const problem = paymentProblem(usd, transaction, person.dueUsd);
  const save = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    const body = {
      usd: dollarsTyped(usd) ?? '',
      address: person.payoutAddress,
      transaction: transaction.trim(),
    };
    try {
      await withReauth(() => api.recordReferralPayment(person.id, body));
      onPaid();
    } catch (failure) {
      setError(failure);
      setBusy(false);
    }
  };
  return (
    <form
      className="space-y-3 border-t border-line pt-4"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <p className="text-sm text-sub">Send the money from your wallet first, then write it here.</p>
      <Field
        label="Paid, in dollars"
        inputMode="decimal"
        value={usd}
        onChange={(event) => {
          setUsd(event.target.value);
        }}
      />
      <Field
        label="Transaction"
        spellCheck={false}
        value={transaction}
        onChange={(event) => {
          setTransaction(event.target.value);
        }}
      />
      {problem !== null && transaction !== '' ? <p className="text-xs text-warn">{problem}</p> : null}
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      <Button type="submit" busy={busy} disabled={problem !== null}>
        Mark as paid
      </Button>
    </form>
  );
}

function Swaps({ personId }: Readonly<{ personId: string }>): JSX.Element {
  const load = useCallback(() => api.swapReferralSwaps(personId), [personId]);
  const { data, error } = useApiData(load, cacheKey('swap-referral-swaps', personId));
  if (data === undefined) {
    return error === undefined ? <Empty>Loading…</Empty> : <Alert tone="error">{errorMessage(error)}</Alert>;
  }
  if (data.swaps.length === 0) return <Empty>No swap yet.</Empty>;
  return (
    <ul className="divide-y divide-line text-sm">
      {data.swaps.map((swap) => (
        <li key={swap.id} className="flex items-baseline justify-between gap-4 py-2">
          <span className="text-sub">{formatDate(swap.bookedAt)}</span>
          <span className="text-right text-sub tabular-nums">
            {sharePercent(swap.shareBps)} of {formatUsd(swap.keptUsd)}{' '}
            <span className="ml-2 text-ink">{formatUsd(swap.owedUsd)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

const DECISIONS: Readonly<Record<SwapReferralPersonView['status'], string>> = {
  waiting: 'Asks for a link. Until you approve it, the swaps made through it do not count.',
  approved: 'Approved: the swaps made through their link count.',
  refused: 'Not approved: the swaps made through their link do not count. What they earned before stays.',
};

/** Whether their link counts: the operator says so, and may change their mind. */
function Approval({
  person: { id, status },
  onDecided,
}: Readonly<{ person: SwapReferralPersonView; onDecided: () => void }>): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const decide = async (approved: boolean): Promise<void> => {
    setBusy(true);
    setError(undefined);
    try {
      // Only approving asks for the passkey.
      await withReauth(() => api.decideSwapReferral(id, approved));
      onDecided();
    } catch (failure) {
      setError(failure);
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-sub">{DECISIONS[status]}</p>
      <div className="flex gap-2">
        {status === 'approved' ? null : (
          <Button busy={busy} onClick={() => void decide(true)}>
            Approve
          </Button>
        )}
        {status === 'refused' ? null : (
          <Button variant="secondary" disabled={busy} onClick={() => void decide(false)}>
            {status === 'waiting' ? 'Refuse' : 'Stop this link'}
          </Button>
        )}
      </div>
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
    </div>
  );
}

/** One person who invites: where to pay them, what for, and the payment once it was made. */
export function PersonSheet({
  person,
  onChanged,
  onClose,
}: Readonly<{ person: SwapReferralPersonView; onChanged: () => void; onClose: () => void }>): JSX.Element {
  return (
    <Sheet open onClose={onClose} title={person.name}>
      <div className="space-y-4">
        <div className="space-y-1">
          <p className="text-2xl font-semibold text-ink tabular-nums">{formatUsd(person.dueUsd)}</p>
          <p className="text-sm text-sub">
            to pay, for {plural(person.swaps, 'swap')}. Paid so far: {formatUsd(person.paidUsd)}.
          </p>
        </div>
        <Approval person={person} onDecided={onChanged} />
        <AddressLine label="Pay to" address={person.payoutAddress} />
        <Swaps personId={person.id} />
        {person.dueUsd === '0' ? null : <PaymentForm person={person} onPaid={onChanged} />}
      </div>
    </Sheet>
  );
}
