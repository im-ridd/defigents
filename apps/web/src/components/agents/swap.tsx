'use client';

import type {
  ManagedWalletView,
  SwapOrderView,
  SwapQuoteBody,
  SwapQuoteResponse,
  SwapTokensResponse,
  WalletSummary,
} from '@defigents/api-contract';
import { DEFAULT_SWAP_SLIPPAGE_BPS } from '@defigents/api-contract';
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, cn, Toggle } from '@/components/ui.tsx';
import { fromBaseUnits, sendableAssets, toBaseUnits, type SendableAsset } from '@/lib/agents-send.ts';
import {
  decimalAbove,
  defaultBuy,
  invertedPair,
  providerName,
  quoteIsStale,
  SLIPPAGE_CHOICES,
  slippageLabel,
  swapBuyAssets,
  swapRate,
  swapSellAssets,
  type SwapAsset,
} from '@/lib/agents-swap.ts';
import { api } from '@/lib/api.ts';
import { formatAmount } from '@/lib/format.ts';
import { fundsProblem, spendOf } from '@/lib/funds.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { OrderFields, useSwapOrder, type OrderState, type SwapMode } from './swap-order.tsx';
import { Chips, PayBox, ReceiveBox, TokenList, valueOf } from './swap-parts.tsx';
import { useAgentsPortfolio } from './values.tsx';

/** What the form holds: any change throws the quote away. */
interface Draft {
  sell: string;
  buy: string;
  typed: string;
  slippageBps: number;
}

/**
 * A quote with the request it answers and when it was read. One asked while typing only fills in
 * what is received; Review shows the rest (rate, the least it gives, route, fee) and opens the swap.
 */
interface Quote {
  body: SwapQuoteBody;
  response: SwapQuoteResponse;
  fetchedAt: number;
  reviewed: boolean;
}

/** The request, or why there is none yet; `short` when the wallet lacks the funds (3-10g). */
type Ready =
  { body: SwapQuoteBody; missing?: never; short?: never } | { body?: never; missing: string; short?: boolean };

function requestOf(draft: Draft, sell: SendableAsset | undefined, holdings: readonly SendableAsset[]): Ready {
  if (!sell) return { missing: 'Choose what to sell' };
  if (draft.buy === '') return { missing: 'Choose what to buy' };
  const amount = toBaseUnits(draft.typed, sell.decimals);
  if (amount === null) return { missing: `Type an amount, with at most ${String(sell.decimals)} decimals` };
  const short = fundsProblem(spendOf(sell, BigInt(amount), holdings));
  if (short !== null) return { missing: short, short: true };
  return {
    body: { chain: sell.chain, sell: sell.asset, buy: draft.buy, amount, slippageBps: draft.slippageBps },
  };
}

/** "Updated 12s ago", read again every second; amber once the quote is too old to be placed. */
function QuoteAge({ fetchedAt, onRefresh }: Readonly<{ fetchedAt: number; onRefresh: () => void }>) {
  const [now, setNow] = useState(fetchedAt);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const seconds = Math.max(0, Math.floor((now - fetchedAt) / 1000));
  return (
    <span className="flex items-center gap-2">
      <span className={cn('tabular-nums', quoteIsStale(fetchedAt, now) ? 'text-amber-300' : 'text-zinc-500')}>
        Updated {seconds}s ago
      </span>
      <button type="button" onClick={onRefresh} className="text-emerald-400 hover:text-emerald-300">
        Refresh
      </button>
    </span>
  );
}

