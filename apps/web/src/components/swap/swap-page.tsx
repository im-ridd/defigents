'use client';

import type {
  DepositSwapCoinView,
  DepositSwapQuoteBody,
  DepositSwapQuoteResponse,
  DepositSwapView,
} from '@defigents/api-contract';
import { useCallback, useMemo, useState, type JSX, type ReactNode } from 'react';
import { BOX, TokenButton, TokenList, valueOf, type TokenRow } from '@/components/agents/swap-parts.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Card, cn, Page } from '@/components/ui.tsx';
import { fromBaseUnits, toBaseUnits } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { bestRoute, firstDraft, flipped, noRouteText, notReady, withCoin, type SwapDraft } from '@/lib/deposit-swap.ts';
import { formatAmount } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData, useApiDataList } from '@/lib/use-api-data.ts';
import { useDebounced } from '@/lib/use-debounced.ts';
import { usePoll } from '@/lib/use-poll.ts';
import { AddressField, useAddressCheck } from './address-field.tsx';
import { OpenSwapSheet } from './open-swap.tsx';
import { DepositSheet, OpenedSwaps } from './opened-swaps.tsx';
import { AllRoutes, QuoteDetails } from './quote-parts.tsx';

/** How long the amount must stay unchanged before it is quoted. */
const PAUSE_MS = 600;
/** The quotes hold for a minute. */
const POLL_MS = 60_000;
/** While a swap is open, its line follows what the worker reads. */
const FOLLOW_MS = 10_000;

const rowOf = (coin: DepositSwapCoinView): TokenRow => ({
  asset: coin.asset,
  symbol: coin.symbol,
  logoUrl: coin.logoUrl,
  chain: coin.chain,
  chainName: coin.network,
  held: null,
  valueUsd: null,
});

interface Quoted {
  /** The quote of what is typed now; undefined while it is asked. */
  readonly quote: DepositSwapQuoteResponse | undefined;
  readonly error: unknown;
  readonly askAgain: () => void;
}

/** The quotes of a swap, asked once it stops changing and again every minute while the page is in view. */
function useQuote(body: DepositSwapQuoteBody | null): Quoted {
  const asked = body === null ? '' : JSON.stringify(body);
  const settled = useDebounced(asked, PAUSE_MS);
  const requests = useMemo(
    () =>
      settled === ''
        ? []
        : [
            {
              key: cacheKey('deposit-swap-quote', settled),
              fetcher: () => api.depositSwapQuote(JSON.parse(settled) as DepositSwapQuoteBody),
            },
          ],
    [settled],
  );
  const { answers, reload } = useApiDataList(requests);
  const tick = useCallback(() => reload(), [reload]);
  usePoll(tick, POLL_MS, settled !== '');
  const askAgain = useCallback(() => {
    void reload();
  }, [reload]);
  const answer = settled === asked ? answers[0] : undefined;
  // A price that could not be read again is not shown as if it still held.
  return { quote: answer?.error === undefined ? answer?.data : undefined, error: answer?.error, askAgain };
}

function CoinBox({
  label,
  caption,
  children,
  coin,
  pickLabel,
  onPick,
}: Readonly<{
  label: ReactNode;
  caption: string;
  children: ReactNode;
  coin: DepositSwapCoinView;
  pickLabel: string;
  onPick: () => void;
}>): JSX.Element {
  return (
    <div className={BOX}>
      <div className="flex items-center justify-between text-sm">
        {label}
        <span className="text-xs text-zinc-400">on {coin.network}</span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        {children}
        <TokenButton row={rowOf(coin)} label={pickLabel} onClick={onPick} />
      </div>
      <p className="mt-1 min-h-4 text-xs text-zinc-400 tabular-nums">{caption}</p>
    </div>
  );
}

function FlipButton({ onFlip }: Readonly<{ onFlip: () => void }>): JSX.Element {
  return (
    <div className="relative z-[1] -my-5 flex justify-center">
      <button
        type="button"
        aria-label="Swap the other way round"
        onClick={onFlip}
        className="grid size-9 place-items-center rounded-xl border-4 border-zinc-950 bg-zinc-800 text-zinc-100 transition hover:bg-zinc-700"
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path
            d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </div>
  );
}

const about = (usd: string | null, money: Money): string => (usd === null ? '' : `≈ ${money.format(usd)}`);

