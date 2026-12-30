import type { BotTradeView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { formatAmount, formatDay, formatPrice, formatUsd, signedUsd } from '@/lib/format.ts';
import { Result } from './parts.tsx';
import { Empty } from '@/components/ui.tsx';

/** The positions a bot closed, the latest first. */
export function TradeList({
  trades,
  market,
}: Readonly<{ trades: readonly BotTradeView[]; market: string }>): JSX.Element {
  if (trades.length === 0) return <Empty>No closed position yet.</Empty>;
  return (
    <ul className="divide-y divide-line">
      {trades.map((t) => (
        <li key={`${t.openedAt}-${t.closedAt}`} className="flex items-start justify-between gap-3 py-2.5 text-sm">
          <div className="min-w-0 tabular-nums">
            <p className="font-medium text-ink">
              <span className={t.side === 'long' ? 'text-gain' : 'text-loss'}>
                {t.side === 'long' ? 'Long' : 'Short'}
              </span>{' '}
              {formatPrice(t.entryPrice)} → {formatPrice(t.exitPrice)}
            </p>
            <p className="text-xs text-mute">
              {formatDay(t.openedAt, true)} – {formatDay(t.closedAt, true)} · {t.reason}
            </p>
            <p className="text-xs text-mute">
              {formatAmount(t.size)} {market} · fees {formatUsd(t.fees)} · funding {signedUsd(Number(t.funding))}
            </p>
          </div>
          <Result value={t.net} className="shrink-0 font-semibold" />
        </li>
      ))}
    </ul>
  );
}
