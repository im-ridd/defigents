'use client';

import type { DepositSwapCoinView, DepositSwapView } from '@defigents/api-contract';
import { useEffect, useState, type JSX } from 'react';
import { AddressPanel } from '@/components/agents/receive.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Card, cn, ShowMore } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import { amountOf, needsReference, swapStatusText, type SwapStatusText } from '@/lib/deposit-swap.ts';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { formatDateTime, formatTime } from '@/lib/format.ts';
import { swapProvider } from '@/lib/swap-comparison.ts';
import { DETAILS, Row, SmallText } from './quote-parts.tsx';

type KnownSwap = Readonly<{ swap: DepositSwapView; sell: DepositSwapCoinView; buy: DepositSwapCoinView }>;

const TONES: Readonly<Record<SwapStatusText['tone'], string>> = {
  quiet: 'text-zinc-400',
  moving: 'text-sky-300',
  good: 'text-emerald-300',
  warning: 'text-amber-200',
};

/** The transactions the service told of, each on the explorer of its network. */
function Transactions({ swap: { status }, sell, buy }: KnownSwap): JSX.Element | null {
  const links = [
    { label: 'Deposit', hash: status.depositTx, chain: sell.chain },
    { label: 'Delivery', hash: status.payoutTx, chain: buy.chain },
    { label: 'Refund', hash: status.refundTx, chain: sell.chain },
  ].flatMap(({ label, hash, chain }) => {
    const url = hash === null ? undefined : explorerTxUrl(chain, hash, '');
    return url === undefined ? [] : [{ label, url }];
  });
  if (links.length === 0) return null;
  return (
    <p className="mt-1 flex gap-3 text-xs">
      {links.map(({ label, url }) => (
        <a
          key={label}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-emerald-300 hover:text-emerald-200"
        >
          {label} ↗
        </a>
      ))}
    </p>
  );
}

/** Where a swap stands: one line that changes, and what to do about it when there is something to do. */
function StatusLine({ swap, sell, buy }: KnownSwap): JSX.Element {
  const { line, tone, notes } = swapStatusText(swap, sell, buy);
  return (
    <div className="text-sm">
      <p role="status" className={cn(TONES[tone], tone === 'moving' && 'animate-pulse')}>
        {line}
      </p>
      {notes.map((note) => (
        <p key={note} className="text-xs text-zinc-400">
          {note}
        </p>
      ))}
      {needsReference(swap) ? (
        <p className="text-xs text-zinc-400">
          Reference: <SmallText value={swap.reference} />
        </p>
      ) : null}
      <Transactions swap={swap} sell={sell} buy={buy} />
    </div>
  );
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
function DepositPanel({ swap, sell, buy }: KnownSwap): JSX.Element {
  const closed = useIsOver(swap.depositBefore);
  if (swap.status.stage !== 'waiting') return <StatusLine swap={swap} sell={sell} buy={buy} />;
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
      <p className="text-center text-xs text-zinc-400">
        This page tells you when the deposit is seen: you can close it, and find the swap again below the form.
      </p>
      <Alert tone="warning">
        From an exchange, check that its withdrawal fee is not taken out of the amount: if less arrives, it may come
        back instead of being swapped.
      </Alert>
      <dl className={DETAILS}>
        <Row label="You receive about">{amountOf(swap.expectedBuy, buy)}</Row>
        <Row label="At">
          <SmallText value={swap.recipient} />
        </Row>
        <Row label="Service">{swapProvider(swap.provider)}</Row>
        <Row label="Swap reference">
          <SmallText value={swap.reference} />
        </Row>
      </dl>
    </div>
  );
}

/** The address of one swap; once the deposit is seen, where the swap stands takes its place. */
export function DepositSheet({ onClose, ...known }: KnownSwap & Readonly<{ onClose: () => void }>): JSX.Element {
  const waiting = known.swap.status.stage === 'waiting';
  return (
    <Sheet open onClose={onClose} title={waiting ? `Send your ${known.sell.symbol}` : 'Your swap'}>
      <DepositPanel {...known} />
    </Sheet>
  );
}

/** How many finished swaps show before the rest is asked for. */
const RECENT = 3;

/** The last swaps opened, each with where it stands: the ones still going always, the others only the latest. */
export function OpenedSwaps({
  swaps,
  coins,
  onShow,
}: Readonly<{
  swaps: readonly DepositSwapView[];
  coins: readonly DepositSwapCoinView[];
  onShow: (swap: DepositSwapView) => void;
}>): JSX.Element | null {
  const known = swaps.flatMap((swap) => {
    const sell = coins.find((c) => c.asset === swap.sell);
    const buy = coins.find((c) => c.asset === swap.buy);
    return sell && buy ? [{ swap, sell, buy }] : [];
  });
  const [all, setAll] = useState(false);
  if (known.length === 0) return null;
  const listed = all ? known : known.filter(({ swap }, index) => index < RECENT || !swap.status.over);
  return (
    <Card>
      <h2 className="font-medium text-zinc-100">Your swaps</h2>
      <ul className="mt-2 divide-y divide-zinc-800 text-sm">
        {listed.map(({ swap, sell, buy }) => (
          <li key={swap.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0 lg:grid lg:flex-1 lg:grid-cols-[22rem_minmax(0,1fr)] lg:gap-x-6">
              <p className="text-zinc-100 tabular-nums">
                {amountOf(swap.sellAmount, sell)} → about {amountOf(swap.expectedBuy, buy)}
              </p>
              <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
                <StatusLine swap={swap} sell={sell} buy={buy} />
              </div>
              <p className="mt-1 text-xs text-zinc-500">
                {formatDateTime(swap.createdAt)} · {swapProvider(swap.provider)}
              </p>
            </div>
            {swap.depositAddress === null ? null : (
              <Button
                variant="secondary"
                className="shrink-0"
                onClick={() => {
                  onShow(swap);
                }}
              >
                Show address
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ShowMore
        hidden={known.length - listed.length}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
      />
    </Card>
  );
}
