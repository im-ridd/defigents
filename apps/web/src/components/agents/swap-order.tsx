'use client';

import type { PlaceSwapOrderBody, SwapOrderView, SwapQuoteBody, SwapTriggerKindView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert } from '@/components/ui.tsx';
import { fromBaseUnits, type SendableAsset } from '@/lib/agents-send.ts';
import {
  orderKindFor,
  orderLabel,
  orderSign,
  orderSlippage,
  orderSlippageChoices,
  parsePrice,
  pricedPair,
  priceNow,
  reachedNow,
  receivedAt,
  slippageLabel,
  worstPriceOf,
  type SwapAsset,
} from '@/lib/agents-swap.ts';
import { api } from '@/lib/api.ts';
import { formatAmount } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { BOX, Chips, ReceiveBox } from './swap-parts.tsx';

/** How the sheet swaps: at once, or when a price is reached (Agents 3-9). */
export type SwapMode = 'now' | 'limit' | 'stop';

/** What an order takes from the swap form: the tokens, the amount, and where it goes once placed. */
export interface OrderSource {
  mode: SwapMode;
  sell: SendableAsset | undefined;
  buy: SwapAsset | undefined;
  /** The swap asked for, once tokens and amount are valid. */
  request: SwapQuoteBody | undefined;
  /** What is still missing from the swap, when `request` is not there. */
  missing: string | undefined;
  done: (swap: SwapOrderView) => void;
}

interface OrderDraft {
  typed: string;
  /** The slippage picked; null keeps the default of the order's kind. */
  slippageBps: number | null;
  days: number;
}

const DAY_CHOICES: readonly number[] = [1, 7, 30];
const START: OrderDraft = { typed: '', slippageBps: null, days: 7 };

type OrderReady = { body: PlaceSwapOrderBody; missing?: never } | { body?: never; missing: string };

export interface OrderState {
  draft: OrderDraft;
  kind: SwapTriggerKindView;
  /** The slippage that sets the worst price: the one picked, or the kind's default. */
  slippageBps: number;
  priced: string;
  other: string;
  trigger: string | null;
  worst: string | null;
  /** The price now from the USD prices of both tokens, when known. */
  now: string | null;
  ready: OrderReady;
  reviewing: boolean;
  busy: boolean;
  error: string | null;
  change: (next: Partial<OrderDraft>) => void;
  submit: () => void;
}

function sameBody(a: PlaceSwapOrderBody | null, b: PlaceSwapOrderBody | undefined): boolean {
  return a !== null && b !== undefined && JSON.stringify(a) === JSON.stringify(b);
}

function orderRequestOf(
  source: OrderSource,
  kind: SwapTriggerKindView,
  trigger: string | null,
  worst: string | null,
  days: number,
): OrderReady {
  const { request } = source;
  if (!request) return { missing: source.missing ?? 'Choose what to swap' };
  if (trigger === null || worst === null) return { missing: 'Type the price that starts it' };
  const { chain, sell, buy, amount } = request;
  return { body: { chain, sell, buy, amount, kind, triggerPrice: trigger, worstPrice: worst, days } };
}

