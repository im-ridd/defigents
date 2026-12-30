'use client';

import type { ManualEntriesResponse, WalletSummary } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { AddExchangeAccount } from '@/components/exchange-accounts.tsx';
import { AddEntry } from '@/components/manual-entries.tsx';
import { Alert, Toggle } from '@/components/ui.tsx';
import { AddWallet } from './add-wallet.tsx';

type AddKind = 'wallet' | 'exchange' | 'manual';
const ADD_OPTIONS: readonly { value: AddKind; label: string }[] = [
  { value: 'wallet', label: 'Wallet' },
  { value: 'exchange', label: 'Exchange' },
  { value: 'manual', label: 'Manual' },
];

export type AddFormsProps = Readonly<{
  tenantId: string;
  wallets: readonly WalletSummary[];
  coins: ManualEntriesResponse['coins'];
  exchangesEnabled: boolean;
  onAdded: () => Promise<void>;
}>;

/** Adding anything in one place: a wallet, an exchange account or coins entered by hand. */
export function AddForms({ tenantId, wallets, coins, exchangesEnabled, onAdded }: AddFormsProps): JSX.Element {
  const [kind, setKind] = useState<AddKind>('wallet');
  return (
    // The forms fold by the room they are given: a side column, or a panel over the page.
    <div className="@container space-y-4">
      <Toggle label="What to add" options={ADD_OPTIONS} value={kind} onChange={setKind} className="w-fit" />
      {kind === 'wallet' ? <AddWallet tenantId={tenantId} wallets={wallets} onAdded={onAdded} /> : null}
      {kind === 'exchange' && exchangesEnabled ? (
        <div className="space-y-3">
          <p className="text-sm text-sub">
            Balances and Earn of HTX, Binance, Bybit and OKX through a read-only API key. The key is encrypted for the
            background worker as soon as it arrives and is never shown again.
          </p>
          <AddExchangeAccount tenantId={tenantId} onAdded={onAdded} />
        </div>
      ) : null}
      {kind === 'exchange' && !exchangesEnabled ? (
        <Alert tone="info">Exchange accounts are not enabled on this server yet.</Alert>
      ) : null}
      {kind === 'manual' ? (
        <div className="space-y-3">
          <p className="text-sm text-sub">
            Coins no network can show, such as Monero (its addresses are private): enter the amount and the day you got
            it, and the value is followed from then on.
          </p>
          <AddEntry tenantId={tenantId} coins={coins} onAdded={onAdded} />
        </div>
      ) : null}
    </div>
  );
}