/** The quote read back: rate, the least it gives, route, fee and what the swap is worth. */
function QuoteDetails({
  quote,
  sell,
  buy,
  money,
  onRefresh,
}: Readonly<{
  quote: Quote;
  sell: SendableAsset;
  buy: SwapAsset;
  money: Money;
  onRefresh: () => void;
}>): JSX.Element {
  const { response, body } = quote;
  const rate = swapRate(body.amount, sell.decimals, response.expectedBuy, buy.decimals);
  const row = 'flex items-baseline justify-between gap-3 py-1.5';
  return (
    <dl className="divide-y divide-zinc-800 rounded-xl border border-zinc-800 px-3 text-sm">
      <div className={row}>
        <dt className="text-zinc-400">Rate</dt>
        <dd className="text-right text-zinc-100 tabular-nums">
          {rate === null ? '—' : `1 ${sell.symbol} ≈ ${formatAmount(rate)} ${buy.symbol}`}
        </dd>
      </div>
      <div className={row}>
        <dt className="text-zinc-400">At least</dt>
        <dd className="text-right text-zinc-100 tabular-nums">
          {formatAmount(fromBaseUnits(response.minBuy, buy.decimals))} {buy.symbol}
          <span className="block text-xs text-zinc-500">with {slippageLabel(body.slippageBps)} slippage</span>
        </dd>
      </div>
      <div className={row}>
        <dt className="text-zinc-400">Route</dt>
        <dd className="text-right text-zinc-200">
          {providerName(response.provider)} · {sell.chainName}
        </dd>
      </div>
      <div className={row}>
        <dt className="text-zinc-400">Network fee</dt>
        <dd className="text-right text-zinc-200 tabular-nums">
          {response.networkFeeInBuy === null
            ? 'Not estimated'
            : `≈ ${formatAmount(fromBaseUnits(response.networkFeeInBuy, buy.decimals))} ${buy.symbol}`}
          {response.approval ? (
            <span className="block text-xs text-amber-300">+ one approval of {sell.symbol} first</span>
          ) : null}
        </dd>
      </div>
      <div className={row}>
        <dt className="text-zinc-400">Value</dt>
        <dd className="text-right text-zinc-200 tabular-nums">
          {response.valueUsd === null ? 'Unknown' : `≈ ${money.format(response.valueUsd)}`}
          <span className="block text-xs text-zinc-500">limit {money.format(response.maxSwapUsd)} a swap</span>
        </dd>
      </div>
      <div className="flex justify-end py-1.5 text-xs">
        <QuoteAge key={quote.fetchedAt} fetchedAt={quote.fetchedAt} onRefresh={onRefresh} />
      </div>
    </dl>
  );
}

interface SwapState {
  draft: Draft;
  sells: readonly SendableAsset[];
  sell: SendableAsset | undefined;
  buy: SwapAsset | undefined;
  buyList: readonly SwapAsset[];
  ready: Ready;
  quote: Quote | null;
  busy: boolean;
  error: string | null;
  notice: string | null;
  placed: SwapOrderView | null;
  mode: SwapMode;
  setMode: (mode: SwapMode) => void;
  done: (swap: SwapOrderView) => void;
  change: (next: Partial<Draft>) => void;
  pickSell: (asset: string) => void;
  /** Sells what is bought and buys what is sold; null when the wallet holds none of what it buys. */
  invert: (() => void) | null;
  /** Shows the quote in full, reading it again when it is too old. */
  review: () => void;
  /** Reads the quote again and shows it in full. */
  refresh: () => void;
  place: () => void;
}

/** Whether the quote is now too old to be placed. */
function tooOld(quote: Quote): boolean {
  return quoteIsStale(quote.fetchedAt, Date.now());
}

/** How long the amount must stay unchanged before the quote is asked by itself (3-10g). */
const QUOTE_PAUSE_MS = 600;

