'use client';

import type { JSX } from 'react';
import { Alert } from '@/components/ui.tsx';
import { formatUsd } from '@/lib/format.ts';
import { fundsWarning } from '@/lib/start-bot.ts';
import { useApiData } from '@/lib/use-api-data.ts';
import { useVenueApi } from '@/lib/venue-api.ts';
import type { PerpVenue } from '@/lib/venues.ts';

/**
 * What a wallet holds on the venue a live bot will trade on, next to its budget. Give it both as `key`:
 * another wallet or venue starts from nothing, never from the funds of the one before.
 */
export function WalletFunds({
  tenantId,
  walletId,
  venue,
  budget,
}: Readonly<{ tenantId: string; walletId: string; venue: PerpVenue; budget: string }>): JSX.Element {
  const calls = useVenueApi(tenantId, walletId, venue.slug);
  const { data, error } = useApiData(calls.account, calls.key('account'));
  if (data === undefined) {
    const text =
      error === undefined ? `Reading its funds on ${venue.name}…` : `Its funds on ${venue.name} cannot be read now.`;
    return <p className="text-xs text-zinc-500">{text}</p>;
  }
  // As the API counts them at the start: the perp account and the USDC on the spot side.
  const funds = Number(data.equity) + Number(data.spotUsdc);
  const warning = fundsWarning(budget, funds, venue.name);
  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-500">
        {formatUsd(String(funds))} on {venue.name}. Wallets that already run a live bot are not listed.
      </p>
      {warning === null ? null : <Alert tone="warning">{warning}</Alert>}
    </div>
  );
}
