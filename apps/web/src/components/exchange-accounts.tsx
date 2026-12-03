'use client';

import type { ExchangeAccountsResponse, ExchangeAccountView, ExchangeId } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert, Badge, Button, Card, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatDate } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';

export const EXCHANGE_NAMES: Readonly<Record<ExchangeId, string>> = {
  htx: 'HTX',
  binance: 'Binance',
  bybit: 'Bybit',
  okx: 'OKX',
};
const EXCHANGES = Object.keys(EXCHANGE_NAMES) as ExchangeId[];

const STATUS: Readonly<
  Record<ExchangeAccountView['status'], { label: string; tone: 'neutral' | 'good' | 'warn' | 'bad' }>
> = {
  pending: { label: 'Checking the key', tone: 'neutral' },
  ok: { label: 'Read only', tone: 'good' },
  refused: { label: 'Refused', tone: 'bad' },
  error: { label: 'Not reachable', tone: 'warn' },
};

/** The form: exchange, a name, the key and its secret (and OKX's passphrase). Sealed on arrival. */
function AddAccount({ tenantId, onAdded }: Readonly<{ tenantId: string; onAdded: () => Promise<void> }>) {
  const [exchange, setExchange] = useState<ExchangeId>('htx');
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [secret, setSecret] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const okx = exchange === 'okx';
  const submit = (): void => {
    setBusy(true);
    setError(null);
    const body = {
      exchange,
      label: label.trim() === '' ? EXCHANGE_NAMES[exchange] : label.trim(),
      apiKey: apiKey.trim(),
      secret: secret.trim(),
      ...(okx ? { passphrase } : {}),
    };
    withReauth(() => api.addExchangeAccount(tenantId, body))
      .then(async () => {
        // The key leaves the page as soon as it is stored.
        setApiKey('');
        setSecret('');
        setPassphrase('');
        setLabel('');
        await onAdded();
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const ready = apiKey.trim() !== '' && secret.trim() !== '' && (!okx || passphrase !== '');
  return (
    <form
      className="grid gap-3 sm:grid-cols-2"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="block text-sm">
        <span className="font-medium text-zinc-200">Exchange</span>
        <select
          value={exchange}
          onChange={(event) => {
            setExchange(event.target.value as ExchangeId);
          }}
          className="mt-1.5 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100"
        >
          {EXCHANGES.map((id) => (
            <option key={id} value={id}>
              {EXCHANGE_NAMES[id]}
            </option>
          ))}
        </select>
      </label>
      <Field
        label="Name"
        placeholder={EXCHANGE_NAMES[exchange]}
        maxLength={60}
        value={label}
        onChange={(event) => {
          setLabel(event.target.value);
        }}
      />
      <Field
        label="API key"
        spellCheck={false}
        value={apiKey}
        onChange={(event) => {
          setApiKey(event.target.value);
        }}
      />
      <Field
        label="Secret key"
        type="password"
        spellCheck={false}
        value={secret}
        onChange={(event) => {
          setSecret(event.target.value);
        }}
      />
      {okx ? (
        <Field
          label="Passphrase"
          type="password"
          hint="The one you chose when creating the key on OKX."
          value={passphrase}
          onChange={(event) => {
            setPassphrase(event.target.value);
          }}
        />
      ) : null}
      <div className="sm:col-span-2 flex items-center justify-between gap-3">
        <p className="text-xs text-zinc-500">
          Create a <strong className="text-zinc-300">read-only</strong> key: keys that can withdraw are refused.
        </p>
        <Button type="submit" busy={busy} disabled={!ready}>
          Add
        </Button>
      </div>
      {error ? (
        <div className="sm:col-span-2">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : null}
    </form>
  );
}

function AccountRow({
  account,
  canEdit,
  onRemove,
}: Readonly<{ account: ExchangeAccountView; canEdit: boolean; onRemove: (id: string) => void }>): JSX.Element {
  const status = STATUS[account.status];
  return (
    <li className="flex items-center justify-between gap-3 py-2.5 text-sm">
      <span className="min-w-0">
        <span className="font-medium text-zinc-100">{account.label}</span>
        <span className="block text-xs text-zinc-500">
          {EXCHANGE_NAMES[account.exchange]} · key …{account.keyHint} · added {formatDate(account.createdAt)}
        </span>
        {account.statusDetail ? <span className="block text-xs text-zinc-400">{account.statusDetail}</span> : null}
      </span>
      <span className="flex shrink-0 items-center gap-3">
        <Badge tone={status.tone}>{status.label}</Badge>
        {canEdit ? (
          <button
            type="button"
            className="text-xs text-zinc-500 hover:text-red-300"
            onClick={() => {
              onRemove(account.id);
            }}
          >
            Remove
          </button>
        ) : null}
      </span>
    </li>
  );
}

/**
 * Exchange accounts (Fase 8a, ADR 0027): read-only API keys, sealed for the worker as soon as they
 * arrive and never shown again.
 */
export function ExchangeAccounts({
  tenantId,
  data,
  canEdit,
  onChanged,
}: Readonly<{
  tenantId: string;
  data: ExchangeAccountsResponse | undefined;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}>): JSX.Element {
  const [error, setError] = useState<string | null>(null);
  const remove = (accountId: string): void => {
    if (!window.confirm('Remove this exchange account? Its key is deleted from the app.')) return;
    setError(null);
    api
      .removeExchangeAccount(tenantId, accountId)
      .then(() => onChanged())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      });
  };
  return (
    <Card
      title="Exchange accounts"
      description="Balances and Earn of HTX, Binance, Bybit and OKX through a read-only API key. The key is encrypted for the background worker as soon as it arrives and is never shown again."
    >
      <div className="space-y-4">
        {data && !data.enabled ? (
          <Alert tone="info">Exchange accounts are not enabled on this server yet.</Alert>
        ) : null}
        {canEdit && data?.enabled ? <AddAccount tenantId={tenantId} onAdded={onChanged} /> : null}
        {error ? <Alert tone="error">{error}</Alert> : null}
        {data && data.accounts.length > 0 ? (
          <ul className="divide-y divide-zinc-800">
            {data.accounts.map((a) => (
              <AccountRow key={a.id} account={a} canEdit={canEdit} onRemove={remove} />
            ))}
          </ul>
        ) : null}
      </div>
    </Card>
  );
}
