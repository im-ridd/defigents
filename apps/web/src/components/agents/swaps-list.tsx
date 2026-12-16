'use client';

import type { PortfolioResponse, SwapOrderView, SwapTokensResponse } from '@defigents/api-contract';
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { Alert, Badge, Button, SectionTitle } from '@/components/ui.tsx';
import { fromBaseUnits } from '@/lib/agents-send.ts';
import { providerName, swapAssetInfo, swapStatus, type KnownAsset } from '@/lib/agents-swap.ts';
import { api } from '@/lib/api.ts';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { formatAmount, formatDateTime } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

/** While a swap can still change, the list reads again this often. */
const POLL_MS = 5000;

/** An amount of a swap's asset, or its base units when the asset is no longer known. */
function amountText(units: string, info: KnownAsset | undefined, asset: string): string {
  if (!info) return `${units} base units of ${asset.split('/')[1] ?? asset}`;
  return `${formatAmount(fromBaseUnits(units, info.decimals))} ${info.symbol}`;
}

function ExplorerLink({ chain, hash, label }: Readonly<{ chain: string; hash: string | null; label: string }>) {
  const link = hash === null ? undefined : explorerTxUrl(chain, hash, '');
  if (!link) return null;
  return (
    <a href={link} target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline">
      {label}
    </a>
  );
}

function CancelButton({
  swap,
  onCancel,
}: Readonly<{ swap: SwapOrderView; onCancel: (swap: SwapOrderView) => Promise<void> }>): JSX.Element | null {
  const [busy, setBusy] = useState(false);
  if (swap.cancelRequested) return <span className="text-xs text-zinc-400">Cancelling…</span>;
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

function SwapRow({
  swap,
  known,
  offer,
  chainNames,
  canManage,
  onCancel,
}: Readonly<{
  swap: SwapOrderView;
  known: readonly KnownAsset[];
  offer: SwapTokensResponse | undefined;
  chainNames: ReadonlyMap<string, string>;
  canManage: boolean;
  onCancel: (swap: SwapOrderView) => Promise<void>;
}>): JSX.Element {
  const status = swapStatus(swap.status);
  const sold = swapAssetInfo(swap.sell, offer, known);
  const bought = swapAssetInfo(swap.buy, offer, known);
  return (
    <li className="space-y-1 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-zinc-100 tabular-nums">
          {amountText(swap.amount, sold, swap.sell)} → {bought?.symbol ?? 'token'}
        </span>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      <p className="text-sm text-zinc-400 tabular-nums">
        Expected {amountText(swap.quotedBuy, bought, swap.buy)} · at least {amountText(swap.minBuy, bought, swap.buy)}
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-500">
        <span>{chainNames.get(swap.chain) ?? swap.chain}</span>
        <span>{formatDateTime(swap.createdAt)}</span>
        {swap.provider === null ? null : <span>{providerName(swap.provider)}</span>}
        <ExplorerLink chain={swap.chain} hash={swap.approveTxHash} label="Approval" />
        <ExplorerLink chain={swap.chain} hash={swap.txHash} label="Explorer" />
        {canManage ? <CancelButton swap={swap} onCancel={onCancel} /> : null}
      </div>
      {swap.reason ? <p className="text-xs text-red-300">{swap.reason}</p> : null}
    </li>
  );
}

/**
 * The Swaps tab of a managed wallet (Agents 3-8c): its swaps, newest first, with their outcome and
 * transactions; one that has not reached the chain yet can be cancelled. Reads again while one is live.
 */
export function SwapsList({
  tenantId,
  walletId,
  portfolio,
  canManage,
  onSettled,
}: Readonly<{
  tenantId: string;
  walletId: string;
  portfolio: PortfolioResponse | undefined;
  canManage: boolean;
  /** A swap finished: balances changed. */
  onSettled: () => Promise<void>;
}>): JSX.Element {
  const load = useCallback(() => api.swaps(tenantId, walletId), [tenantId, walletId]);
  const { data, error, reload } = useApiData(load, cacheKey('agent-swaps', tenantId, walletId));
  const loadOffer = useCallback(() => api.swapTokens(tenantId), [tenantId]);
  const offer = useApiData(loadOffer, cacheKey('swap-tokens', tenantId));
  const [cancelError, setCancelError] = useState<string | null>(null);
  const swaps = data?.swaps;
  const live = swaps?.filter((s) => !swapStatus(s.status).done).length ?? 0;
  const before = useRef(live);
  useEffect(() => {
    // Fewer live than before: one finished, so the balances moved.
    if (live < before.current) onSettled().catch(() => undefined);
    before.current = live;
    if (live === 0) return undefined;
    const timer = setInterval(() => {
      reload().catch(() => undefined);
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [live, reload, onSettled]);
  const cancel = async (swap: SwapOrderView): Promise<void> => {
    setCancelError(null);
    try {
      await api.cancelSwap(tenantId, walletId, swap.id);
      await reload();
    } catch (failure) {
      setCancelError(errorMessage(failure));
    }
  };
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  const known: KnownAsset[] = (portfolio?.assets ?? []).flatMap((a) =>
    a.symbol === null || a.decimals === null ? [] : [{ asset: a.assetId, symbol: a.symbol, decimals: a.decimals }],
  );
  const chainNames = new Map((offer.data?.chains ?? []).map((c) => [c.chain, c.name]));
  return (
    <div>
      <SectionTitle title="Swaps" count={swaps?.length} hint="What this wallet swapped, with its transactions." />
      {cancelError ? <Alert tone="error">{cancelError}</Alert> : null}
      {swaps === undefined ? <p className="py-6 text-center text-sm text-zinc-500">Loading…</p> : null}
      {swaps?.length === 0 ? <p className="py-6 text-center text-sm text-zinc-500">No swaps yet.</p> : null}
      {swaps && swaps.length > 0 ? (
        <ul className="divide-y divide-zinc-800">
          {swaps.map((s) => (
            <SwapRow
              key={s.id}
              swap={s}
              known={known}
              offer={offer.data}
              chainNames={chainNames}
              canManage={canManage}
              onCancel={cancel}
            />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
