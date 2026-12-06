'use client';

import type { FollowedListResponse, FollowedWalletView } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type SubmitEvent, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { shortAddress } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { signed, tone } from '@/lib/pnl.ts';
import { traderHref } from '@/lib/smart-money.ts';
import { Sheet } from '../sheet.tsx';
import { Alert, Badge, Button, Field } from '../ui.tsx';

/** Address and name: the app finds by itself where the wallet is active. */
function FollowForm({
  tenantId,
  full,
  onFollowed,
}: Readonly<{ tenantId: string; full: boolean; onFollowed: () => Promise<void> }>): JSX.Element {
  const [address, setAddress] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const trimmed = address.trim();
    api
      .follow(tenantId, { address: trimmed, label: label.trim() || shortAddress(trimmed) })
      .then(async () => {
        setAddress('');
        setLabel('');
        await onFollowed();
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-zinc-400">
        Paste a 0x address. The app looks for it on Hyperliquid and on the EVM networks by itself.
      </p>
      <form onSubmit={submit} className="grid gap-3">
        <Field
          label="Address"
          value={address}
          onChange={(event) => {
            setAddress(event.target.value);
          }}
          placeholder="0x…"
          autoComplete="off"
          spellCheck={false}
          required
        />
        <Field
          label="Name"
          value={label}
          onChange={(event) => {
            setLabel(event.target.value);
          }}
          placeholder="Optional"
          maxLength={100}
        />
        <Button type="submit" busy={busy} disabled={full || address.trim() === ''}>
          Follow
        </Button>
      </form>
      {error ? <Alert tone="error">{error}</Alert> : null}
    </div>
  );
}

/** Where the reading of a wallet is, when there is nothing to show yet. */
function status(wallet: FollowedWalletView): string | null {
  if (wallet.perp === null && wallet.evm.chains === null) return 'Looking for activity…';
  return null;
}

function PerpSummary({ perp }: Readonly<{ perp: NonNullable<FollowedWalletView['perp']> }>): JSX.Element {
  const money = useMoney();
  const week = perp.pnlWeek === null ? null : money.convert(perp.pnlWeek);
  const month = perp.pnlMonth === null ? null : money.convert(perp.pnlMonth);
  const extra = perp.positions.length > 3 ? ` · +${String(perp.positions.length - 3)}` : '';
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Hyperliquid</p>
      <p className="text-lg font-semibold tabular-nums text-zinc-50">{money.format(perp.accountValue)}</p>
      <p className="text-xs tabular-nums text-zinc-400">
        7d <span className={tone(week)}>{signed(week, money, 'compact')}</span> · 30d{' '}
        <span className={tone(month)}>{signed(month, money, 'compact')}</span>
      </p>
      {perp.positions.length > 0 ? (
        <p className="truncate text-xs text-zinc-400">
          {perp.positions
            .slice(0, 3)
            .map((p) => `${p.coin} ${p.side} ${money.format(p.valueUsd, 'compact')}`)
            .join(' · ')}
          {extra}
        </p>
      ) : (
        <p className="text-xs text-zinc-500">No open positions</p>
      )}
    </div>
  );
}

function EvmSummary({ evm }: Readonly<{ evm: FollowedWalletView['evm'] }>): JSX.Element {
  const money = useMoney();
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">EVM tokens</p>
      <p className="text-sm tabular-nums text-zinc-100">
        {evm.valueUsd === null ? 'Reading…' : money.format(evm.valueUsd)}
      </p>
      <p className="truncate text-xs text-zinc-500">{(evm.chains ?? []).map((c) => c.name).join(', ')}</p>
    </div>
  );
}

function WalletCard({ wallet }: Readonly<{ wallet: FollowedWalletView }>): JSX.Element {
  const { perp, evm } = wallet;
  const hasPerp = perp !== null && (Number(perp.accountValue) > 0 || perp.positions.length > 0);
  const hasEvm = (evm.chains?.length ?? 0) > 0;
  const waiting = status(wallet);
  return (
    <li>
      <Link
        href={traderHref(wallet.address)}
        className="flex h-full flex-col gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 transition hover:border-zinc-700 hover:bg-zinc-900"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-medium text-zinc-100">{wallet.label}</p>
            <p className="truncate font-mono text-xs text-zinc-500">{shortAddress(wallet.address)}</p>
          </div>
          {wallet.error ? <Badge tone="warn">read failed</Badge> : null}
        </div>
        {waiting ? <p className="text-sm text-zinc-400">{waiting}</p> : null}
        {hasPerp ? <PerpSummary perp={perp} /> : null}
        {hasEvm ? <EvmSummary evm={evm} /> : null}
        {!waiting && !hasPerp && !hasEvm ? (
          <p className="text-sm text-zinc-500">No activity found on Hyperliquid or the EVM networks.</p>
        ) : null}
      </Link>
    </li>
  );
}

/** The wallets the workspace follows, and the form to follow one more. */
export function Following({
  tenantId,
  canEdit,
  data,
  onChange,
}: Readonly<{
  tenantId: string;
  canEdit: boolean;
  data: FollowedListResponse;
  onChange: () => Promise<void>;
}>): JSX.Element {
  const full = data.wallets.length >= data.limit;
  const [adding, setAdding] = useState(false);
  const close = (): void => {
    setAdding(false);
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-400">
          {data.wallets.length} of {data.limit} wallets followed{full ? ': stop following one to add another.' : '.'}
        </p>
        {canEdit ? (
          <Button
            variant="secondary"
            className="px-3 py-1.5"
            disabled={full}
            onClick={() => {
              setAdding(true);
            }}
          >
            Follow a wallet
          </Button>
        ) : null}
      </div>
      <Sheet open={adding} onClose={close} title="Follow a wallet">
        <FollowForm
          tenantId={tenantId}
          full={full}
          onFollowed={async () => {
            await onChange();
            close();
          }}
        />
      </Sheet>
      {data.wallets.length > 0 ? (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.wallets.map((w) => (
            <WalletCard key={w.id} wallet={w} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
