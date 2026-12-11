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
import { Alert, Button, Field } from '@/components/ui.tsx';
import {
  allowedDestinations,
  feeCoin,
  fromBaseUnits,
  sendableAssets,
  toBaseUnits,
  type Destination,
  type SendableAsset,
} from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { formatAmount, shortAddress } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { SELECT } from './parts.tsx';

/** What the form holds: any change throws the quote away. */
interface Draft {
  asset: string;
  typed: string;
  max: boolean;
  destination: string;
}

/** The request of a draft, or why it cannot be sent yet. */
type Ready = { body: TransferBody; missing?: never } | { body?: never; missing: string };

function requestOf(draft: Draft, asset: SendableAsset | undefined): Ready {
  if (!asset) return { missing: 'Choose a coin' };
  if (draft.destination === '') return { missing: 'Choose where to send' };
  const amount = draft.max ? 'max' : toBaseUnits(draft.typed, asset.decimals);
  if (amount === null) return { missing: `Type an amount, with at most ${String(asset.decimals)} decimals` };
  return { body: { chain: asset.chain, asset: asset.asset, amount, destination: draft.destination } };
}

/** What the amount field shows while "Max" is on. */
function maxHint(asset: SendableAsset | undefined): string {
  return asset?.asset.includes('/slip44:') === true ? 'All of it, less the fee' : 'All of it';
}

function AssetSelect({
  assets,
  value,
  onChange,
}: Readonly<{ assets: readonly SendableAsset[]; value: string; onChange: (asset: string) => void }>): JSX.Element {
  return (
    <label className="block text-sm">
      <span className="font-medium text-zinc-200">Coin</span>
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={SELECT}
      >
        {assets.map((a) => (
          <option key={a.asset} value={a.asset}>
            {a.symbol} on {a.chainName} — {formatAmount(a.amount)} held
          </option>
        ))}
      </select>
    </label>
  );
}

function DestinationSelect({
  destinations,
  value,
  onChange,
}: Readonly<{
  destinations: readonly Destination[];
  value: string;
  onChange: (address: string) => void;
}>): JSX.Element {
  return (
    <label className="block text-sm">
      <span className="font-medium text-zinc-200">To</span>
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={SELECT}
      >
        <option value="">Choose…</option>
        {destinations.map((d) => (
          <option key={d.address} value={d.address}>
            {d.label} ({d.kind === 'wallet' ? 'managed wallet' : shortAddress(d.address)})
          </option>
        ))}
      </select>
      <span className="mt-1 block text-xs text-zinc-500">
        Your other managed wallets and the ready addresses of the book in Security.
      </span>
    </label>
  );
}

function AmountField({
  asset,
  draft,
  onTyped,
  onMax,
}: Readonly<{
  asset: SendableAsset | undefined;
  draft: Draft;
  onTyped: (typed: string) => void;
  onMax: (max: boolean) => void;
}>): JSX.Element {
  return (
    <div className="flex items-end gap-2">
      <div className="min-w-0 flex-1">
        <Field
          label="Amount"
          inputMode="decimal"
          autoComplete="off"
          value={draft.max ? '' : draft.typed}
          disabled={draft.max}
          placeholder={draft.max ? maxHint(asset) : '0.0'}
          onChange={(event) => {
            onTyped(event.target.value);
          }}
        />
      </div>
      <Button
        variant={draft.max ? 'primary' : 'secondary'}
        aria-pressed={draft.max}
        onClick={() => {
          onMax(!draft.max);
        }}
      >
        Max
      </Button>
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
  const ready = requestOf(draft, asset);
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
  // Unpriced tokens too (often the ones to move), not only what the portfolio shows by default.
  const loadHoldings = useCallback(
    () => api.portfolio(tenantId, { group: 'agents', includeHidden: 'true' }),
    [tenantId],
  );
  const holdings = useApiData(loadHoldings, cacheKey('portfolio', tenantId, 'agents', true));
  return (
    <Sheet open onClose={onClose} title={`Send from ${wallet.name}`}>
      {holdings.data ? (
        <SendBody
          tenantId={tenantId}
          wallet={wallet}
          wallets={wallets}
          assets={sendableAssets(holdings.data, readWallets)}
          book={book.data?.addresses}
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
  onSent,
}: Readonly<{
  tenantId: string;
  wallet: ManagedWalletView;
  wallets: readonly ManagedWalletView[];
  assets: readonly SendableAsset[];
  book: readonly WithdrawalAddressView[] | undefined;
  onSent: () => void;
}>): JSX.Element {
  const form = useSend(tenantId, wallet.id, assets);
  return (
    <>
      {form.sent ? (
        <div className="space-y-3">
          <Alert tone="success">Sent to the network. The Log tab shows when it is confirmed.</Alert>
          <div className="flex justify-end">
            <Button onClick={onSent}>Open the log</Button>
          </div>
        </div>
      ) : (
        <SendForm form={form} assets={assets} wallet={wallet} wallets={wallets} book={book} />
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
}: Readonly<{
  form: SendState;
  assets: readonly SendableAsset[];
  wallet: ManagedWalletView;
  wallets: readonly ManagedWalletView[];
  book: readonly WithdrawalAddressView[] | undefined;
}>): JSX.Element {
  if (assets.length === 0) {
    return <p className="text-sm text-zinc-400">Nothing to send yet: this wallet held nothing at its last scan.</p>;
  }
  const { draft, asset, quote } = form;
  const destinations = asset && book ? allowedDestinations(wallet, asset.family, wallets, book) : [];
  return (
    <form
      className="space-y-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (quote) form.send();
        else form.review();
      }}
    >
      <AssetSelect
        assets={assets}
        value={draft.asset}
        onChange={(next) => {
          form.change({ asset: next, destination: '' });
        }}
      />
      <AmountField
        asset={asset}
        draft={draft}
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
        <DestinationSelect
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
      {form.error ? <Alert tone="error">{form.error}</Alert> : null}
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-zinc-500">{form.ready.missing ?? ''}</span>
        <Button type="submit" busy={form.busy} disabled={form.ready.body === undefined}>
          {quote ? 'Send with passkey' : 'Review'}
        </Button>
      </div>
    </form>
  );
}
