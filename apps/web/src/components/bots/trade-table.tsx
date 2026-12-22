import type { BotTradeView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { formatDateTime, formatPrice, formatUsd } from '@/lib/format.ts';
import { tone } from '@/lib/pnl.ts';
import { signedUsd } from './parts.tsx';

/** The positions a bot closed, the latest first. */
export function TradeTable({ trades }: Readonly<{ trades: readonly BotTradeView[] }>): JSX.Element {
  if (trades.length === 0) return <p className="text-sm text-zinc-500">No closed position yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs whitespace-nowrap tabular-nums">
        <thead className="text-zinc-500">
          <tr>
            <th className="py-1 pr-3 font-medium">Closed</th>
            <th className="py-1 pr-3 font-medium">Side</th>
            <th className="py-1 pr-3 font-medium">Size</th>
            <th className="py-1 pr-3 font-medium">Entry</th>
            <th className="py-1 pr-3 font-medium">Exit</th>
            <th className="py-1 pr-3 font-medium">Reason</th>
            <th className="py-1 pr-3 font-medium">Fees</th>
            <th className="py-1 pr-3 font-medium">Funding</th>
            <th className="py-1 font-medium">Net</th>
          </tr>
        </thead>
        <tbody className="text-zinc-200">
          {trades.map((t) => (
            <tr key={`${t.openedAt}-${t.closedAt}`} className="border-t border-zinc-800">
              <td className="py-1 pr-3">{formatDateTime(t.closedAt)}</td>
              <td className="py-1 pr-3">{t.side}</td>
              <td className="py-1 pr-3">{t.size}</td>
              <td className="py-1 pr-3">{formatPrice(t.entryPrice)}</td>
              <td className="py-1 pr-3">{formatPrice(t.exitPrice)}</td>
              <td className="py-1 pr-3">{t.reason}</td>
              <td className="py-1 pr-3">{formatUsd(t.fees)}</td>
              <td className="py-1 pr-3">{formatUsd(t.funding)}</td>
              <td className={cn('py-1', tone(Number(t.net)))}>{signedUsd(Number(t.net))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
