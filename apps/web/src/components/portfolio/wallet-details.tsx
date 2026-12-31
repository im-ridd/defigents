'use client';

import type { WalletSummary } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { CopyButton } from '@/components/copy-button.tsx';
import { Badge, Section } from '@/components/ui.tsx';
import { familyLabel, formatDateTime, plural } from '@/lib/format.ts';

/** The selected wallet: name, network family, full address with copy, freshness. */
export function WalletDetails({ wallet }: Readonly<{ wallet: WalletSummary }>): JSX.Element {
  return (
    <Section
      title={wallet.label}
      actions={
        <Link href="/" className="text-sm text-accent hover:text-ink">
          All wallets
        </Link>
      }
    >
      <div className="flex flex-wrap gap-2">
        <Badge>{familyLabel(wallet.family, wallet.address)}</Badge>
        {wallet.managedWalletId === null ? null : (
          <Link href="/agents?tab=wallets">
            <Badge>Agents · not in the total</Badge>
          </Link>
        )}
        {wallet.tags.map((tag) => (
          <Badge key={tag}>{tag}</Badge>
        ))}
      </div>
      <div className="mt-3 flex items-start gap-2">
        <code className="min-w-0 flex-1 break-all font-mono text-xs text-sub">{wallet.address}</code>
        <CopyButton text={wallet.address} />
      </div>
      <p className="mt-3 text-xs text-mute">
        {wallet.lastSnapshotAt === null
          ? 'First check in progress…'
          : `Checked ${formatDateTime(wallet.lastSnapshotAt)} · ${plural(wallet.activeChains.length, 'active network')}`}
      </p>
    </Section>
  );
}