/** The form's state and its two calls: the quote, then the swap placed with a passkey. */
function useSwap(
  tenantId: string,
  walletId: string,
  sells: readonly SendableAsset[],
  holdings: readonly SendableAsset[],
  offer: SwapTokensResponse,
): SwapState {
  const listFor = useCallback(
    (asset: string | undefined): SwapAsset[] => {
      const sell = sells.find((s) => s.asset === asset);
      return sell ? swapBuyAssets(sell, holdings, offer) : [];
    },
    [sells, holdings, offer],
  );
  const first = sells[0];
  const [draft, setDraft] = useState<Draft>({
    sell: first?.asset ?? '',
    buy: (first && defaultBuy(first, listFor(first.asset))?.asset) ?? '',
    typed: '',
    slippageBps: DEFAULT_SWAP_SLIPPAGE_BPS,
  });
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [placed, setPlaced] = useState<SwapOrderView | null>(null);
  const [mode, setModeNow] = useState<SwapMode>('now');
  const sell = sells.find((s) => s.asset === draft.sell);
  const buyList = listFor(draft.sell);
  const buy = buyList.find((b) => b.asset === draft.buy);
  const ready = requestOf(draft, sell, holdings);
  const change = useCallback((next: Partial<Draft>) => {
    setDraft((now) => ({ ...now, ...next }));
    setQuote(null);
    setError(null);
    setNotice(null);
  }, []);
  const setMode = (next: SwapMode): void => {
    setModeNow(next);
    setQuote(null);
    setError(null);
    setNotice(null);
  };
  const pickSell = (asset: string): void => {
    const picked = sells.find((s) => s.asset === asset);
    const buyNext = picked ? defaultBuy(picked, listFor(asset)) : undefined;
    change({ sell: asset, buy: buyNext?.asset ?? '', typed: '' });
  };
  const run = <T,>(call: () => Promise<T>, done: (result: T) => void): void => {
    setBusy(true);
    setError(null);
    call()
      .then(done)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const { body } = ready;
  // The request now: a quote that comes back for an older one is dropped.
  const bodyKey = body ? JSON.stringify(body) : '';
  const latest = useRef(bodyKey);
  useEffect(() => {
    latest.current = bodyKey;
  }, [bodyKey]);
  const quoteFor = useCallback(
    (request: SwapQuoteBody, reviewed: boolean): void => {
      const key = JSON.stringify(request);
      setBusy(true);
      setError(null);
      api
        .swapQuote(tenantId, walletId, request)
        .then((response) => {
          if (latest.current === key) setQuote({ body: request, response, fetchedAt: Date.now(), reviewed });
        })
        .catch((failure: unknown) => {
          if (latest.current === key) setError(errorMessage(failure));
        })
        .finally(() => {
          setBusy(false);
        });
    },
    [tenantId, walletId],
  );
  const refresh = (): void => {
    if (body) quoteFor(body, true);
  };
  const review = (): void => {
    if (!quote) {
      refresh();
      return;
    }
    // The quote asked while typing is shown in full as it is, unless too old to be placed.
    if (tooOld(quote)) refresh();
    else setQuote({ ...quote, reviewed: true });
  };
  // The quote is asked by itself once the amount stops changing; a failure waits for the next change.
  const waiting = mode === 'now' && bodyKey !== '' && quote === null && error === null;
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => {
      quoteFor(JSON.parse(bodyKey) as SwapQuoteBody, false);
    }, QUOTE_PAUSE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [waiting, bodyKey, quoteFor]);
  const turned = sell && buy ? invertedPair(sell, buy, holdings, offer) : null;
  const invert = turned
    ? (): void => {
        change({ ...turned, typed: '' });
      }
    : null;
  const place = (): void => {
    if (!quote) return;
    // An old price is never accepted as it is: the quote is read again first.
    if (tooOld(quote)) {
      refresh();
      setNotice('The quote was more than 30 seconds old: here is a fresh one. Check it and swap again.');
      return;
    }
    const accepted = { ...quote.body, quotedBuy: quote.response.expectedBuy, minBuy: quote.response.minBuy };
    run(() => withReauth(() => api.placeSwap(tenantId, walletId, accepted)), setPlaced);
  };
  return {
    draft,
    sells,
    sell,
    buy,
    buyList,
    ready,
    quote,
    busy,
    error,
    notice,
    placed,
    mode,
    setMode,
    done: setPlaced,
    change,
    pickSell,
    invert,
    review,
    refresh,
    place,
  };
}

/** Why the swap cannot be placed as quoted, or nothing. */
function overLimit(quote: Quote | null): string | undefined {
  const value = quote?.response.valueUsd;
  if (!quote || value === null || value === undefined) return undefined;
  return decimalAbove(value, quote.response.maxSwapUsd)
    ? 'Worth more than the limit of one swap: lower the amount.'
    : undefined;
}

