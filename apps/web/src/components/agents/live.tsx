'use client';

import type { JSX } from 'react';
import { Alert, Badge } from '@/components/ui.tsx';
import { formatAmount } from '@/lib/format.ts';
import type { Arrival } from '@/lib/live-wallet.ts';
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

/** What just came into the wallet, one line per coin. */
export function ArrivalNotice({ arrivals }: Readonly<{ arrivals: readonly Arrival[] }>): JSX.Element | null {
  if (arrivals.length === 0) return null;
  return (
    <Alert tone="success">
      <p className="font-medium">Arrived in this wallet</p>
      <ul className="mt-1 space-y-0.5">
        {arrivals.map((a) => (
          <li key={`${a.assetId}|${a.amount}`} className="break-words tabular-nums">
            +{formatAmount(a.amount)} {a.symbol} on {a.chain}
          </li>
        ))}
      </ul>
    </Alert>
  );
}
