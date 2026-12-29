import type { DepositSwapCoinView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { receiveHint, shareAddress, type SwapDraft } from '@/lib/deposit-swap.ts';
import { AddressField } from './address-field.tsx';

/** Whether each address is good for its network; undefined while empty or not checked yet. */
export type CheckedAddresses = Readonly<Record<'recipient' | 'refundTo', boolean | undefined>>;

function SameRefund({
  symbol,
  same,
  onChange,
}: Readonly<{ symbol: string; same: boolean; onChange: (same: boolean) => void }>): JSX.Element {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
      <input
        type="checkbox"
        checked={same}
        onChange={() => {
          onChange(!same);
        }}
        className="mt-0.5 size-4 shrink-0 accent-emerald-500"
      />
      <span>
        <span className="block text-zinc-200">If the swap fails, send my {symbol} back to this address</span>
        <span className="block text-xs text-zinc-500">
          Untick it if the address is of an exchange, or of a smart wallet like Safe: a refund could be lost.
        </span>
      </span>
    </label>
  );
}

/** Where the swap arrives, and where it comes back when it fails: one address does for both when it can. */
export function SwapAddresses({
  draft,
  sell,
  buy,
  valid,
  onChange,
}: Readonly<{
  draft: SwapDraft;
  sell: DepositSwapCoinView;
  buy: DepositSwapCoinView;
  valid: CheckedAddresses;
  onChange: (next: Partial<SwapDraft>) => void;
}>): JSX.Element {
  const sharable = shareAddress(draft.sell, draft.buy);
  return (
    <>
      <AddressField
        label={`Where to receive your ${buy.symbol}`}
        hint={receiveHint(buy.chain)}
        coin={buy}
        value={draft.recipient}
        valid={valid.recipient}
        onChange={(recipient) => {
          onChange({ recipient });
        }}
      />
      {sharable ? (
        <SameRefund
          symbol={sell.symbol}
          same={draft.sameRefund}
          onChange={(sameRefund) => {
            onChange({ sameRefund });
          }}
        />
      ) : null}
      {sharable && draft.sameRefund ? null : (
        <AddressField
          label="Refund address"
          hint={`Only used if the swap fails: your ${sell.symbol} comes back here. A wallet of yours, not an exchange.`}
          coin={sell}
          value={draft.refundTo}
          valid={valid.refundTo}
          onChange={(refundTo) => {
            onChange({ refundTo });
          }}
        />
      )}
    </>
  );
}
