'use client';

import { useCallback, type JSX } from 'react';
import { Alert } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatUsd } from '@/lib/format.ts';
import { fundsWarning } from '@/lib/start-bot.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

/**
 * What a wallet holds on Hyperliquid, next to the budget of a live bot. Give it the wallet as `key`:
 * another wallet starts from nothing, never from the funds of the one before.
 */
export function WalletFunds({
  tenantId,
  walletId,
  budget,
}: Readonly<{ tenantId: string; walletId: string; budget: string }>): JSX.Element {
  const load = useCallback(() => api.hyperliquidAccount(tenantId, walletId), [tenantId, walletId]);
  const { data, error } = useApiData(load, cacheKey('hyperliquid', tenantId, walletId));
  if (data === undefined) {
    const text =
      error === undefined ? 'Reading its funds on Hyperliquid…' : 'Its funds on Hyperliquid cannot be read now.';
    return <p className="text-xs text-zinc-500">{text}</p>;
  }
  // As the API counts them at the start: the perp account and the USDC on the spot side.
  const funds = Number(data.equity) + Number(data.spotUsdc);
  const warning = fundsWarning(budget, funds);
  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-500">
        {formatUsd(String(funds))} on Hyperliquid. Wallets that already run a live bot are not listed.
      </p>
      {warning === null ? null : <Alert tone="warning">{warning}</Alert>}
    </div>
  );
}
