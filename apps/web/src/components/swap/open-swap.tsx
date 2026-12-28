'use client';

import type { DepositSwapCoinView, DepositSwapRouteView, DepositSwapView } from '@defigents/api-contract';
import { useEffect, useState, type JSX } from 'react';
import { AddressPanel } from '@/components/agents/receive.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Card } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { arrivalTime } from '@/lib/deposit-swap.ts';
import { formatAmount, formatDateTime, formatTime } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { swapProvider } from '@/lib/swap-comparison.ts';
import { Row } from './quote-parts.tsx';

const LIST = 'divide-y divide-zinc-800 rounded-xl border border-zinc-800 px-3 text-sm';

const amountOf = (units: string, coin: DepositSwapCoinView): string =>
  `${formatAmount(fromBaseUnits(units, coin.decimals))} ${coin.symbol}`;

function Address({ value }: Readonly<{ value: string }>): JSX.Element {
  return <span className="font-mono text-xs break-all">{value}</span>;
}

/** True from the moment on, also while the page stays open. */
function useIsOver(iso: string): boolean {
  const [over, setOver] = useState(() => Date.now() >= Date.parse(iso));
  useEffect(() => {
    const timer = setTimeout(
      () => {
        setOver(true);
      },
      Math.max(0, Date.parse(iso) - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [iso]);
  return over;
}

/** Where to send, how much exactly and until when. The amount is never rounded: the service swaps that one. */
function DepositPanel({
  swap,
  sell,
  buy,
}: Readonly<{ swap: DepositSwapView; sell: DepositSwapCoinView; buy: DepositSwapCoinView }>): JSX.Element {
  const closed = useIsOver(swap.depositBefore);
  if (swap.depositAddress === null || closed) {
    return <Alert tone="warning">This address is closed: do not send anything there. Start a new swap.</Alert>;
  }
  return (
    <div className="space-y-4">
      <p className="text-center text-sm text-zinc-300">
        Send exactly
        <span className="block text-xl font-semibold text-zinc-50 tabular-nums">
          {fromBaseUnits(swap.sellAmount, sell.decimals)} {sell.symbol}
        </span>
        on {sell.network}, once, before {formatTime(swap.depositBefore)}
      </p>
      <AddressPanel
        entry={{
          address: swap.depositAddress,
          label: sell.network,
          networks: `${sell.network} only, for ${sell.symbol}`,
        }}
        name="this swap"
      />
      <Alert tone="warning">
        From an exchange, check that its withdrawal fee is not taken out of the amount: if less arrives, it may come
        back instead of being swapped.
      </Alert>
      <dl className={LIST}>
        <Row label="You receive about">{amountOf(swap.expectedBuy, buy)}</Row>
        <Row label="At">
          <Address value={swap.recipient} />
        </Row>
        <Row label="Service">{swapProvider(swap.provider)}</Row>
        <Row label="Swap reference">
          <Address value={swap.reference} />
        </Row>
      </dl>
    </div>
  );
}

/** The swap read back before its address is made, and the address once it is. */
export function OpenSwapSheet({
  route,
  amount,
  sell,
  buy,
  recipient,
  refundTo,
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
  onOpened: () => void;
  /** The price may have moved: the quote is asked again. */
  onFailed: () => void;
  onClose: () => void;
}>): JSX.Element {
  const { tenant } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [swap, setSwap] = useState<DepositSwapView | null>(null);
  const open = async (chosen: DepositSwapRouteView, tenantId: string): Promise<void> => {
    setBusy(true);
    setError(undefined);
    const { provider, expectedBuy } = chosen;
    const body = { provider, sell: sell.asset, buy: buy.asset, amount, expectedBuy, recipient, refundTo };
    try {
      setSwap(await withReauth(() => api.openDepositSwap(tenantId, body)));
      onOpened();
    } catch (failure) {
      setError(failure);
      onFailed();
    } finally {
      setBusy(false);
    }
  };
  if (swap) {
    return (
      <Sheet open onClose={onClose} title={`Send your ${sell.symbol}`}>
        <DepositPanel swap={swap} sell={sell} buy={buy} />
      </Sheet>
    );
  }
  return (
    <Sheet open onClose={onClose} title="Review the swap">
      <div className="space-y-4">
        <dl className={LIST}>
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
          <Row label="At">
            <Address value={recipient} />
          </Row>
          <Row label="Refund to">
            <Address value={refundTo} />
          </Row>
          {route ? <Row label="Service">{swapProvider(route.provider)}</Row> : null}
          {route ? <Row label="Arrives in">{arrivalTime(route.seconds)}</Row> : null}
        </dl>
        <Alert tone="warning">
          Check both addresses: a swap cannot be undone. While it swaps, the service holds your coins, not DeFiGents,
          and it may stop them for a check.
        </Alert>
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

/** The last swaps opened: an address still open can be looked at again. */
export function OpenedSwaps({
  swaps,
  coins,
}: Readonly<{ swaps: readonly DepositSwapView[]; coins: readonly DepositSwapCoinView[] }>): JSX.Element | null {
  const [shown, setShown] = useState<string | null>(null);
  const known = swaps.flatMap((swap) => {
    const sell = coins.find((c) => c.asset === swap.sell);
    const buy = coins.find((c) => c.asset === swap.buy);
    return sell && buy ? [{ swap, sell, buy }] : [];
  });
  if (known.length === 0) return null;
  const chosen = known.find(({ swap }) => swap.id === shown);
  const close = (): void => {
    setShown(null);
  };
  return (
    <Card>
      <h2 className="font-medium text-zinc-100">Addresses you asked for</h2>
      <p className="mt-1 text-xs text-zinc-500">
        This page does not follow the deposits yet: look at the receiving wallet to see a swap arrive.
      </p>
      <ul className="mt-2 divide-y divide-zinc-800 text-sm">
        {known.map(({ swap, sell, buy }) => (
          <li key={swap.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 text-zinc-100 tabular-nums">
              {amountOf(swap.sellAmount, sell)} → {amountOf(swap.expectedBuy, buy)}
              <span className="block text-xs text-zinc-500">
                {formatDateTime(swap.createdAt)} · {swapProvider(swap.provider)}
              </span>
            </span>
            {swap.depositAddress === null ? (
              <span className="shrink-0 text-xs text-zinc-500">Address closed</span>
            ) : (
              <Button
                variant="secondary"
                onClick={() => {
                  setShown(swap.id);
                }}
              >
                Show address
              </Button>
            )}
          </li>
        ))}
      </ul>
      {chosen ? (
        <Sheet open onClose={close} title={`Send your ${chosen.sell.symbol}`}>
          <DepositPanel {...chosen} />
        </Sheet>
      ) : null}
    </Card>
  );
}
