'use client';

import type {
  AgentOperationView,
  ManagedWalletView,
  TransferBody,
  TransferQuoteResponse,
  WalletSummary,
  WithdrawalAddressView,
} from '@defigents/api-contract';
import { useCallback, useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { TokenLogo } from '@/components/token-logo.tsx';
import { Alert, Button, cn } from '@/components/ui.tsx';
import {
  allowedDestinations,
  feeCoin,
  fromBaseUnits,
  sendableAssets,
  toBaseUnits,
  type Destination,
  type SendableAsset,
} from '@/lib/agents-send.ts';
import { multiplyDecimals } from '@/lib/agents-view.ts';
import { api } from '@/lib/api.ts';
import { formatAmount, shortAddress } from '@/lib/format.ts';
import { fundsProblem, spendOf } from '@/lib/funds.ts';
import { useMoney, type Money } from '@/lib/money.tsx';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { AgentAvatar, ChainDot } from './look.tsx';
import { useAgentsPortfolio } from './values.tsx';

/** What the form holds: any change throws the quote away. */
interface Draft {
  asset: string;
  typed: string;
  max: boolean;
  destination: string;
}

/** The request of a draft, or why it cannot be sent yet. */
type Ready =
  { body: TransferBody; missing?: never; short?: never } | { body?: never; missing: string; short?: boolean };

function requestOf(draft: Draft, asset: SendableAsset | undefined, assets: readonly SendableAsset[]): Ready {
  if (!asset) return { missing: 'Choose a coin' };
  const amount = draft.max ? 'max' : toBaseUnits(draft.typed, asset.decimals);
  if (amount === null) return { missing: `Type an amount, with at most ${String(asset.decimals)} decimals` };
  // The amount and the fee coin, from the last scan (3-10g): the quote reads the chain again.
  const short = fundsProblem(spendOf(asset, amount === 'max' ? 'max' : BigInt(amount), assets));
  if (short !== null) return { missing: short, short: true };
  if (draft.destination === '') return { missing: 'Choose where to send' };
  return { body: { chain: asset.chain, asset: asset.asset, amount, destination: draft.destination } };
}

/** What the amount field shows while "Max" is on. */
function maxHint(asset: SendableAsset | undefined): string {
  return asset?.asset.includes('/slip44:') === true ? 'All of it, less the fee' : 'All of it';
}

/** One coin of the picker: logo, symbol, network and contract; what is held and its value. */
function AssetOption({
  asset,
  chosen,
  money,
  onPick,
}: Readonly<{ asset: SendableAsset; chosen: boolean; money: Money; onPick: () => void }>): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onPick}
      className={cn(
        'flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition',
        chosen ? 'border-emerald-400/60 bg-emerald-400/10' : 'border-white/10 bg-white/5 hover:border-white/20',
      )}
    >
      <span className="relative">
        <TokenLogo url={asset.logoUrl} symbol={asset.symbol} />
        <span className="absolute -right-1 -bottom-1">
          <ChainDot chainId={asset.chain} name={asset.chainName} />
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-zinc-100">{asset.symbol}</span>
        <span className="block truncate text-xs text-zinc-400">
          {asset.chainName}
          {asset.contract === null ? ' · native coin' : ` · ${shortAddress(asset.contract)}`}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block text-sm text-zinc-100 tabular-nums">{formatAmount(asset.amount)}</span>
        <span className="block text-xs text-zinc-400 tabular-nums">
          {asset.valueUsd === null ? '' : money.format(asset.valueUsd)}
        </span>
      </span>
    </button>
  );
}

/** The coins the wallet can send; once one is picked, only it shows, with a way to change it. */
function AssetPicker({
  assets,
  value,
  money,
  onChange,
}: Readonly<{
  assets: readonly SendableAsset[];
  value: string;
  money: Money;
  onChange: (asset: string) => void;
}>): JSX.Element {
  const [open, setOpen] = useState(false);
  const chosen = assets.find((a) => a.asset === value);
  const shown = open || !chosen ? assets : [chosen];
  return (
    <fieldset className="space-y-2">
      <legend className="flex w-full items-center justify-between text-sm font-medium text-zinc-200">
        Coin
        {assets.length > 1 ? (
          <button
            type="button"
            className="text-xs font-normal text-emerald-400 hover:text-emerald-300"
            onClick={() => {
              setOpen(!open);
            }}
          >
            {open ? 'Close' : `Change (${String(assets.length)})`}
          </button>
        ) : null}
      </legend>
      <div className={cn('space-y-1.5', open ? 'max-h-72 overflow-y-auto pr-1' : '')}>
        {shown.map((a) => (
          <AssetOption
            key={a.asset}
            asset={a}
            chosen={a.asset === value}
            money={money}
            onPick={() => {
              onChange(a.asset);
              setOpen(false);
            }}
          />
        ))}
      </div>
    </fieldset>
  );
}