const MODES: readonly { value: SwapMode; label: string }[] = [
  { value: 'now', label: 'Now' },
  { value: 'limit', label: 'Limit' },
  { value: 'stop', label: 'Stop loss' },
];

/** The part of a swap done now: what the quote gives, the slippage and, once reviewed, the quote read back. */
function NowFields({
  form,
  money,
  onPickBuy,
}: Readonly<{ form: SwapState; money: Money; onPickBuy: () => void }>): JSX.Element {
  const { draft, sell, buy, quote } = form;
  const blocked = overLimit(quote);
  return (
    <>
      <ReceiveBox
        buy={buy}
        chain={sell?.chain ?? ''}
        chainName={sell?.chainName ?? ''}
        amount={quote && buy ? fromBaseUnits(quote.response.expectedBuy, buy.decimals) : null}
        money={money}
        onPick={onPickBuy}
      />
      <Chips
        label="Max slippage"
        choices={SLIPPAGE_CHOICES}
        value={draft.slippageBps}
        format={slippageLabel}
        onChange={(slippageBps) => {
          form.change({ slippageBps });
        }}
      />
      {quote?.reviewed && sell && buy ? (
        <QuoteDetails quote={quote} sell={sell} buy={buy} money={money} onRefresh={form.refresh} />
      ) : null}
      {form.notice ? <Alert tone="info">{form.notice}</Alert> : null}
      {blocked ? <Alert tone="warning">{blocked}</Alert> : null}
      {form.error ? <Alert tone="error">{form.error}</Alert> : null}
    </>
  );
}

/** The submit button and what is still missing, for the mode shown. */
function submitOf(form: SwapState, order: OrderState): { label: string; busy: boolean; missing?: string | undefined } {
  if (form.mode !== 'now') {
    return {
      label: order.reviewing ? 'Place order with passkey' : 'Review',
      busy: order.busy,
      missing: order.ready.missing,
    };
  }
  const blocked = overLimit(form.quote);
  return {
    label: form.quote?.reviewed ? 'Swap with passkey' : 'Review',
    busy: form.busy,
    missing: form.ready.missing ?? (blocked === undefined ? undefined : 'Over the limit'),
  };
}

/** ⇅ between the two boxes: swaps the other way round, off when the wallet holds none of what it buys. */
function FlipButton({ onFlip }: Readonly<{ onFlip: (() => void) | null }>): JSX.Element {
  return (
    <div className="relative z-10 -my-5 flex justify-center">
      <button
        type="button"
        aria-label="Swap the two coins"
        title={onFlip ? 'Swap the two coins' : 'The wallet holds none of the coin bought here'}
        disabled={onFlip === null}
        onClick={onFlip ?? undefined}
        className="grid size-9 place-items-center rounded-xl border-4 border-zinc-950 bg-zinc-800 text-zinc-100 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:text-zinc-600 disabled:hover:bg-zinc-800"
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

function SwapForm({ form, order, money }: Readonly<{ form: SwapState; order: OrderState; money: Money }>): JSX.Element {
  const { draft, sell, quote } = form;
  const [picking, setPicking] = useState<'none' | 'sell' | 'buy'>('none');
  if (picking === 'sell') {
    return (
      <TokenList
        title="What to sell"
        rows={form.sells.map((s) => ({ ...s, held: s.amount }))}
        chosen={draft.sell}
        money={money}
        onPick={(asset) => {
          form.pickSell(asset);
          setPicking('none');
        }}
        onBack={() => {
          setPicking('none');
        }}
      />
    );
  }
  if (picking === 'buy' && sell) {
    return (
      <TokenList
        title={`What to buy on ${sell.chainName}`}
        rows={form.buyList.map((b) => ({
          ...b,
          chain: sell.chain,
          chainName: sell.chainName,
          valueUsd: valueOf(b.held, b.priceUsd),
        }))}
        chosen={draft.buy}
        money={money}
        onPick={(asset) => {
          form.change({ buy: asset });
          setPicking('none');
        }}
        onBack={() => {
          setPicking('none');
        }}
      />
    );
  }
  const pickBuy = (): void => {
    setPicking('buy');
  };
  const submit = submitOf(form, order);
  return (
    <form
      className="space-y-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (form.mode !== 'now') order.submit();
        else if (quote?.reviewed) form.place();
        else form.review();
      }}
    >
      <Toggle label="When to swap" options={MODES} value={form.mode} onChange={form.setMode} className="w-fit" />
      <PayBox
        sell={sell}
        typed={draft.typed}
        money={money}
        onTyped={(typed) => {
          form.change({ typed });
        }}
        onPick={() => {
          setPicking('sell');
        }}
      />
      <FlipButton onFlip={form.invert} />
      {form.mode === 'now' ? (
        <NowFields form={form} money={money} onPickBuy={pickBuy} />
      ) : (
        <OrderFields order={order} sell={sell} buy={form.buy} money={money} onPickBuy={pickBuy} />
      )}
      {form.ready.short === true ? <Alert tone="warning">{form.ready.missing}</Alert> : null}
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-zinc-500">{form.ready.short === true ? '' : (submit.missing ?? '')}</span>
        <Button type="submit" busy={submit.busy} disabled={submit.missing !== undefined}>
          {submit.label}
        </Button>
      </div>
    </form>
  );
}

