'use client';

import type { DepositSwapCoinView, DepositSwapView } from '@defigents/api-contract';
import { useEffect, useState, type JSX } from 'react';
import { AddressPanel } from '@/components/agents/receive.tsx';
import { ListTable, ListTableItem } from '@/components/list-table.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Section, ShowMore } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import { amountOf, needsReference, shortfallNote, swapStatusText, type SwapStatusText } from '@/lib/deposit-swap.ts';
import { formatDateTime, formatTime } from '@/lib/format.ts';
import { comesBack, restOf, swapReach, swapSteps, takesTheRest } from '@/lib/swap-steps.ts';
import { useCopy } from '@/lib/use-copy.ts';
import { CoinMark } from './coin-box.tsx';
import { DETAILS, Row, SmallText } from './quote-parts.tsx';
import { ReachBar, StepList, SwapTrack, type KnownSwap } from './swap-progress.tsx';

const TONES: Readonly<Record<SwapStatusText['tone'], string>> = {
  quiet: 'text-sub',
  moving: 'text-accent',
  good: 'text-gain',
  warning: 'text-warn',
};

/** Where a swap stands: one line that changes, and what to do about it when there is something to do. Its steps and transactions are in its panel. */
function StatusLine({ swap, sell, buy }: KnownSwap): JSX.Element {
  const { line, tone, notes } = swapStatusText(swap, sell, buy);
  return (
    <div className="text-sm">
      <p role="status" className={TONES[tone]}>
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
      {swap.status.over || swapReach(swap).percent === 0 ? null : (
        <ReachBar swap={swap} className="mt-2.5 mb-1 max-w-48" />
      )}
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

type ToAddress = KnownSwap & Readonly<{ address: string }>;

function SwapAddress({ sell, address }: ToAddress): JSX.Element {
  return (
    <AddressPanel
      entry={{ address, label: sell.network, networks: `${sell.network} only, for ${sell.symbol}` }}
      name="this swap"
    />
  );
}

/** For who pastes it: typed by hand, a figure may go wrong. */
function CopyAmount({ amount }: Readonly<{ amount: string }>): JSX.Element {
  const { copied, copy } = useCopy(amount);
  return (
    <Button variant={copied ? 'primary' : 'secondary'} onClick={copy} className="w-full">
      {copied ? 'Copied' : 'Copy amount'}
    </Button>
  );
}

/** Where to send, how much exactly and until when. The amount is never rounded: that one is swapped. */
function DepositNow(known: ToAddress): JSX.Element {
  const { swap, sell } = known;
  const amount = fromBaseUnits(swap.sellAmount, sell.decimals);
  return (
    <div className="space-y-4">
      <p className="text-center text-sm text-sub">
        Send exactly
        <span className="block text-xl font-semibold text-ink tabular-nums">
          {amount} {sell.symbol}
        </span>
        on {sell.network}, once, before {formatTime(swap.depositBefore)}
      </p>
      {swap.exactAmount ? <CopyAmount amount={amount} /> : null}
      <SwapAddress {...known} />
      <Alert tone="warning">{shortfallNote(swap)}</Alert>
    </div>
  );
}

/** Where the rest goes, and how much it is, exactly. How long there is stands in the step above. */
function RestNow(known: ToAddress): JSX.Element {
  const { swap, sell } = known;
  const rest = restOf(swap);
  return (
    <div className="space-y-4">
      {rest === null ? null : (
        <p className="text-center text-sm text-sub">
          Still to send
          <span className="block text-xl font-semibold text-ink tabular-nums">
            {fromBaseUnits(rest, sell.decimals)} {sell.symbol}
          </span>
          on {sell.network}, to the same address
        </p>
      )}
      <SwapAddress {...known} />
    </div>
  );
}

/** What there is to send now, if anything. The time for the rest runs from the deposit: the first deadline does not count. */
function ToSend({ closed, ...known }: KnownSwap & Readonly<{ closed: boolean }>): JSX.Element | null {
  const { depositAddress: address, status, fromGasWallet } = known.swap;
  if (address === null) return null;
  if (takesTheRest(known.swap)) return <RestNow {...known} address={address} />;
  const waiting = status.stage === 'waiting' && !fromGasWallet && !closed;
  return waiting ? <DepositNow {...known} address={address} /> : null;
}

/** What is bought: what arrived once it did, before that what was agreed. */
function Bought({ swap, buy }: KnownSwap): JSX.Element {
  const { delivered } = swap.status;
  const expected = amountOf(swap.expectedBuy, buy);
  return (
    <Row label={delivered === null ? 'You receive about' : 'You received'}>
      {delivered === null ? expected : amountOf(delivered, buy)}
      <span className="block text-xs text-mute">
        {delivered === null ? `at least ${amountOf(swap.minBuy, buy)}` : `about ${expected} expected`}
      </span>
    </Row>
  );
}

function Agreed(known: KnownSwap): JSX.Element {
  const { swap } = known;
  const back = comesBack(swap);
  return (
    <dl className={DETAILS}>
      {back ? null : <Bought {...known} />}
      <Row label={back ? 'Refund to' : 'At'}>
        <SmallText value={back ? swap.refundTo : swap.recipient} />
      </Row>
      <Row label="Swap reference">
        <SmallText value={swap.reference} />
      </Row>
    </dl>
  );
}

/**
 * One swap from its deposit to its end, in one panel that keeps its shape: the two coins, the steps, what was agreed.
 * The address stands under its own step, and folds away once the deposit is there.
 */
export function SwapSheet({ onClose, ...known }: KnownSwap & Readonly<{ onClose: () => void }>): JSX.Element {
  const { swap, sell, buy } = known;
  const { stage, over } = swap.status;
  const closed = useIsOver(swap.depositBefore);
  const waiting = stage === 'waiting' && !swap.fromGasWallet;
  return (
    <Sheet open onClose={onClose} title="Your swap">
      <SwapTrack {...known} />
      <p role="status" className="sr-only">
        {swapStatusText(swap, sell, buy).line}
      </p>
      <StepList steps={swapSteps(swap, sell, buy)} now={<ToSend {...known} closed={closed} />} />
      {waiting && (closed || swap.depositAddress === null) ? (
        <Alert tone="warning">This address is closed: do not send anything there. Start a new swap.</Alert>
      ) : null}
      <Agreed {...known} />
      {over || stage === 'incomplete' ? null : (
        <p className="text-center text-xs text-sub">
          You can close this: it goes on by itself, and stays in Your swaps.
        </p>
      )}
    </Sheet>
  );
}

const COLUMNS =
  '@xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_8rem_8rem] @xl:items-start @3xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_12rem_8rem]';

/** One swap: what for what, where it stands, when. On a phone where it stands goes under the rest. */
function SwapRow({ swap, sell, buy, onShow }: KnownSwap & Readonly<{ onShow: () => void }>): JSX.Element {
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
            {formatDateTime(swap.createdAt)}
            {swap.fromGasWallet ? ' · Gas wallet' : ''}
          </span>
        </p>
      </div>
      <div className="@xl:order-last @xl:text-right">
        <Button variant={swap.depositAddress === null ? 'ghost' : 'secondary'} onClick={onShow}>
          {swap.depositAddress === null ? 'Details' : 'Show address'}
        </Button>
      </div>
      <div className="col-span-2 min-w-0 @xl:col-span-1">
        <StatusLine swap={swap} sell={sell} buy={buy} />
      </div>
      <p className="hidden text-ink tabular-nums @xl:block">
        {formatDateTime(swap.createdAt)}
        {swap.fromGasWallet ? <span className="block text-xs text-mute">Gas wallet</span> : null}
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
