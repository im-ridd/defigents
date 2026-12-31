'use client';

import type { OwnSwapReferralsResponse, SwapReferralPaymentView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { ListTable, ListTableItem } from '@/components/list-table.tsx';
import { Alert, Button, Empty, Field, Section, Stat, WorkArea } from '@/components/ui.tsx';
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

const COLUMNS = '@xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_7rem]';

function Payment({ payment }: Readonly<{ payment: SwapReferralPaymentView }>): JSX.Element {
  const when = formatDate(payment.paidAt);
  const where = shortAddress(payment.address);
  return (
    <ListTableItem columns={COLUMNS}>
      <div className="min-w-0">
        <p className="font-medium text-ink tabular-nums">{formatUsd(payment.usd)}</p>
        <p className="text-xs text-sub @xl:hidden">
          {when} to {where}
        </p>
      </div>
      <p className="hidden text-ink @xl:block">{when}</p>
      <p className="hidden font-mono text-xs text-sub @xl:block">{where}</p>
      <a
        href={paymentUrl(payment.transaction)}
        target="_blank"
        rel="noopener noreferrer"
        className="text-right text-accent hover:text-ink"
      >
        Transaction ↗
      </a>
    </ListTableItem>
  );
}

function Payments({ payments }: Readonly<Pick<OwnSwapReferralsResponse, 'payments'>>): JSX.Element {
  return (
    <Section title="Payments">
      {payments.length === 0 ? (
        <Empty>Nothing was paid yet. We pay by hand, and each payment shows here.</Empty>
      ) : (
        <ListTable
          columns={COLUMNS}
          head={[{ label: 'Paid' }, { label: 'When', align: 'left' }, { label: 'To', align: 'left' }, { label: '' }]}
        >
          {payments.map((payment) => (
            <Payment key={payment.transaction} payment={payment} />
          ))}
        </ListTable>
      )}
    </Section>
  );
}

type Changed = Readonly<{ onChanged: () => void }>;

function Address({ address, onChanged }: Changed & Readonly<{ address: string }>): JSX.Element {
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

function YourLink({ link, onChanged }: Pick<OwnSwapReferralsResponse, 'link'> & Changed): JSX.Element {
  if (link === null) return <AddressForm saved={undefined} onSaved={onChanged} />;
  const note = linkNote(link.status);
  return (
    <div className="space-y-4">
      <LinkLine code={link.code} />
      {note === null ? null : <Alert tone="warning">{note}</Alert>}
      <Address address={link.payoutAddress} onChanged={onChanged} />
    </div>
  );
}

/** Their link, what they are owed and what was paid: how many swaps, never whose. */
export function OwnReferrals({ mine, onChanged }: Changed & Readonly<{ mine: OwnSwapReferralsResponse }>): JSX.Element {
  const { link, swaps, dueUsd, paidUsd, payments } = mine;
  return (
    <div className="space-y-8">
      <WorkArea>
        <div className="grid grid-cols-1 gap-x-12 gap-y-8 @3xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <Section title="Your link">
            {/* What there is to know before asking for one: what it earns, and that nobody pays more for it. */}
            <p className="mb-4 text-sm text-sub">
              You get a part of our fee on every swap made through your link, your own aside. The price stays the same.
            </p>
            <YourLink link={link} onChanged={onChanged} />
          </Section>
          {link === null ? null : (
            <div className="grid grid-cols-3 content-center gap-4 @3xl:grid-cols-1 @3xl:gap-6 @3xl:border-l @3xl:border-line @3xl:pl-10">
              <Stat compact label="To receive" value={formatUsd(dueUsd)} />
              <Stat compact label="Received" value={formatUsd(paidUsd)} />
              <Stat compact label="Swaps" value={swaps} />
            </div>
          )}
        </div>
      </WorkArea>
      {link === null ? null : <Payments payments={payments} />}
    </div>
  );
}
