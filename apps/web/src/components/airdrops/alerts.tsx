'use client';

import type { AirdropAlertsResponse } from '@defigents/api-contract';
import Link from 'next/link';
import type { JSX } from 'react';
import { AIRDROPS_HREF, alertsWorthShowing } from '@/lib/airdrops.ts';
import { formatUsd } from '@/lib/format.ts';

/** On the home: how many alerts and what the rewards are worth, a way to the airdrops. */
export function AlertsBanner({ data }: Readonly<{ data: AirdropAlertsResponse }>): JSX.Element | null {
  if (!alertsWorthShowing(data)) return null;
  const count = data.alerts.length;
  const noun = count === 1 ? 'alert' : 'alerts';
  const parts = [
    count > 0 ? `${String(count)} airdrop ${noun}` : null,
    Number(data.rewardsValueUsd) > 0 ? `${formatUsd(data.rewardsValueUsd)} in rewards to claim` : null,
  ].filter((part) => part !== null);
  return (
    <Link
      href={AIRDROPS_HREF}
      className="flex items-center justify-between gap-3 rounded-2xl border border-accent/30 bg-accent/10 px-4 py-3 text-sm text-accent hover:bg-accent/15"
    >
      <span>{parts.join(' · ')}</span>
      <span aria-hidden="true">→</span>
    </Link>
  );
}
