'use client';

import type { DepositSwapCoinView, DepositSwapView } from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { valueOf } from '@/components/agents/swap-parts.tsx';
import { Alert, Button, Card } from '@/components/ui.tsx';
import { fromBaseUnits, toBaseUnits } from '@/lib/agents-send.ts';
import {
  bestRoute,
  flipped,
  noRouteText,
  notReady,
  priceWarning,
  refundOf,
  shareAddress,
  withCoin,
  type SwapDraft,
} from '@/lib/deposit-swap.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { useAddressCheck } from './address-field.tsx';
import { CoinBox, FlipButton, ReceivedAmount } from './coin-box.tsx';
import { CoinPicker } from './coin-picker.tsx';
import { OpenSwapSheet } from './open-swap.tsx';
import { OperatorPanel, QuotePanel, QuoteSummary } from './quote-parts.tsx';
import { SwapAddresses, type CheckedAddresses } from './swap-addresses.tsx';
import { useQuote, type Quoted } from './use-quote.ts';

const about = (usd: string | null, money: Money): string => (usd === null ? '' : `≈ ${money.format(usd)}`);

/** What is wrong with the swap typed, or with the price of its best route. */
function OutcomeNote({
  draft,
  amount,
  quoted: { quote, error },
  sell,
  buy,
}: Readonly<{
  draft: SwapDraft;
  amount: string | null;
  quoted: Quoted;
  sell: DepositSwapCoinView;
  buy: DepositSwapCoinView;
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
  const warning = priceWarning(best.cost, buy.symbol);
  return warning === null ? null : <Alert tone="warning">{warning}</Alert>;
}

/** The addresses of the draft, checked; one that serves for both is checked once. */
function useCheckedAddresses(draft: SwapDraft): CheckedAddresses {
  const same = draft.sameRefund && shareAddress(draft.sell, draft.buy);
  const recipient = useAddressCheck(draft.buy, draft.recipient);
  const refundTo = useAddressCheck(draft.sell, same ? '' : draft.refundTo);
  return { recipient, refundTo: same ? recipient : refundTo };
}

type Side = 'sell' | 'buy';

export function SwapForm({
  coins,
  sell,
  buy,
  draft,
  onDraft,
  onOpened,
  children,
}: Readonly<{
  coins: readonly DepositSwapCoinView[];
  sell: DepositSwapCoinView;
  buy: DepositSwapCoinView;
  draft: SwapDraft;
  onDraft: (change: (now: SwapDraft) => SwapDraft) => void;
  onOpened: (swap: DepositSwapView) => void;
  /** What stands between the form and what only the operator sees. */
  children: ReactNode;
}>): JSX.Element {
  const money = useMoney();
  const [picking, setPicking] = useState<Side | null>(null);
  const [withFee, setWithFee] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const valid = useCheckedAddresses(draft);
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

  return (
    <div className="space-y-4">
      <Card>
        <form
          className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:grid-rows-[auto_auto_1fr] lg:gap-x-8 lg:gap-y-6"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            if (missing === null) setConfirming(true);
          }}
        >
          <div className="space-y-3 lg:col-span-2 lg:grid lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-center lg:space-y-0">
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
                className="min-w-0 flex-1 bg-transparent text-2xl font-semibold text-zinc-50 tabular-nums placeholder:text-zinc-600 focus:outline-none lg:text-3xl"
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
          </div>
          {/* On a phone one item after the other; on a computer what the swap gives stands beside the addresses. */}
          <div className="contents lg:col-start-2 lg:block lg:space-y-4">
            {amount !== null && best ? (
              <QuoteSummary route={best} amount={amount} sentUsd={sentUsd} sell={sell} buy={buy} money={money} />
            ) : null}
            <QuotePanel route={best} amount={amount} sentUsd={sentUsd} sell={sell} buy={buy} money={money} />
            <OutcomeNote draft={draft} amount={amount} quoted={quoted} sell={sell} buy={buy} />
          </div>
          <div className="space-y-4 lg:col-start-1 lg:row-span-2 lg:row-start-2 lg:space-y-5">
            <SwapAddresses draft={draft} sell={sell} buy={buy} valid={valid} onChange={change} />
          </div>
          <Button
            type="submit"
            disabled={missing !== null}
            className="w-full self-start lg:col-start-2 lg:row-start-3 lg:py-3"
          >
            {missing ?? 'Review the swap'}
          </Button>
        </form>
      </Card>
      {children}
      <OperatorPanel
        quote={quote}
        asking={amount !== null && quoted.error === undefined}
        buy={buy}
        sentUsd={sentUsd}
        withFee={withFee}
        onFee={setWithFee}
        onChosen={quoted.askAgain}
        money={money}
      />
      {confirming && amount !== null ? (
        <OpenSwapSheet
          route={best}
          amount={amount}
          sell={sell}
          buy={buy}
          recipient={draft.recipient.trim()}
          refundTo={refundOf(draft).trim()}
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
      {picking === null ? null : (
        <CoinPicker
          title={picking === 'sell' ? 'What do you send?' : 'What do you want to receive?'}
          coins={coins.filter(({ offered }) => offered)}
          chosen={draft[picking]}
          onPick={(asset) => {
            onDraft((now) => withCoin(now, picking, asset));
            setPicking(null);
          }}
          onClose={() => {
            setPicking(null);
          }}
        />
      )}
    </div>
  );
}