/** Mounted once the holdings and the offer are known, so the form starts on the first coin. */
function SwapBody({
  tenantId,
  walletId,
  holdings,
  offer,
  money,
  onPlaced,
}: Readonly<{
  tenantId: string;
  walletId: string;
  holdings: readonly SendableAsset[];
  offer: SwapTokensResponse;
  money: Money;
  onPlaced: () => void;
}>): JSX.Element {
  const sells = swapSellAssets(holdings, offer);
  const form = useSwap(tenantId, walletId, sells, holdings, offer);
  const order = useSwapOrder(tenantId, walletId, {
    mode: form.mode,
    sell: form.sell,
    buy: form.buy,
    request: form.ready.body,
    missing: form.ready.missing,
    done: form.done,
  });
  if (form.placed) {
    return (
      <div className="space-y-3">
        <Alert tone="success">
          {form.placed.kind === 'market'
            ? 'Swap placed. It starts in a moment: follow it under Swaps.'
            : 'Order placed. It waits for its price: follow it under Swaps.'}
        </Alert>
        <div className="flex justify-end">
          <Button onClick={onPlaced}>Follow it</Button>
        </div>
      </div>
    );
  }
  if (sells.length === 0) {
    return (
      <p className="text-sm text-zinc-400">
        Nothing to swap yet: this wallet held nothing on a network with swap routes at its last scan.
      </p>
    );
  }
  return <SwapForm form={form} order={order} money={money} />;
}

/**
 * A swap of a managed wallet (Agents 3-8c): what it holds for a curated token or one it already
 * holds, on the same network. The quote shows the rate and the least it gives; placing it asks for
 * the passkey, and the engine carries it out (approval first when needed). A limit or a stop loss
 * (3-9) waits instead for its price, and swaps then at its worst price or better.
 */
export function SwapSheet({
  tenantId,
  wallet,
  readWallets,
  onClose,
  onPlaced,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  /** Its read wallets, one per network: what they held at the last scan is what can be sold. */
  readWallets: readonly WalletSummary[];
  onClose: () => void;
  onPlaced: () => void;
}>): JSX.Element {
  const portfolio = useAgentsPortfolio(tenantId);
  const loadOffer = useCallback(() => api.swapTokens(tenantId), [tenantId]);
  const offer = useApiData(loadOffer, cacheKey('swap-tokens', tenantId));
  const money = useMoney(portfolio.data);
  const failure = portfolio.error ?? offer.error;
  return (
    <Sheet open onClose={onClose} title={`Swap in ${wallet.name}`}>
      {portfolio.data && offer.data ? (
        <SwapBody
          tenantId={tenantId}
          walletId={wallet.id}
          holdings={sendableAssets(portfolio.data, readWallets)}
          offer={offer.data}
          money={money}
          onPlaced={onPlaced}
        />
      ) : (
        <p className="text-sm text-zinc-500">{failure === undefined ? 'Loading…' : errorMessage(failure)}</p>
      )}
    </Sheet>
  );
}