/** What is wrong with the swap typed, or its best route read back. */
function Outcome({
  draft,
  amount,
  quoted: { quote, error },
  sell,
  buy,
  sentUsd,
  money,
}: Readonly<{
  draft: SwapDraft;
  amount: string | null;
  quoted: Quoted;
  sell: DepositSwapCoinView;
  buy: DepositSwapCoinView;
  sentUsd: string | null;
  money: Money;
}>): JSX.Element | null {
  if (amount === null) {
    // Nothing typed yet, or only the start of a number ("0.0").
    if (!/[^0.,\s]/u.test(draft.typed)) return null;
    return <Alert tone="warning">Type an amount with at most {String(sell.decimals)} decimals.</Alert>;
  }
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!quote) return null;
  const best = bestRoute(quote.routes);
  if (!best) return <Alert tone="warning">{noRouteText(quote.missing)}</Alert>;
  return <QuoteDetails route={best} amount={amount} sentUsd={sentUsd} sell={sell} buy={buy} money={money} />;
}

/** The two addresses of the user: where the swap arrives, and where it comes back when it fails. */
function Addresses({
  draft,
  sell,
  buy,
  valid,
  onChange,
}: Readonly<{
  draft: SwapDraft;
  valid: Readonly<Record<'recipient' | 'refundTo', boolean | undefined>>;
  sell: DepositSwapCoinView;
  buy: DepositSwapCoinView;
  onChange: (next: Partial<SwapDraft>) => void;
}>): JSX.Element {
  return (
    <>
      <AddressField
        label={`Where to receive your ${buy.symbol}`}
        hint={`The ${buy.symbol} arrives here, on ${buy.network}.`}
        coin={buy}
        value={draft.recipient}
        valid={valid.recipient}
        onChange={(recipient) => {
          onChange({ recipient });
        }}
      />
      <AddressField
        label="Refund address"
        hint={`If the swap cannot be done, your ${sell.symbol} comes back here. Use a wallet of yours: an exchange may not credit a refund.`}
        coin={sell}
        value={draft.refundTo}
        valid={valid.refundTo}
        onChange={(refundTo) => {
          onChange({ refundTo });
        }}
      />
    </>
  );
}

function ReceivedAmount({ amount, asking }: Readonly<{ amount: string | null; asking: boolean }>): JSX.Element {
  return (
    <output
      htmlFor="deposit-swap-amount"
      aria-busy={asking}
      className={cn(
        'min-w-0 flex-1 truncate text-2xl font-semibold tabular-nums',
        amount === null ? 'text-zinc-600' : 'text-zinc-50',
        asking && 'animate-pulse',
      )}
    >
      {amount === null ? '0.0' : formatAmount(amount)}
    </output>
  );
}

type Side = 'sell' | 'buy';

function SwapForm({
  coins,
  sell,
  buy,
  draft,
  onDraft,
  onOpened,
}: Readonly<{
  coins: readonly DepositSwapCoinView[];
  sell: DepositSwapCoinView;
  buy: DepositSwapCoinView;
  draft: SwapDraft;
  onDraft: (change: (now: SwapDraft) => SwapDraft) => void;
  onOpened: (swap: DepositSwapView) => void;
}>): JSX.Element {
  const money = useMoney();
  const [picking, setPicking] = useState<Side | null>(null);
  const [withFee, setWithFee] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const valid = {
    recipient: useAddressCheck(buy.asset, draft.recipient),
    refundTo: useAddressCheck(sell.asset, draft.refundTo),
  };
  const amount = toBaseUnits(draft.typed, sell.decimals);
  const quoted = useQuote(amount === null ? null : { sell: sell.asset, buy: buy.asset, amount, withFee });
  const { quote } = quoted;
  const best = quote && bestRoute(quote.routes);
  const receives = best ? fromBaseUnits(best.expectedBuy, buy.decimals) : null;
  const sentUsd = amount && valueOf(fromBaseUnits(amount, sell.decimals), quote?.sellPriceUsd ?? null);
  const change = (next: Partial<SwapDraft>): void => {
    onDraft((now) => ({ ...now, ...next }));
  };
  const missing = notReady({ route: best, withFee, ...valid });
  const stopPicking = (): void => {
    setPicking(null);
  };

  return (
    <div className="space-y-4">
      <Card>
        <form
          className="space-y-3"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            if (missing === null) setConfirming(true);
          }}
        >
          <CoinBox
            label={
              <label htmlFor="deposit-swap-amount" className="font-medium text-zinc-200">
                You send
              </label>
            }
            caption={about(sentUsd, money)}
            coin={sell}
            pickLabel="Choose what to send"
            onPick={() => {
              setPicking('sell');
            }}
          >
            <input
              id="deposit-swap-amount"
              inputMode="decimal"
              autoComplete="off"
              value={draft.typed}
              placeholder="0.0"
              onChange={(event) => {
                change({ typed: event.target.value });
              }}
              className="min-w-0 flex-1 bg-transparent text-2xl font-semibold text-zinc-50 tabular-nums placeholder:text-zinc-600 focus:outline-none"
            />
          </CoinBox>
          <FlipButton
            onFlip={() => {
              onDraft(flipped);
            }}
          />
          <CoinBox
            label={<span className="font-medium text-zinc-200">You receive</span>}
            caption={about(valueOf(receives, quote?.buyPriceUsd ?? null), money)}
            coin={buy}
            pickLabel="Choose what to receive"
            onPick={() => {
              setPicking('buy');
            }}
          >
            <ReceivedAmount
              amount={receives}
              asking={amount !== null && quote === undefined && quoted.error === undefined}
            />
          </CoinBox>
          <Outcome
            draft={draft}
            amount={amount}
            quoted={quoted}
            sell={sell}
            buy={buy}
            sentUsd={sentUsd}
            money={money}
          />
          <Addresses draft={draft} sell={sell} buy={buy} valid={valid} onChange={change} />
          <Button type="submit" disabled={missing !== null} className="w-full">
            {missing ?? 'Review the swap'}
          </Button>
        </form>
      </Card>
      {quoted.error === undefined ? (
        <AllRoutes
          quote={quote}
          asking={amount !== null}
          buy={buy}
          sentUsd={sentUsd}
          withFee={withFee}
          onFee={setWithFee}
          onFeeChosen={quoted.askAgain}
          money={money}
        />
      ) : null}
      {confirming && amount !== null ? (
        <OpenSwapSheet
          route={best}
          amount={amount}
          sell={sell}
          buy={buy}
          recipient={draft.recipient.trim()}
          refundTo={draft.refundTo.trim()}
          onOpened={(swap) => {
            setConfirming(false);
            onOpened(swap);
          }}
          onFailed={quoted.askAgain}
          onClose={() => {
            setConfirming(false);
          }}
        />
      ) : null}
      <Sheet open={picking !== null} onClose={stopPicking} title="Choose a coin">
        <TokenList
          title={picking === 'sell' ? 'What to send' : 'What to receive'}
          rows={coins.map(rowOf)}
          chosen={picking === 'sell' ? draft.sell : draft.buy}
          money={money}
          onPick={(asset) => {
            if (picking !== null) onDraft((now) => withCoin(now, picking, asset));
            stopPicking();
          }}
          onBack={stopPicking}
        />
      </Sheet>
    </div>
  );
}