/** One destination: a managed wallet with its avatar, or an address of the book. */
function DestinationOption({
  destination,
  chosen,
  onPick,
}: Readonly<{ destination: Destination; chosen: boolean; onPick: () => void }>): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onPick}
      className={cn(
        'flex w-full min-w-0 items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition',
        chosen ? 'border-emerald-400/60 bg-emerald-400/10' : 'border-white/10 bg-white/5 hover:border-white/20',
      )}
    >
      {destination.kind === 'wallet' ? (
        <AgentAvatar seed={destination.address} name={destination.label} />
      ) : (
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-zinc-800 text-zinc-300"
        >
          ⌂
        </span>
      )}
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-zinc-100">{destination.label}</span>
        <span className="block truncate font-mono text-xs text-zinc-400">
          {destination.kind === 'wallet' ? 'Managed wallet · ' : ''}
          {shortAddress(destination.address)}
        </span>
      </span>
    </button>
  );
}

/**
 * Where to send: the other managed wallets and the addresses of the book, in a list that opens on
 * demand; once one is picked, only it shows, with a way to change it.
 */
function DestinationList({
  destinations,
  value,
  onChange,
}: Readonly<{
  destinations: readonly Destination[];
  value: string;
  onChange: (address: string) => void;
}>): JSX.Element {
  const [open, setOpen] = useState(false);
  const chosen = destinations.find((d) => d.address === value);
  const count = String(destinations.length);
  return (
    <fieldset className="space-y-2">
      <legend className="flex w-full items-center justify-between text-sm font-medium text-zinc-200">
        To
        {chosen || open ? (
          <button
            type="button"
            className="text-xs font-normal text-emerald-400 hover:text-emerald-300"
            onClick={() => {
              setOpen(!open);
            }}
          >
            {open ? 'Close' : `Change (${count})`}
          </button>
        ) : null}
      </legend>
      {open ? (
        <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
          {destinations.map((d) => (
            <DestinationOption
              key={d.address}
              destination={d}
              chosen={d.address === value}
              onPick={() => {
                onChange(d.address);
                setOpen(false);
              }}
            />
          ))}
        </div>
      ) : null}
      {!open && chosen ? (
        <DestinationOption
          destination={chosen}
          chosen
          onPick={() => {
            setOpen(true);
          }}
        />
      ) : null}
      {!open && !chosen ? (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
          }}
          className="flex w-full items-center justify-between rounded-xl border border-dashed border-white/15 bg-white/5 px-3 py-3 text-left text-sm text-zinc-300 transition hover:border-white/30"
        >
          Choose where to send
          <span className="text-xs text-zinc-500">{count === '1' ? '1 destination' : `${count} destinations`} ▾</span>
        </button>
      ) : null}
      <p className="text-xs text-zinc-500">
        Your other managed wallets and the ready addresses of the book in Security.
      </p>
    </fieldset>
  );
}

/** The dollar value of a typed amount, exact; nothing without a price or a valid amount. */
function typedValue(typed: string, asset: SendableAsset | undefined): string | null {
  if (!asset?.priceUsd || toBaseUnits(typed, asset.decimals) === null) return null;
  return multiplyDecimals(typed.trim().replace(',', '.'), asset.priceUsd);
}

