'use client';

import type { DepositSwapCoinView, DepositSwapView } from '@defigents/api-contract';
import { useEffect, useState, type JSX } from 'react';
import { AddressPanel } from '@/components/agents/receive.tsx';
import { ListTable, ListTableItem } from '@/components/list-table.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, cn, Section, ShowMore } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import {
  amountOf,
  needsReference,
  shortfallNote,
  swappedBy,
  swapStatusText,
  type SwapStatusText,
} from '@/lib/deposit-swap.ts';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { formatDateTime, formatTime } from '@/lib/format.ts';
import { CoinMark } from './coin-box.tsx';
import { DETAILS, Row, SmallText } from './quote-parts.tsx';

type KnownSwap = Readonly<{ swap: DepositSwapView; sell: DepositSwapCoinView; buy: DepositSwapCoinView }>;

const TONES: Readonly<Record<SwapStatusText['tone'], string>> = {
  quiet: 'text-sub',
  moving: 'text-accent',
  good: 'text-gain',
  warning: 'text-warn',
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
        <a key={label} href={url} target="_blank" rel="noopener noreferrer" className="text-accent hover:text-ink">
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
        <p key={note} className="text-xs text-sub">
          {note}
        </p>
      ))}
      {needsReference(swap) ? (
        <p className="text-xs text-sub">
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
      <p className="text-center text-sm text-sub">
        Send exactly
        <span className="block text-xl font-semibold text-ink tabular-nums">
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
      <p className="text-center text-xs text-sub">
        This page tells you when the deposit is seen: you can close it, and find the swap again below the form.
      </p>
      <Alert tone="warning">{shortfallNote(swap.signed)}</Alert>
      <dl className={DETAILS}>
        <Row label="You receive about">{amountOf(swap.expectedBuy, buy)}</Row>
        <Row label="At">
          <SmallText value={swap.recipient} />
        </Row>
        <Row label="Swapped by">{swappedBy(swap)}</Row>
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

const COLUMNS =
  '@xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_8rem_8rem] @xl:items-start @3xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_12rem_8rem]';

/** One swap: what for what, where it stands, when. On a phone where it stands goes under the rest. */
function SwapRow({ swap, sell, buy, onShow }: KnownSwap & Readonly<{ onShow: () => void }>): JSX.Element {
  const by = swap.fromGasWallet ? 'Gas wallet' : swappedBy(swap);
  return (
    <ListTableItem columns={COLUMNS}>
      <div className="flex min-w-0 items-center gap-4">
        <span className="hidden shrink-0 items-center gap-3 pr-1 @3xl:flex">
          <CoinMark coin={sell} />
          <CoinMark coin={buy} />
        </span>
        <p className="min-w-0 text-ink tabular-nums">
          <span className="block font-medium">{amountOf(swap.sellAmount, sell)}</span>
          <span className="block text-sub">→ about {amountOf(swap.expectedBuy, buy)}</span>
          <span className="mt-0.5 block text-xs text-mute @xl:hidden">
            {formatDateTime(swap.createdAt)} · {by}
          </span>
        </p>
      </div>
      <div className="@xl:order-last @xl:text-right">
        {swap.depositAddress === null ? null : (
          <Button variant="secondary" onClick={onShow}>
            Show address
          </Button>
        )}
      </div>
      <div className="col-span-2 min-w-0 @xl:col-span-1">
        <StatusLine swap={swap} sell={sell} buy={buy} />
      </div>
      <p className="hidden text-ink tabular-nums @xl:block">
        {formatDateTime(swap.createdAt)}
        <span className="block text-xs text-mute">{by}</span>
      </p>
    </ListTableItem>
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
    <Section title="Your swaps">
      <ListTable
        columns={COLUMNS}
        head={[
          { label: 'Swap' },
          { label: 'Where it stands', align: 'left' },
          { label: 'Opened', align: 'left' },
          { label: '' },
        ]}
      >
        {listed.map((one) => (
          <SwapRow
            key={one.swap.id}
            {...one}
            onShow={() => {
              onShow(one.swap);
            }}
          />
        ))}
      </ListTable>
      <ShowMore
        hidden={known.length - listed.length}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
      />
    </Section>
  );
}