/** The form once the coins are known: it starts on the first two. */
function SwapBody({ coins }: Readonly<{ coins: readonly DepositSwapCoinView[] }>): JSX.Element | null {
  const [draft, setDraft] = useState<SwapDraft>(() => firstDraft(coins));
  const { tenant } = useSession();
  const tenantId = tenant?.id ?? '';
  const load = useCallback(() => api.depositSwaps(tenantId), [tenantId]);
  const opened = useApiData(load, cacheKey('deposit-swaps', tenantId));
  const { reload } = opened;
  const swaps = opened.data?.swaps ?? [];
  const [shown, setShown] = useState<DepositSwapView | null>(null);
  usePoll(reload, FOLLOW_MS, shown !== null || swaps.some(({ status }) => !status.over));
  const show = (swap: DepositSwapView): void => {
    setShown(swap);
    void reload();
  };
  const coinOf = (asset: string): DepositSwapCoinView | undefined => coins.find((c) => c.asset === asset);
  const sell = coinOf(draft.sell);
  const buy = coinOf(draft.buy);
  // As it was just opened, until the list has it with its news.
  const current = shown && (swaps.find(({ id }) => id === shown.id) ?? shown);
  const sent = coinOf(current?.sell ?? '');
  const bought = coinOf(current?.buy ?? '');
  if (!sell || !buy) return null;
  return (
    <div className="space-y-4">
      <SwapForm coins={coins} sell={sell} buy={buy} draft={draft} onDraft={setDraft} onOpened={show} />
      <OpenedSwaps swaps={swaps} coins={coins} onShow={show} />
      {current && sent && bought ? (
        <DepositSheet
          swap={current}
          sell={sent}
          buy={bought}
          onClose={() => {
            setShown(null);
          }}
        />
      ) : null}
      {opened.error === undefined ? null : <Alert tone="error">{errorMessage(opened.error)}</Alert>}
    </div>
  );
}

/** Coins in, other coins out at an address of the user's (ADR 0056). */
export function DepositSwapPage(): JSX.Element {
  const { data, error } = useApiData(api.depositSwapCoins, cacheKey('deposit-swap-coins'));
  return (
    <div className="mx-auto max-w-lg">
      <Page title="Swap" description="From one coin to another, even on different networks, from any wallet.">
        {data ? <SwapBody coins={data.coins} /> : null}
        {!data && error !== undefined ? <Alert tone="error">{errorMessage(error)}</Alert> : null}
        {!data && error === undefined ? <p className="text-sm text-zinc-500">Loading…</p> : null}
      </Page>
    </div>
  );
}