function AmountField({
  asset,
  draft,
  money,
  onTyped,
  onMax,
}: Readonly<{
  asset: SendableAsset | undefined;
  draft: Draft;
  money: Money;
  onTyped: (typed: string) => void;
  onMax: (max: boolean) => void;
}>): JSX.Element {
  const value = draft.max ? (asset?.valueUsd ?? null) : typedValue(draft.typed, asset);
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-3">
      <div className="flex items-center justify-between text-sm">
        <label htmlFor="send-amount" className="font-medium text-zinc-200">
          Amount
        </label>
        <span className="text-xs text-zinc-400 tabular-nums">
          {asset ? `${formatAmount(asset.amount)} ${asset.symbol} held` : ''}
        </span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <input
          id="send-amount"
          inputMode="decimal"
          autoComplete="off"
          value={draft.max ? '' : draft.typed}
          disabled={draft.max}
          placeholder={draft.max ? maxHint(asset) : '0.0'}
          onChange={(event) => {
            onTyped(event.target.value);
          }}
          className="min-w-0 flex-1 bg-transparent text-2xl font-semibold text-zinc-50 tabular-nums placeholder:text-zinc-600 focus:outline-none disabled:placeholder:text-base disabled:placeholder:text-zinc-400"
        />
        <span className="shrink-0 text-sm text-zinc-300">{asset?.symbol}</span>
        <button
          type="button"
          aria-pressed={draft.max}
          onClick={() => {
            onMax(!draft.max);
          }}
          className={cn(
            'shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition',
            draft.max ? 'bg-emerald-400 text-zinc-950' : 'bg-white/10 text-zinc-100 hover:bg-white/15',
          )}
        >
          Max
        </button>
      </div>
      <p className="mt-1 min-h-4 text-xs text-zinc-400 tabular-nums">
        {value === null ? '' : `≈ ${money.format(value)}`}
      </p>
    </div>
  );
}

/** The quote read back: what leaves, where to and what the network takes. */
function Review({
  quote,
  asset,
  destination,
}: Readonly<{
  quote: TransferQuoteResponse;
  asset: SendableAsset;
  destination: Destination | undefined;
}>): JSX.Element {
  const fee = feeCoin(asset.chain);
  const row = 'flex items-baseline justify-between gap-3 py-1.5';
  return (
    <dl className="divide-y divide-zinc-800 rounded-xl border border-zinc-800 px-3 text-sm">
      <div className={row}>
        <dt className="text-zinc-400">Send</dt>
        <dd className="text-right font-medium text-zinc-100 tabular-nums">
          {fromBaseUnits(quote.amount, asset.decimals)} {asset.symbol}
        </dd>
      </div>
      <div className={row}>
        <dt className="text-zinc-400">Network</dt>
        <dd className="text-right text-zinc-200">{asset.chainName}</dd>
      </div>
      <div className={row}>
        <dt className="text-zinc-400">To</dt>
        <dd className="min-w-0 text-right text-zinc-200">
          {destination?.label}
          <span className="block truncate font-mono text-xs text-zinc-500" title={quote.destination}>
            {shortAddress(quote.destination)}
          </span>
        </dd>
      </div>
      <div className={row}>
        <dt className="text-zinc-400">Network fee</dt>
        <dd className="text-right text-zinc-200 tabular-nums">
          ≈ {fromBaseUnits(quote.fee, fee.decimals)} {fee.symbol}
          <span className="block text-xs text-zinc-500">
            at most {fromBaseUnits(quote.maxFee, fee.decimals)} {fee.symbol}
          </span>
        </dd>
      </div>
    </dl>
  );
}

interface SendState {
  draft: Draft;
  asset: SendableAsset | undefined;
  ready: Ready;
  quote: TransferQuoteResponse | null;
  busy: boolean;
  error: string | null;
  sent: AgentOperationView | null;
  change: (next: Partial<Draft>) => void;
  review: () => void;
  send: () => void;
}

/** The form's state and its two calls: the quote, then the send with a passkey. */
function useSend(tenantId: string, walletId: string, assets: readonly SendableAsset[]): SendState {
  const [draft, setDraft] = useState<Draft>({ asset: assets[0]?.asset ?? '', typed: '', max: false, destination: '' });
  const [quote, setQuote] = useState<TransferQuoteResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<AgentOperationView | null>(null);
  const asset = assets.find((a) => a.asset === draft.asset);
  const ready = requestOf(draft, asset, assets);
  const change = useCallback((next: Partial<Draft>) => {
    setDraft((now) => ({ ...now, ...next }));
    setQuote(null);
    setError(null);
  }, []);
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
    if (body) run(() => api.transferQuote(tenantId, walletId, body), setQuote);
  };
  // The same request as the quote: any change to the form throws the quote away.
  const send = (): void => {
    if (body) run(() => withReauth(() => api.sendTransfer(tenantId, walletId, body)), setSent);
  };
  return { draft, asset, ready, quote, busy, error, sent, change, review, send };
}

/**
 * A send from a managed wallet (Agents 2): a coin it holds, an amount (or all of it) and one of the
 * allowed destinations. The quote reads the chain and shows the fee; sending asks for the passkey.
 */
