'use client';

import type { ClosedPositionView, TradeHistoryResponse } from '@defigents/api-contract';
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { Alert, Badge, cn, ShowMore } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatAmount, formatDateTime, formatPrice, formatUsd, formatUsdFine } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { CAUSE_LABELS, closedRoe, heldFor } from '@/lib/perp-history.ts';
import { coinOf } from '@/lib/trade.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

/** Closed positions shown before "Show more". */
const FIRST_SHOWN = 10;

function signedUsd(value: string): string {
  const amount = Number(value);
  return `${amount > 0 ? '+' : ''}${formatUsd(value)}`;
}

/** Small amounts (fees, funding of a small trade) with their digits: "-$0.002", not "-$0.00". */
function signedFine(value: string): string {
  const amount = Number(value);
  return `${amount > 0 ? '+' : ''}${formatUsdFine(value)}`;
}

function toneOf(value: string): string {
  const amount = Number(value);
  if (amount === 0) return 'text-zinc-300';
  return amount > 0 ? 'text-emerald-300' : 'text-red-300';
}

/** The results of every closed position: net, how many, how many won, what fees and funding took. */
function Totals({ totals }: Readonly<{ totals: TradeHistoryResponse['totals'] }>): JSX.Element {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-3">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs text-zinc-400">Realized, after fees and funding</p>
          <p className={cn('text-lg font-semibold tabular-nums', toneOf(totals.net))}>{signedUsd(totals.net)}</p>
        </div>
        <p className="text-right text-xs text-zinc-400">
          {totals.count} closed · {totals.wins} in profit
        </p>
      </div>
      <p className="mt-1 text-xs text-zinc-500 tabular-nums">
        PnL {signedFine(totals.pnl)} · fees {formatUsdFine(totals.fees)} · funding {signedFine(totals.funding)}
      </p>
    </div>
  );
}

/** One closed position, as perp DEXes list them: side, prices, result and how it ended. */
function ClosedCard({ position }: Readonly<{ position: ClosedPositionView }>): JSX.Element {
  const roe = closedRoe(position);
  const coin = coinOf(position.market);
  const long = position.side === 'long';
  return (
    <li className="space-y-2 rounded-xl border border-white/10 bg-zinc-950/40 p-3 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold text-zinc-50">{coin}-USD</span>
          <Badge tone={long ? 'good' : 'bad'}>
            {long ? 'Long' : 'Short'}
            {position.leverage === null ? '' : ` ${String(position.leverage)}x`}
          </Badge>
        </div>
        <div className="text-right">
          <p className={cn('font-semibold tabular-nums', toneOf(position.net))}>{signedUsd(position.net)}</p>
          {roe === null ? null : (
            <p className={cn('text-xs tabular-nums', toneOf(position.net))}>
              {roe > 0 ? '+' : ''}
              {roe.toFixed(1)}% on margin
            </p>
          )}
        </div>
      </div>
      <p className="text-zinc-300 tabular-nums">
        {formatAmount(position.size)} {coin} · {formatPrice(position.entryPrice)} → {formatPrice(position.exitPrice)}
      </p>
      <p className="text-xs text-zinc-400 tabular-nums">
        PnL {signedFine(position.pnl)} · fees {formatUsdFine(position.fees)} · funding {signedFine(position.funding)}
      </p>
      <p className="text-xs text-zinc-500">
        {CAUSE_LABELS[position.cause]} · {formatDateTime(position.closedAt)} · held{' '}
        {heldFor(position.openedAt, position.closedAt)}
      </p>
    </li>
  );
}

/**
 * The perp account's closed positions (Agents 3-10e), the latest first, with the totals on top. Read
 * again when the open positions change: a close shows up here a moment later.
 */
export function PerpHistory({
  tenantId,
  walletId,
  openPositions,
}: Readonly<{ tenantId: string; walletId: string; openPositions: number | undefined }>): JSX.Element {
  const load = useCallback(() => api.hyperliquidHistory(tenantId, walletId), [tenantId, walletId]);
  const history = useApiData(load, cacheKey('hyperliquid-history', tenantId, walletId));
  const [all, setAll] = useState(false);
  const reload = history.reload;
  const seen = useRef(openPositions);
  useEffect(() => {
    if (openPositions === seen.current) return;
    seen.current = openPositions;
    void reload();
  }, [openPositions, reload]);
  if (history.error !== undefined && !history.data) return <Alert tone="error">{errorMessage(history.error)}</Alert>;
  if (!history.data) return <p className="text-sm text-zinc-500">Loading…</p>;
  const { positions, totals } = history.data;
  if (positions.length === 0) return <p className="text-sm text-zinc-500">No closed positions yet.</p>;
  const shown = all ? positions : positions.slice(0, FIRST_SHOWN);
  return (
    <div className="space-y-3">
      <Totals totals={totals} />
      <ul className="space-y-2">
        {shown.map((p) => (
          <ClosedCard key={`${p.market} ${p.closedAt}`} position={p} />
        ))}
      </ul>
      <ShowMore
        hidden={positions.length - shown.length}
        open={all}
        onToggle={() => {
          setAll((open) => !open);
        }}
        what="positions"
      />
    </div>
  );
}
