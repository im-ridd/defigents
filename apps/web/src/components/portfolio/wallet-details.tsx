'use client';

import type { WalletSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { Badge, Button, Section } from '@/components/ui.tsx';
import { familyLabel, formatDateTime, plural } from '@/lib/format.ts';

/** The selected wallet: name, network family, full address with copy, freshness. */
export function WalletDetails({ wallet }: Readonly<{ wallet: WalletSummary }>): JSX.Element {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    navigator.clipboard.writeText(wallet.address).then(
      () => {
        setCopied(true);
      },
      () => {
        setCopied(false);
      },
    );
  };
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
        <Button variant="ghost" className="shrink-0 px-2 py-0.5 text-xs" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <p className="mt-3 text-xs text-mute">
        {wallet.lastSnapshotAt === null
          ? 'First check in progress…'
          : `Checked ${formatDateTime(wallet.lastSnapshotAt)} · ${plural(wallet.activeChains.length, 'active network')}`}
      </p>
    </Section>
  );
}
