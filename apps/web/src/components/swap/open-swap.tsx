'use client';

import type { DepositSwapCoinView, DepositSwapRouteView, DepositSwapView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { amountOf, arrivalTime, contractOf, custodyNote, priceWarning, swappedBy } from '@/lib/deposit-swap.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { swapProvider } from '@/lib/swap-comparison.ts';
import { keptReferralCode } from '@/lib/swap-referrals.ts';
import { DETAILS, Row, SmallText } from './quote-parts.tsx';

/** The swap read back before its address is made. */
export function OpenSwapSheet({
  route,
  amount,
  sell,
  buy,
  recipient,
  refundTo,
  unsure,
  onOpened,
  onFailed,
  onClose,
}: Readonly<{
  /** The latest quote; undefined while it is asked again. */
  route: DepositSwapRouteView | undefined;
  amount: string;
  sell: DepositSwapCoinView;
  buy: DepositSwapCoinView;
  recipient: string;
  refundTo: string;
  /** Why the token bought could be taken for another, when it could. */
  unsure: string | null;
  onOpened: (swap: DepositSwapView) => void;
  /** The price may have moved: the quote is asked again. */
  onFailed: () => void;
  onClose: () => void;
}>): JSX.Element {
  const { tenant } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const open = async (chosen: DepositSwapRouteView, tenantId: string): Promise<void> => {
    setBusy(true);
    setError(undefined);
    const { provider, expectedBuy } = chosen;
    const code = keptReferralCode();
    const referral = code === null ? {} : { referral: code };
    const body = { provider, sell: sell.asset, buy: buy.asset, amount, expectedBuy, recipient, refundTo, ...referral };
    try {
      onOpened(await withReauth(() => api.openDepositSwap(tenantId, body)));
    } catch (failure) {
      setError(failure);
      onFailed();
    } finally {
      setBusy(false);
    }
  };
  const warning = route ? priceWarning(route, buy.symbol) : null;
  return (
    <Sheet open onClose={onClose} title="Review the swap">
      <div className="space-y-4">
        <dl className={DETAILS}>
          <Row label="You send">
            {fromBaseUnits(amount, sell.decimals)} {sell.symbol}
            <span className="block text-xs text-zinc-500">on {sell.network}</span>
          </Row>
          <Row label="You receive about">
            {route ? amountOf(route.expectedBuy, buy) : 'Asking…'}
            <span className="block text-xs text-zinc-500">
              {route ? `at least ${amountOf(route.minBuy, buy)}, ` : ''}on {buy.network}
            </span>
          </Row>
          {unsure === null ? null : (
            <Row label="Its contract">
              <SmallText value={contractOf(buy.asset) ?? ''} />
            </Row>
          )}
          <Row label="At">
            <SmallText value={recipient} />
          </Row>
          <Row label="Refund to">
            <SmallText value={refundTo} />
          </Row>
          {route ? <Row label="Swapped by">{swappedBy(route)}</Row> : null}
          {route ? <Row label="Arrives in">{arrivalTime(route.seconds)}</Row> : null}
        </dl>
        {route?.pricedOnArrival ? (
          <p className="text-xs text-zinc-400">
            {swapProvider(route.provider)} works the price out again when your deposit arrives: these amounts can still
            change a little until then.
          </p>
        ) : null}
        {unsure === null ? null : <Alert tone="warning">{unsure}</Alert>}
        {warning === null ? null : <Alert tone="warning">{warning}</Alert>}
        <Alert tone="warning">{custodyNote(route?.signed ?? false)}</Alert>
        {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
        <Button
          className="w-full"
          busy={busy}
          disabled={route === undefined || !tenant}
          onClick={() => {
            if (route && tenant) void open(route, tenant.id);
          }}
        >
          Get the deposit address
        </Button>
      </div>
    </Sheet>
  );
}
