'use client';

import type { ExchangeAccountsResponse, ManualEntriesResponse, WalletSummary } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { ExchangeAccountsList } from '@/components/exchange-accounts.tsx';
import { ListTable } from '@/components/list-table.tsx';
import { ManualEntriesList } from '@/components/manual-entries.tsx';
import { cn, Empty } from '@/components/ui.tsx';
import { sumUsd, type WalletGroup } from '@/lib/wallet-list.ts';
import { WALLET_COLUMNS, WALLET_ROW } from './wallet-columns.ts';
import { WalletRow } from './wallet-row.tsx';

const HEAD = [{ label: 'Name' }, { label: 'Networks' }, { label: 'Checked' }, { label: 'Value' }, { label: '' }];

/** A group of the list, folded by the user; its total in the column of the values. */
function Group({
  title,
  count,
  total,
  children,
}: Readonly<{ title: string; count: number; total: string | null; children: ReactNode }>): JSX.Element {
  return (
    <li>
      <details open className="group">
        <summary
          className={cn(
            WALLET_ROW,
            'cursor-pointer list-none border-b border-line pt-5 pb-2.5 text-sm text-sub hover:text-ink [&::-webkit-details-marker]:hidden',
          )}
        >
          <span className="@xl:col-span-3">
            <span aria-hidden className="mr-1.5 inline-block text-mute transition group-open:rotate-90">
              ›
            </span>
            {title} · {count}
          </span>
          <span className="text-right tabular-nums">{total}</span>
        </summary>
        {children}
      </details>
    </li>
  );
}

/** Every wallet, exchange account and entry by hand, in groups with their totals. */
export function FollowedWallets({
  tenantId,
  groups,
  searching,
  accounts,
  manual,
  manualWallet,
  values,
  format,
  canEdit,
  onChanged,
}: Readonly<{
  tenantId: string;
  groups: readonly WalletGroup[];
  /** Some wallets may be left out by the search. */
  searching: boolean;
  accounts: ExchangeAccountsResponse['accounts'];
  manual: ManualEntriesResponse | undefined;
  manualWallet: WalletSummary | undefined;
  values: ReadonlyMap<string, string>;
  /** A dollar value in the currency chosen on the home page. */
  format: (usd: string) => string;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}>): JSX.Element {
  const totalOf = (usd: string | null | undefined): string | null => (usd ? format(usd) : null);
  const exchangesUsd = sumUsd(accounts.map((a) => (a.walletId === null ? undefined : values.get(a.walletId))));
  const entries = manual?.entries.length ?? 0;
  if (groups.length === 0 && accounts.length === 0 && entries === 0) {
    return <Empty>{searching ? 'No wallet matches the search.' : 'No wallets yet.'}</Empty>;
  }
  return (
    <ListTable columns={WALLET_COLUMNS} head={HEAD}>
      {groups.map((group) => (
        <Group key={group.title} title={group.title} count={group.wallets.length} total={totalOf(group.totalUsd)}>
          <ul className="divide-y divide-line">
            {group.wallets.map((wallet) => (
              <WalletRow
                key={wallet.id}
                wallet={wallet}
                valueUsd={values.get(wallet.id)}
                format={format}
                tenantId={tenantId}
                canEdit={canEdit}
                onChanged={onChanged}
              />
            ))}
          </ul>
        </Group>
      ))}
      {accounts.length > 0 ? (
        <Group title="Exchanges" count={accounts.length} total={totalOf(exchangesUsd)}>
          <ExchangeAccountsList
            tenantId={tenantId}
            accounts={accounts}
            values={values}
            format={format}
            canEdit={canEdit}
            onChanged={onChanged}
          />
        </Group>
      ) : null}
      {entries > 0 ? (
        <Group title="Manual" count={entries} total={totalOf(manualWallet && values.get(manualWallet.id))}>
          <ManualEntriesList tenantId={tenantId} data={manual} canEdit={canEdit} onChanged={onChanged} />
        </Group>
      ) : null}
    </ListTable>
  );
}
