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
import { Picker, PickButton, PickSheet, type Choice } from '@/components/picker.tsx';
import { Sheet } from '@/components/sheet.tsx';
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
import { AgentAvatar } from './look.tsx';
import { BOX, TokenMark } from './swap-parts.tsx';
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

/** A coin the wallet can send, in the list: its network and contract; what is held and its value. */
function assetChoice(asset: SendableAsset, money: Money): Choice {
  const { contract, chainName, valueUsd } = asset;
  return {
    value: asset.asset,
    label: asset.symbol,
    note: `${chainName} · ${contract === null ? 'native coin' : shortAddress(contract)}`,
    find: contract ?? undefined,
    mark: <TokenMark row={asset} />,
    aside: formatAmount(asset.amount),
    asideNote: valueUsd === null ? undefined : money.format(valueUsd),
  };
}

/** One destination: a managed wallet with its avatar, or an address of the book. */
function destinationChoice({ kind, address, label }: Destination): Choice {
  const managed = kind === 'wallet';
  return {
    value: address,
    label,
    note: `${managed ? 'Managed wallet' : 'Withdrawal address'} · ${shortAddress(address)}`,
    find: address,
    mark: managed ? (
      <AgentAvatar seed={address} name={label} />
    ) : (
      <span
        aria-hidden
        className="flex size-10 shrink-0 items-center justify-center rounded-full border border-line bg-strong text-sub"
      >
        ⌂
      </span>
    ),
  };
}

/** Where to send: the other managed wallets and the addresses of the book. */
export function DestinationPicker({
  destinations,
  value,
  onChange,
}: Readonly<{
  destinations: readonly Destination[];
  value: string;
  onChange: (address: string) => void;
}>): JSX.Element {
  return (
    <Picker
      label="To"
      title="Where do you send it?"
      search="Search a name or an address"
      placeholder="Choose where to send"
      hint="Your other managed wallets and the withdrawal addresses that are ready."
      value={value}
      options={destinations.map(destinationChoice)}
      onChange={onChange}
    />
  );
}

/** The dollar value of a typed amount, exact; nothing without a price or a valid amount. */
function typedValue(typed: string, asset: SendableAsset | undefined): string | null {
  if (!asset?.priceUsd || toBaseUnits(typed, asset.decimals) === null) return null;
  return multiplyDecimals(typed.trim().replace(',', '.'), asset.priceUsd);
}

/** How much, and of which coin: the same box as a swap's. */
function SendBox({
  assets,
  asset,
  draft,
  money,
  onChange,
}: Readonly<{
  assets: readonly SendableAsset[];
  asset: SendableAsset | undefined;
  draft: Draft;
  money: Money;
  onChange: (next: Partial<Draft>) => void;
}>): JSX.Element {
  const [picking, setPicking] = useState(false);
  const value = draft.max ? (asset?.valueUsd ?? null) : typedValue(draft.typed, asset);
  return (
    <div className={BOX}>
      <div className="flex items-center justify-between text-sm">
        <label htmlFor="send-amount" className="font-medium text-ink">
          You send
        </label>
        <span className="flex items-center gap-2 text-xs text-sub tabular-nums">
          {asset ? `${formatAmount(asset.amount)} held` : ''}
          <button
            type="button"
            aria-pressed={draft.max}
            onClick={() => {
              onChange({ max: !draft.max });
            }}
            className={cn(
              'rounded-full px-2.5 py-0.5 font-semibold transition',
              draft.max ? 'bg-ink text-page' : 'bg-strong text-ink hover:bg-edge',
            )}
          >
            Max
          </button>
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
            onChange({ typed: event.target.value });
          }}
          className="min-w-0 flex-1 bg-transparent text-2xl font-semibold text-ink tabular-nums placeholder:text-mute focus:outline-none disabled:placeholder:text-base disabled:placeholder:text-sub"
        />
        <PickButton
          mark={asset ? <TokenMark row={asset} /> : null}
          name={asset?.symbol ?? 'Choose'}
          note={asset?.chainName ?? 'a coin'}
          label="Choose what to send"
          onClick={() => {
            setPicking(true);
          }}
        />
      </div>
      <p className="mt-1 min-h-4 text-xs text-sub tabular-nums">{value === null ? '' : `≈ ${money.format(value)}`}</p>
      {picking ? (
        <PickSheet
          title="What do you send?"
          search="Search a coin or a network"
          value={draft.asset}
          options={assets.map((held) => assetChoice(held, money))}
          onPick={(next) => {
            onChange({ asset: next, destination: '' });
          }}
          onClose={() => {
            setPicking(false);
          }}
        />
      ) : null}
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
    <dl className="divide-y divide-line rounded-xl border border-line px-3 text-sm">
      <div className={row}>
        <dt className="text-sub">Send</dt>
        <dd className="text-right font-medium text-ink tabular-nums">
          {fromBaseUnits(quote.amount, asset.decimals)} {asset.symbol}
        </dd>
      </div>
      <div className={row}>
        <dt className="text-sub">Network</dt>
        <dd className="text-right text-ink">{asset.chainName}</dd>
      </div>
      <div className={row}>
        <dt className="text-sub">To</dt>
        <dd className="min-w-0 text-right text-ink">
          {destination?.label}
          <span className="block truncate font-mono text-xs text-mute" title={quote.destination}>
            {shortAddress(quote.destination)}
          </span>
        </dd>
      </div>
      <div className={row}>
        <dt className="text-sub">Network fee</dt>
        <dd className="text-right text-ink tabular-nums">
          ≈ {fromBaseUnits(quote.fee, fee.decimals)} {fee.symbol}
          <span className="block text-xs text-mute">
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
        <p className="text-sm text-mute">{holdings.error === undefined ? 'Loading…' : errorMessage(holdings.error)}</p>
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
    return <p className="text-sm text-sub">Nothing to send yet: this wallet held nothing at its last scan.</p>;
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
      <SendBox assets={assets} asset={asset} draft={draft} money={money} onChange={form.change} />
      {book && destinations.length === 0 ? (
        <Alert tone="info">
          No destination yet on this network: add a withdrawal address in Wallets (ready 24 hours later) or create
          another managed wallet.
        </Alert>
      ) : (
        <DestinationPicker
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
        <span className="text-xs text-mute">{form.ready.short === true ? '' : (form.ready.missing ?? '')}</span>
        <Button type="submit" busy={form.busy} disabled={form.ready.body === undefined}>
          {quote ? 'Send with passkey' : 'Review'}
        </Button>
      </div>
    </form>
  );
}