export function SendSheet({
  tenantId,
  wallet,
  wallets,
  readWallets,
  onClose,
  onSent,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  wallets: readonly ManagedWalletView[];
  /** Its read wallets, one per network: what they held at the last scan is what can be sent. */
  readWallets: readonly WalletSummary[];
  onClose: () => void;
  onSent: () => void;
}>): JSX.Element {
  const loadBook = useCallback(() => api.withdrawalAddresses(tenantId), [tenantId]);
  const book = useApiData(loadBook, cacheKey('withdrawal-addresses', tenantId));
  // Only coins the market knows (a price) and the networks' own coins: never spam or airdropped junk.
  const holdings = useAgentsPortfolio(tenantId);
  const money = useMoney(holdings.data);
  return (
    <Sheet open onClose={onClose} title={`Send from ${wallet.name}`}>
      {holdings.data ? (
        <SendBody
          tenantId={tenantId}
          wallet={wallet}
          wallets={wallets}
          assets={sendableAssets(holdings.data, readWallets)}
          book={book.data?.addresses}
          money={money}
          onSent={onSent}
        />
      ) : (
        <p className="text-sm text-zinc-500">
          {holdings.error === undefined ? 'Loading…' : errorMessage(holdings.error)}
        </p>
      )}
    </Sheet>
  );
}

/** Mounted once the holdings are known, so the form starts on the first coin. */
function SendBody({
  tenantId,
  wallet,
  wallets,
  assets,
  book,
  money,
  onSent,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  wallets: readonly ManagedWalletView[];
  assets: readonly SendableAsset[];
  book: readonly WithdrawalAddressView[] | undefined;
  money: Money;
  onSent: () => void;
}>): JSX.Element {
  const form = useSend(tenantId, wallet.id, assets);
  return (
    <>
      {form.sent ? (
        <div className="space-y-3">
          <Alert tone="success">Sent to the network. Its progress shows under Sends until it is confirmed.</Alert>
          <div className="flex justify-end">
            <Button onClick={onSent}>Follow it</Button>
          </div>
        </div>
      ) : (
        <SendForm form={form} assets={assets} wallet={wallet} wallets={wallets} book={book} money={money} />
      )}
    </>
  );
}

function SendForm({
  form,
  assets,
  wallet,
  wallets,
  book,
  money,
}: Readonly<{
  form: SendState;
  assets: readonly SendableAsset[];
  wallet: ManagedWalletView;
  wallets: readonly ManagedWalletView[];
  book: readonly WithdrawalAddressView[] | undefined;
  money: Money;
}>): JSX.Element {
  if (assets.length === 0) {
    return <p className="text-sm text-zinc-400">Nothing to send yet: this wallet held nothing at its last scan.</p>;
  }
  const { draft, asset, quote } = form;
  const destinations = asset && book ? allowedDestinations(wallet, asset.family, wallets, book) : [];
  return (
    <form
      className="space-y-4"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (quote) form.send();
        else form.review();
      }}
    >
      <AssetPicker
        assets={assets}
        value={draft.asset}
        money={money}
        onChange={(next) => {
          form.change({ asset: next, destination: '' });
        }}
      />
      <AmountField
        asset={asset}
        draft={draft}
        money={money}
        onTyped={(typed) => {
          form.change({ typed });
        }}
        onMax={(max) => {
          form.change({ max });
        }}
      />
      {book && destinations.length === 0 ? (
        <Alert tone="info">
          No destination yet on this network: add an address in Security (ready 24 hours later) or create another
          managed wallet.
        </Alert>
      ) : (
        <DestinationList
          destinations={destinations}
          value={draft.destination}
          onChange={(destination) => {
            form.change({ destination });
          }}
        />
      )}
      {quote && asset ? (
        <Review quote={quote} asset={asset} destination={destinations.find((d) => d.address === quote.destination)} />
      ) : null}
      {form.ready.short === true ? <Alert tone="warning">{form.ready.missing}</Alert> : null}
      {form.error ? <Alert tone="error">{form.error}</Alert> : null}
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-zinc-500">{form.ready.short === true ? '' : (form.ready.missing ?? '')}</span>
        <Button type="submit" busy={form.busy} disabled={form.ready.body === undefined}>
          {quote ? 'Send with passkey' : 'Review'}
        </Button>
      </div>
    </form>
  );
}
