'use client';

import type { WalletSummary } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { CopyButton } from '@/components/copy-button.tsx';
import { Badge, Section } from '@/components/ui.tsx';
import { formatAgo, formatDateTime, plural, shortAddress } from '@/lib/format.ts';
import { sumUsd } from '@/lib/wallet-list.ts';
import { walletHref } from '@/lib/wallet-scope.ts';

function ManagedRow({ wallet, value }: Readonly<{ wallet: WalletSummary; value: string | undefined }>): JSX.Element {
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            href={walletHref(wallet.id)}
            className="truncate font-medium text-ink hover:text-accent hover:underline"
          >
            {wallet.label}
          </Link>
          {wallet.tags.map((tag) => (
            <Badge key={tag}>{tag}</Badge>
          ))}
        </div>
        <p className="text-xs text-mute">
          <span className="font-mono text-sub" title={wallet.address}>
            {shortAddress(wallet.address)}
          </span>{' '}
          <CopyButton text={wallet.address} className="-my-0.5" />{' '}
          {wallet.lastSnapshotAt === null ? (
            '· first check in progress…'
          ) : (
            <span title={formatDateTime(wallet.lastSnapshotAt)}>
              · {plural(wallet.activeChains.length, 'network')} · {formatAgo(wallet.lastSnapshotAt)}
            </span>
          )}
          {wallet.historyPending.length > 0 ? ' · reading history…' : ''}
        </p>
      </div>
      <span className="shrink-0 tabular-nums text-ink">{value}</span>
    </li>
  );
}

/** The wallets the platform holds the keys of: only listed here, everything about them is in Agents. */
export function ManagedWallets({
  wallets,
  values,
  format,
}: Readonly<{
  wallets: readonly WalletSummary[];
  values: ReadonlyMap<string, string>;
  format: (usd: string) => string;
}>): JSX.Element {
  const total = sumUsd(wallets.map((w) => values.get(w.id)));
  const sum = total === null ? '' : `${format(total)} · `;
  return (
    <Section
      title="Managed wallets"
      hint={`${sum}The platform holds their keys and can move their funds.`}
      actions={
        <Link href="/agents?tab=wallets" className="text-sm text-accent hover:text-ink">
          Open Agents
        </Link>
      }
    >
      <ul className="divide-y divide-line text-sm">
        {wallets.map((wallet) => {
          const usd = values.get(wallet.id);
          return <ManagedRow key={wallet.id} wallet={wallet} value={usd === undefined ? undefined : format(usd)} />;
        })}
      </ul>
    </Section>
  );
}
