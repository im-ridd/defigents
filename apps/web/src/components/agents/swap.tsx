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
import { useCallback, useEffect, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { Alert, Button, cn } from '@/components/ui.tsx';
import { fromBaseUnits, sendableAssets, toBaseUnits, type SendableAsset } from '@/lib/agents-send.ts';
import {
  decimalAbove,
  defaultBuy,
  providerName,
  quoteIsStale,
  SLIPPAGE_CHOICES,
  slippageLabel,
  swapBuyAssets,
  swapRate,
  swapSellAssets,
  type SwapAsset,
} from '@/lib/agents-swap.ts';
import { multiplyDecimals } from '@/lib/agents-view.ts';
import { api } from '@/lib/api.ts';
import { formatAmount } from '@/lib/format.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { ChainDot } from './look.tsx';
import { useAgentsPortfolio } from './values.tsx';

/** What the form holds: any change throws the quote away. */
interface Draft {
  sell: string;
  buy: string;
  typed: string;
  slippageBps: number;
}

/** A quote with the request it answers and when it was read. */
interface Quote {
  body: SwapQuoteBody;
  response: SwapQuoteResponse;
  fetchedAt: number;
}

type Ready = { body: SwapQuoteBody; missing?: never } | { body?: never; missing: string };

function requestOf(draft: Draft, sell: SendableAsset | undefined): Ready {
  if (!sell) return { missing: 'Choose what to sell' };
  if (draft.buy === '') return { missing: 'Choose what to buy' };
  const amount = toBaseUnits(draft.typed, sell.decimals);
  if (amount === null) return { missing: `Type an amount, with at most ${String(sell.decimals)} decimals` };
  if (BigInt(amount) > BigInt(toBaseUnits(sell.amount, sell.decimals) ?? '0')) {
    return { missing: 'More than the wallet holds' };
  }
  return {
    body: { chain: sell.chain, sell: sell.asset, buy: draft.buy, amount, slippageBps: draft.slippageBps },
  };
}

/** The dollar value of an exact amount, or null without a price. */
function valueOf(amount: string | null, priceUsd: string | null): string | null {
  return amount === null || priceUsd === null ? null : multiplyDecimals(amount, priceUsd);
}

/** A row of the token lists: logo with its network, symbol, what is held and its value. */
interface TokenRow {
  asset: string;
  symbol: string;
  logoUrl: string | null;
  chain: string;
  chainName: string;
  held: string | null;
  valueUsd: string | null;
}

function TokenList({
  title,
  rows,
  chosen,
  money,
  onPick,
  onBack,
}: Readonly<{
  title: string;
  rows: readonly TokenRow[];
  chosen: string;
  money: Money;
  onPick: (asset: string) => void;
  onBack: () => void;
}>): JSX.Element {
  return (
    <div className="space-y-3">
      <button type="button" onClick={onBack} className="text-sm text-zinc-400 hover:text-zinc-100">
        ← {title}
      </button>
      <ul className="max-h-[60vh] space-y-1.5 overflow-y-auto pr-1">
        {rows.map((row) => (
          <li key={row.asset}>
            <button
              type="button"
              aria-pressed={row.asset === chosen}
              onClick={() => {
                onPick(row.asset);
              }}
              className={cn(
                'flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition',
                row.asset === chosen
                  ? 'border-emerald-400/60 bg-emerald-400/10'
                  : 'border-white/10 bg-white/5 hover:border-white/20',
              )}
            >
              <TokenMark row={row} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-zinc-100">{row.symbol}</span>
                <span className="block truncate text-xs text-zinc-400">{row.chainName}</span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-sm text-zinc-100 tabular-nums">
                  {row.held === null ? '' : formatAmount(row.held)}
                </span>
                <span className="block text-xs text-zinc-400 tabular-nums">
                  {row.valueUsd === null ? '' : money.format(row.valueUsd)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TokenMark({ row }: Readonly<{ row: Pick<TokenRow, 'logoUrl' | 'symbol' | 'chain' | 'chainName'> }>) {
  return (
    <span className="relative shrink-0">
      <TokenLogo url={row.logoUrl} symbol={row.symbol} />
      <span className="absolute -right-1 -bottom-1">
        <ChainDot chainId={row.chain} name={row.chainName} />
      </span>
    </span>
  );
}

/** The token of a box: a button that opens its list. */
function TokenButton({
  row,
  label,
  onClick,
}: Readonly<{ row: TokenRow | undefined; label: string; onClick: () => void }>): JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex shrink-0 items-center gap-2 rounded-full border border-white/10 bg-zinc-900/80 py-1 pr-3 pl-1 text-sm font-medium text-zinc-100 hover:border-white/25"
    >
      {row ? <TokenMark row={row} /> : null}
      <span>{row?.symbol ?? 'Choose'}</span>
      <span aria-hidden className="text-zinc-400">
        ▾
      </span>
    </button>
  );
}

const BOX = 'rounded-xl border border-white/10 bg-white/5 p-3';

function PayBox({
  sell,
  typed,
  money,
  onTyped,
  onPick,
}: Readonly<{
  sell: SendableAsset | undefined;
  typed: string;
  money: Money;
  onTyped: (typed: string) => void;
  onPick: () => void;
}>): JSX.Element {
  const amount = sell && toBaseUnits(typed, sell.decimals) !== null ? typed.trim().replace(',', '.') : null;
  const value = valueOf(amount, sell?.priceUsd ?? null);
  const native = sell?.asset.includes('/slip44:') === true;
  return (
    <div className={BOX}>
      <div className="flex items-center justify-between text-sm">
        <label htmlFor="swap-amount" className="font-medium text-zinc-200">
          You pay
        </label>
        <span className="flex items-center gap-2 text-xs text-zinc-400 tabular-nums">
          {sell ? `${formatAmount(sell.amount)} held` : ''}
          {sell && !native ? (
            <button
              type="button"
              onClick={() => {
                onTyped(sell.amount);
              }}
              className="rounded-full bg-white/10 px-2 py-0.5 font-semibold text-zinc-100 hover:bg-white/15"
            >
              Max
            </button>
          ) : null}
        </span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <input
          id="swap-amount"
          inputMode="decimal"
          autoComplete="off"
          value={typed}
          placeholder="0.0"
          onChange={(event) => {
            onTyped(event.target.value);
          }}
          className="min-w-0 flex-1 bg-transparent text-2xl font-semibold text-zinc-50 tabular-nums placeholder:text-zinc-600 focus:outline-none"
        />
        <TokenButton row={sell && { ...sell, held: sell.amount }} label="Choose what to sell" onClick={onPick} />
      </div>
      <p className="mt-1 min-h-4 text-xs text-zinc-400 tabular-nums">
        {[value === null ? '' : `≈ ${money.format(value)}`, native ? 'Keep some for the network fee' : '']
          .filter((part) => part !== '')
          .join(' · ')}
      </p>
    </div>
  );
}

function ReceiveBox({
  buy,
  chainName,
  chain,
  expected,
  money,
  onPick,
}: Readonly<{
  buy: SwapAsset | undefined;
  chain: string;
  chainName: string;
  /** What the quote expects, in base units; null before a quote. */
  expected: string | null;
  money: Money;
  onPick: () => void;
}>): JSX.Element {
  const amount = buy && expected !== null ? fromBaseUnits(expected, buy.decimals) : null;
  const value = valueOf(amount, buy?.priceUsd ?? null);
  return (
    <div className={BOX}>
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium text-zinc-200">You receive</span>
        <span className="text-xs text-zinc-400 tabular-nums">{buy?.held ? `${formatAmount(buy.held)} held` : ''}</span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-2xl font-semibold tabular-nums',
            amount === null ? 'text-zinc-600' : 'text-zinc-50',
          )}
        >
          {amount === null ? '0.0' : formatAmount(amount)}
        </span>
        <TokenButton
          row={buy && { ...buy, chain, chainName, valueUsd: null }}
          label="Choose what to buy"
          onClick={onPick}
        />
      </div>
      <p className="mt-1 min-h-4 text-xs text-zinc-400 tabular-nums">
        {value === null ? '' : `≈ ${money.format(value)}`}
      </p>
    </div>
  );
}

function SlippageChips({ value, onChange }: Readonly<{ value: number; onChange: (bps: number) => void }>) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-zinc-400">Max slippage</span>
      <div className="flex gap-1.5" role="group" aria-label="Max slippage">
        {SLIPPAGE_CHOICES.map((bps) => (
          <button
            key={bps}
            type="button"
            aria-pressed={bps === value}
            onClick={() => {
              onChange(bps);
            }}
            className={cn(
              'rounded-full px-3 py-1 text-xs font-semibold tabular-nums transition',
              bps === value ? 'bg-emerald-400 text-zinc-950' : 'bg-white/10 text-zinc-100 hover:bg-white/15',
            )}
          >
            {slippageLabel(bps)}
          </button>
        ))}
      </div>
    </div>
  );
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
  change: (next: Partial<Draft>) => void;
  pickSell: (asset: string) => void;
  review: () => void;
  place: () => void;
}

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
  const sell = sells.find((s) => s.asset === draft.sell);
  const buyList = listFor(draft.sell);
  const buy = buyList.find((b) => b.asset === draft.buy);
  const ready = requestOf(draft, sell);
  const change = useCallback((next: Partial<Draft>) => {
    setDraft((now) => ({ ...now, ...next }));
    setQuote(null);
    setError(null);
    setNotice(null);
  }, []);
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
  const review = (): void => {
    if (!body) return;
    run(
      () => api.swapQuote(tenantId, walletId, body),
      (response) => {
        setQuote({ body, response, fetchedAt: Date.now() });
      },
    );
  };
  const place = (): void => {
    if (!quote) return;
    // An old price is never accepted as it is: the quote is read again first.
    if (quoteIsStale(quote.fetchedAt, Date.now())) {
      review();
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
    change,
    pickSell,
    review,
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

function SwapForm({ form, money }: Readonly<{ form: SwapState; money: Money }>): JSX.Element {
  const { draft, sell, buy, quote } = form;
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
  const blocked = overLimit(quote);
  return (
    <form
      className="space-y-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (quote) form.place();
        else form.review();
      }}
    >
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
      <ReceiveBox
        buy={buy}
        chain={sell?.chain ?? ''}
        chainName={sell?.chainName ?? ''}
        expected={quote?.response.expectedBuy ?? null}
        money={money}
        onPick={() => {
          setPicking('buy');
        }}
      />
      <SlippageChips
        value={draft.slippageBps}
        onChange={(slippageBps) => {
          form.change({ slippageBps });
        }}
      />
      {quote && sell && buy ? (
        <QuoteDetails quote={quote} sell={sell} buy={buy} money={money} onRefresh={form.review} />
      ) : null}
      {form.notice ? <Alert tone="info">{form.notice}</Alert> : null}
      {blocked ? <Alert tone="warning">{blocked}</Alert> : null}
      {form.error ? <Alert tone="error">{form.error}</Alert> : null}
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-zinc-500">{form.ready.missing ?? ''}</span>
        <Button type="submit" busy={form.busy} disabled={form.ready.body === undefined || blocked !== undefined}>
          {quote ? 'Swap with passkey' : 'Review'}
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
  if (form.placed) {
    return (
      <div className="space-y-3">
        <Alert tone="success">Swap placed. It starts in a moment: follow it under Swaps.</Alert>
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
  return <SwapForm form={form} money={money} />;
}

/**
 * A swap of a managed wallet (Agents 3-8c): what it holds for a curated token or one it already
 * holds, on the same network. The quote shows the rate and the least it gives; placing it asks for
 * the passkey, and the engine carries it out (approval first when needed).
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
