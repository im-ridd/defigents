'use client';

import type { SwapOrderView, SwapTokensResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { EntryRow } from '@/components/activity-list.tsx';
import { Badge, Button } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import {
  orderLabel,
  orderSign,
  pricedPair,
  providerName,
  swapAssetInfo,
  swapStatus,
  type KnownAsset,
} from '@/lib/agents-swap.ts';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { formatAmount, formatDateTime } from '@/lib/format.ts';

/** An amount of a swap's asset, or its base units when the asset is no longer known. */
function amountText(units: string, info: KnownAsset | undefined, asset: string): string {
  if (!info) return `${units} base units of ${asset.split('/')[1] ?? asset}`;
  return `${formatAmount(fromBaseUnits(units, info.decimals))} ${info.symbol}`;
}

function ExplorerLink({ chain, hash, label }: Readonly<{ chain: string; hash: string | null; label: string }>) {
  const link = hash === null ? undefined : explorerTxUrl(chain, hash, '');
  if (!link) return null;
  return (
    <a href={link} target="_blank" rel="noreferrer" className="text-accent hover:underline">
      {label}
    </a>
  );
}

/** The price of an order in words ("1 ETH ≤ 3000 USDC"), or null for a swap done at once. */
function orderTerms(
  swap: SwapOrderView,
  sold: KnownAsset | undefined,
  bought: KnownAsset | undefined,
): { condition: string; worst: string; seen: string | null } | null {
  if (swap.kind === 'market' || swap.triggerPrice === null || swap.worstPrice === null) return null;
  const { priced, other } = pricedPair(swap.kind, sold?.symbol ?? 'token', bought?.symbol ?? 'token');
  return {
    condition: `1 ${priced} ${orderSign(swap.kind)} ${swap.triggerPrice} ${other}`,
    worst: `1 ${priced} = ${swap.worstPrice} ${other}`,
    seen: swap.triggeredPrice === null ? null : `1 ${priced} = ${swap.triggeredPrice} ${other}`,
  };
}

/** What an order did while it waited: reached, or reached without a route at its worst price. */
function OrderNotes({
  swap,
  terms,
}: Readonly<{ swap: SwapOrderView; terms: NonNullable<ReturnType<typeof orderTerms>> }>): JSX.Element {
  return (
    <>
      <p className="text-xs text-sub tabular-nums">
        When {terms.condition} · worst {terms.worst}
      </p>
      {swap.status === 'armed' ? (
        <p className="text-xs text-mute">Waits until {formatDateTime(swap.expiresAt)}</p>
      ) : null}
      {swap.triggeredAt !== null && terms.seen !== null ? (
        <p className="text-xs text-sub tabular-nums">
          Reached at {terms.seen} on {formatDateTime(swap.triggeredAt)}
        </p>
      ) : null}
      {swap.status === 'armed' && swap.missedAt !== null ? (
        <p className="text-xs text-warn">
          Reached on {formatDateTime(swap.missedAt)}, but no route gave the worst price: still waiting.
        </p>
      ) : null}
    </>
  );
}

function CancelButton({
  swap,
  onCancel,
}: Readonly<{ swap: SwapOrderView; onCancel: (swap: SwapOrderView) => Promise<void> }>): JSX.Element | null {
  const [busy, setBusy] = useState(false);
  if (swap.cancelRequested) return <span className="text-xs text-sub">Cancelling…</span>;
  if (!swap.cancellable) return null;
  return (
    <Button
      variant="ghost"
      className="px-2 py-1 text-xs"
      busy={busy}
      onClick={() => {
        setBusy(true);
        onCancel(swap)
          .catch(() => undefined)
          .finally(() => {
            setBusy(false);
          });
      }}
    >
      Cancel
    </Button>
  );
}

export interface SwapNames {
  readonly known: readonly KnownAsset[];
  readonly offer: SwapTokensResponse | undefined;
}

type OfSwap = Readonly<{ swap: SwapOrderView; names: SwapNames }>;

function sidesOf({ swap, names: { known, offer } }: OfSwap): {
  sold: KnownAsset | undefined;
  bought: KnownAsset | undefined;
} {
  return { sold: swapAssetInfo(swap.sell, offer, known), bought: swapAssetInfo(swap.buy, offer, known) };
}

/** What the app knows of a swap: its price when it was an order, what was agreed, who swapped it, why it failed. */
export function SwapNotes(of: OfSwap): JSX.Element {
  const { swap } = of;
  const { sold, bought } = sidesOf(of);
  const terms = orderTerms(swap, sold, bought);
  return (
    <div className="col-span-2 mt-1 space-y-0.5">
      {terms === null ? null : <OrderNotes swap={swap} terms={terms} />}
      <p className="text-xs text-sub tabular-nums">
        {terms === null ? 'Expected' : 'At its price'} {amountText(swap.quotedBuy, bought, swap.buy)} · at least{' '}
        {amountText(swap.minBuy, bought, swap.buy)}
        {swap.provider === null ? '' : ` · ${providerName(swap.provider)}`}{' '}
        <ExplorerLink chain={swap.chain} hash={swap.approveTxHash} label="Approval" />
      </p>
      {swap.reason ? <p className="text-xs text-loss">{swap.reason}</p> : null}
    </div>
  );
}

/** A swap that is not among the transactions: still to be done, or that came to nothing. */
export function SwapRow({
  chainName,
  when,
  onCancel,
  ...of
}: OfSwap &
  Readonly<{
    chainName: string;
    when: string;
    /** Undefined for who may not. */
    onCancel: ((swap: SwapOrderView) => Promise<void>) | undefined;
  }>): JSX.Element {
  const { swap } = of;
  const { sold, bought } = sidesOf(of);
  const status = swapStatus(swap.status);
  return (
    <EntryRow
      label={
        <>
          <span className="font-medium text-ink">{orderLabel(swap.kind)}</span>
          <Badge tone={status.tone}>{status.label}</Badge>
        </>
      }
      amounts={
        <p className="text-ink tabular-nums">
          {amountText(swap.amount, sold, swap.sell)} → {bought?.symbol ?? 'token'}
        </p>
      }
      tall={false}
      details={
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-mute">
          <span>
            {chainName} · {when}
          </span>
          <ExplorerLink chain={swap.chain} hash={swap.txHash} label="view" />
          {onCancel === undefined ? null : <CancelButton swap={swap} onCancel={onCancel} />}
        </div>
      }
    >
      <SwapNotes {...of} />
    </EntryRow>
  );
}
