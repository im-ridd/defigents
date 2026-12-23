'use client';

import type { AgentsStatusResponse, WithdrawalAddressView, WithdrawalFamily } from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Badge, Button, Card, Field, SectionTitle } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDateTime } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { AddressLine, SELECT } from './parts.tsx';

const FAMILY_LABEL: Readonly<Record<WithdrawalFamily, string>> = { eip155: 'EVM', solana: 'Solana' };

/** A new address for withdrawals, after a passkey check; usable 24 hours later. */
function AddAddress({
  tenantId,
  open,
  onClose,
  onAdded,
}: Readonly<{ tenantId: string; open: boolean; onClose: () => void; onAdded: () => Promise<void> }>): JSX.Element {
  const [family, setFamily] = useState<WithdrawalFamily>('eip155');
  const [address, setAddress] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (): void => {
    setBusy(true);
    setError(null);
    withReauth(() => api.addWithdrawalAddress(tenantId, { family, address: address.trim(), label: label.trim() }))
      .then(async () => {
        setAddress('');
        setLabel('');
        onClose();
        await onAdded();
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <Sheet open={open} onClose={onClose} title="Add a withdrawal address">
      <form
        className="space-y-3"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label className="block text-sm">
          <span className="font-medium text-zinc-200">Network</span>
          <select
            value={family}
            onChange={(event) => {
              setFamily(event.target.value as WithdrawalFamily);
            }}
            className={SELECT}
          >
            <option value="eip155">EVM (Ethereum, Arbitrum, Base…)</option>
            <option value="solana">Solana</option>
          </select>
        </label>
        <Field
          label="Address"
          value={address}
          spellCheck={false}
          autoCapitalize="none"
          onChange={(event) => {
            setAddress(event.target.value);
          }}
        />
        <Field
          label="Name"
          maxLength={60}
          value={label}
          hint="For example: Ledger, or my exchange deposit address."
          onChange={(event) => {
            setLabel(event.target.value);
          }}
        />
        <Alert tone="info">
          For your safety a new address can receive funds 24 hours after it is added. Only add addresses you control.
        </Alert>
        {error ? <Alert tone="error">{error}</Alert> : null}
        <div className="flex justify-end">
          <Button type="submit" busy={busy} disabled={address.trim() === '' || label.trim() === ''}>
            Add address
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

function AddressRow({
  entry,
  canManage,
  onRemove,
}: Readonly<{
  entry: WithdrawalAddressView;
  canManage: boolean;
  onRemove: (entry: WithdrawalAddressView) => void;
}>): JSX.Element {
  return (
    <li className="space-y-1 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-zinc-100">{entry.label}</span>
        {entry.walletId ? <Badge>Followed wallet</Badge> : null}
        {entry.active ? (
          <Badge tone="good">Ready</Badge>
        ) : (
          <Badge tone="warn">Usable from {formatDateTime(entry.activeFrom)}</Badge>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AddressLine label={FAMILY_LABEL[entry.family]} address={entry.address} />
        {canManage ? (
          <button
            type="button"
            className="text-xs text-zinc-500 hover:text-red-300"
            onClick={() => {
              onRemove(entry);
            }}
          >
            Remove
          </button>
        ) : null}
      </div>
    </li>
  );
}

/**
 * The address book of withdrawals (ADR 0039), under the managed wallets. A managed wallet sends
 * funds only to the other managed wallets and to these addresses, each usable 24 hours after it was
 * added; the read-only wallets of the workspace come in on their own.
 */
export function WithdrawalAddresses({
  tenantId,
  status,
}: Readonly<{ tenantId: string; status: AgentsStatusResponse }>): JSX.Element {
  const load = useCallback(() => api.withdrawalAddresses(tenantId), [tenantId]);
  const { data, error, reload } = useApiData(load, cacheKey('withdrawal-addresses', tenantId));
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const remove = (entry: WithdrawalAddressView): void => {
    if (!window.confirm(`Remove ${entry.label} from the address book? Adding it back means another 24 hours.`)) return;
    setFailure(null);
    api
      .removeWithdrawalAddress(tenantId, entry.id)
      .then(() => reload())
      .catch((cause: unknown) => {
        setFailure(errorMessage(cause));
      });
  };
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  const actions = status.canManage ? (
    <Button
      variant="secondary"
      onClick={() => {
        setAdding(true);
      }}
    >
      Add address
    </Button>
  ) : null;
  return (
    <div className="space-y-4">
      {failure ? <Alert tone="error">{failure}</Alert> : null}
      <Card>
        <SectionTitle
          title="Withdrawal addresses"
          count={data?.addresses.length}
          hint="Managed wallets send funds only to these addresses and to each other."
          actions={actions}
        />
        {data === undefined ? <p className="py-6 text-center text-sm text-zinc-500">Loading…</p> : null}
        {data?.addresses.length === 0 ? (
          <p className="py-6 text-center text-sm text-zinc-500">
            No address yet. Your followed EVM and Solana wallets appear here on their own.
          </p>
        ) : null}
        {data && data.addresses.length > 0 ? (
          <ul className="divide-y divide-zinc-800">
            {data.addresses.map((entry) => (
              <AddressRow key={entry.id} entry={entry} canManage={status.canManage} onRemove={remove} />
            ))}
          </ul>
        ) : null}
      </Card>
      <AddAddress
        tenantId={tenantId}
        open={adding}
        onClose={() => {
          setAdding(false);
        }}
        onAdded={reload}
      />
    </div>
  );
}
