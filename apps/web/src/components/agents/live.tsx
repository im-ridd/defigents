'use client';

import type { JSX } from 'react';
import { Badge } from '@/components/ui.tsx';
import type { LiveState } from '@/lib/use-live-wallet.ts';

/** Whether the wallet's balances follow the chains by themselves right now; nothing until it is known. */
export function LiveBadge({ state }: Readonly<{ state: LiveState }>): JSX.Element | null {
  if (state === 'starting') return null;
  if (state === 'off') {
    return (
      <span
        className="inline-flex"
        title="The live reading does not answer right now: balances come from the hourly one"
      >
        <Badge>Updated hourly</Badge>
      </span>
    );
  }
  return (
    <span className="inline-flex" title="Balances and prices update by themselves while this page is open">
      <Badge tone="good">
        <span aria-hidden className="mr-1.5 size-1.5 animate-pulse self-center rounded-full bg-current" />
        Live
      </Badge>
    </span>
  );
}
