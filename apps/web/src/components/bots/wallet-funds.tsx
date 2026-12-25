'use client';

import type { JSX } from 'react';
import { Alert } from '@/components/ui.tsx';
import { formatUsd } from '@/lib/format.ts';
import { fundsWarning } from '@/lib/start-bot.ts';
import { useApiData } from '@/lib/use-api-data.ts';
import { useVenueApi } from '@/lib/venue-api.ts';
import { PERP_VENUES } from '@/lib/venues.ts';

/** The venue bots trade on: the only one so far. */
const VENUE = PERP_VENUES.hyperliquid;

/**
 * What a wallet holds on the bots' venue, next to the budget of a live bot. Give it the wallet as `key`:
 * another wallet starts from nothing, never from the funds of the one before.
 */
export function WalletFunds({
  tenantId,
  walletId,
  budget,
}: Readonly<{ tenantId: string; walletId: string; budget: string }>): JSX.Element {
  const calls = useVenueApi(tenantId, walletId, VENUE.slug);
  const { data, error } = useApiData(calls.account, calls.key('account'));
  if (data === undefined) {
    const text =
      error === undefined ? `Reading its funds on ${VENUE.name}…` : `Its funds on ${VENUE.name} cannot be read now.`;
    return <p className="text-xs text-zinc-500">{text}</p>;
  }
  // As the API counts them at the start: the perp account and the USDC on the spot side.
  const funds = Number(data.equity) + Number(data.spotUsdc);
  const warning = fundsWarning(budget, funds);
  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-500">
        {formatUsd(String(funds))} on {VENUE.name}. Wallets that already run a live bot are not listed.
      </p>
      {warning === null ? null : <Alert tone="warning">{warning}</Alert>}
    </div>
  );
}