/** The order's state: what fires it and the worst price, reviewed, then placed with a passkey. */
export function useSwapOrder(tenantId: string, walletId: string, source: OrderSource): OrderState {
  const [draft, setDraft] = useState<OrderDraft>(START);
  const [reviewed, setReviewed] = useState<PlaceSwapOrderBody | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { sell, buy } = source;
  const kind = orderKindFor(source.mode === 'stop' ? 'stop' : 'limit', sell?.symbol ?? '', buy?.symbol ?? '');
  const { priced, other } = pricedPair(kind, sell?.symbol ?? '', buy?.symbol ?? '');
  const [pricedUsd, otherUsd] =
    kind === 'limit-buy' ? [buy?.priceUsd, sell?.priceUsd] : [sell?.priceUsd, buy?.priceUsd];
  const trigger = parsePrice(draft.typed);
  const slippageBps = orderSlippage(kind, draft.slippageBps);
  const worst = trigger === null ? null : worstPriceOf(kind, trigger, slippageBps);
  const ready = orderRequestOf(source, kind, trigger, worst, draft.days);
  const reviewing = sameBody(reviewed, ready.body);
  const change = (next: Partial<OrderDraft>): void => {
    setDraft((now) => ({ ...now, ...next }));
    setError(null);
  };
  const submit = (): void => {
    const { body } = ready;
    if (!body) return;
    if (!reviewing) {
      setReviewed(body);
      return;
    }
    setBusy(true);
    setError(null);
    withReauth(() => api.placeSwapOrder(tenantId, walletId, body))
      .then(source.done)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return {
    draft,
    kind,
    slippageBps,
    priced,
    other,
    trigger,
    worst,
    now: priceNow(pricedUsd ?? null, otherUsd ?? null),
    ready,
    reviewing,
    busy,
    error,
    change,
    submit,
  };
}

const HINTS: Readonly<Record<SwapTriggerKindView, (priced: string) => string>> = {
  'limit-sell': (priced) => `Sells when ${priced} reaches your price or more (take profit).`,
  'limit-buy': (priced) => `Buys when ${priced} falls to your price or less.`,
  'stop-loss': (priced) => `Sells when ${priced} falls to your price or less, to cut a loss.`,
};

/** The price that fires the order, with the price now to start from. */
function PriceBox({ order }: Readonly<{ order: OrderState }>): JSX.Element {
  const { now } = order;
  return (
    <div className={BOX}>
      <label htmlFor="order-price" className="text-sm font-medium text-zinc-200">
        When 1 {order.priced} {orderSign(order.kind)}
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input
          id="order-price"
          inputMode="decimal"
          autoComplete="off"
          value={order.draft.typed}
          placeholder={now === null ? '0.0' : formatAmount(now).replaceAll(',', '')}
          onChange={(event) => {
            order.change({ typed: event.target.value });
          }}
          className="min-w-0 flex-1 bg-transparent text-2xl font-semibold text-zinc-50 tabular-nums placeholder:text-zinc-600 focus:outline-none"
        />
        <span className="shrink-0 text-sm font-medium text-zinc-300">{order.other}</span>
      </div>
      <p className="mt-1 flex min-h-4 items-center gap-2 text-xs text-zinc-400 tabular-nums">
        {now === null ? (
          'No price for this pair now'
        ) : (
          <>
            <span>
              Now ≈ {formatAmount(now)} {order.other}
            </span>
            <button
              type="button"
              onClick={() => {
                order.change({ typed: now });
              }}
              className="rounded-full bg-white/10 px-2 py-0.5 font-semibold text-zinc-100 hover:bg-white/15"
            >
              Use
            </button>
          </>
        )}
      </p>
    </div>
  );
}

function daysLabel(days: number): string {
  return days === 1 ? '1 day' : `${String(days)} days`;
}

/** What is about to be placed, read back before the passkey. */
function OrderSummary({
  order,
  amount,
  sell,
  buy,
}: Readonly<{ order: OrderState; amount: string; sell: SendableAsset; buy: SwapAsset }>): JSX.Element | null {
  const { trigger, worst } = order;
  if (trigger === null || worst === null) return null;
  const least = receivedAt(order.kind, amount, worst);
  const row = 'flex items-baseline justify-between gap-3 py-1.5';
  return (
    <dl className="divide-y divide-zinc-800 rounded-xl border border-zinc-800 px-3 text-sm">
      <div className={row}>
        <dt className="text-zinc-400">Order</dt>
        <dd className="text-right text-zinc-100">
          {orderLabel(order.kind)} · {formatAmount(amount)} {sell.symbol} → {buy.symbol}
        </dd>
      </div>
      <div className={row}>
        <dt className="text-zinc-400">Starts when</dt>
        <dd className="text-right text-zinc-100 tabular-nums">
          1 {order.priced} {orderSign(order.kind)} {trigger} {order.other}
        </dd>
      </div>
      <div className={row}>
        <dt className="text-zinc-400">Worst price</dt>
        <dd className="text-right text-zinc-100 tabular-nums">
          1 {order.priced} = {worst} {order.other}
          {least === null ? null : (
            <span className="block text-xs text-zinc-500">
              at least ≈ {formatAmount(least)} {buy.symbol}
            </span>
          )}
        </dd>
      </div>
      <div className={row}>
        <dt className="text-zinc-400">Waits</dt>
        <dd className="text-right text-zinc-200">up to {daysLabel(order.draft.days)}</dd>
      </div>
    </dl>
  );
}

/**
 * The order part of the swap sheet: what it receives at its price, the price that fires it, the
 * room down to the worst price, how long it waits, and the summary once reviewed.
 */
export function OrderFields({
  order,
  sell,
  buy,
  money,
  onPickBuy,
}: Readonly<{
  order: OrderState;
  sell: SendableAsset | undefined;
  buy: SwapAsset | undefined;
  money: Money;
  onPickBuy: () => void;
}>): JSX.Element {
  const { body } = order.ready;
  const amount = body && sell ? fromBaseUnits(body.amount, sell.decimals) : null;
  const atTrigger = amount === null || order.trigger === null ? null : receivedAt(order.kind, amount, order.trigger);
  const already = order.trigger !== null && order.now !== null && reachedNow(order.kind, order.trigger, order.now);
  return (
    <>
      <ReceiveBox
        buy={buy}
        chain={sell?.chain ?? ''}
        chainName={sell?.chainName ?? ''}
        amount={atTrigger}
        caption="At your price"
        money={money}
        onPick={onPickBuy}
      />
      <PriceBox order={order} />
      <p className="text-xs text-zinc-400">{HINTS[order.kind](order.priced)}</p>
      <Chips
        label="Max slippage"
        choices={orderSlippageChoices(order.kind)}
        value={order.slippageBps}
        format={slippageLabel}
        onChange={(slippageBps) => {
          order.change({ slippageBps });
        }}
      />
      <Chips
        label="Waits up to"
        choices={DAY_CHOICES}
        value={order.draft.days}
        format={daysLabel}
        onChange={(days) => {
          order.change({ days });
        }}
      />
      {already ? (
        <Alert tone="info">Already reached at today&apos;s price: it swaps within seconds of being placed.</Alert>
      ) : null}
      {order.reviewing && amount !== null && sell && buy ? (
        <OrderSummary order={order} amount={amount} sell={sell} buy={buy} />
      ) : null}
      {order.error ? <Alert tone="error">{order.error}</Alert> : null}
    </>
  );
}
