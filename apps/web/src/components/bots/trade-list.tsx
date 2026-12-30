import type { BotTradeView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { ListTable, ListTableItem, type ColumnTitle } from '@/components/list-table.tsx';
import { Empty } from '@/components/ui.tsx';
import { formatAmount, formatDay, formatPrice, formatUsd, signedUsd } from '@/lib/format.ts';
import { SideText } from './bot-row.tsx';
import { Result } from './parts.tsx';

const COLUMNS = '@xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_5.5rem]';
const MIDDLE = 'hidden @xl:block text-right text-ink tabular-nums';
const UNDER = 'block text-xs text-sub';
const HEAD: readonly ColumnTitle[] = [
  { label: 'Trade' },
  { label: 'Size' },
  { label: 'Closed by' },
  { label: 'Result' },
];

function TradeRow({ trade, market }: Readonly<{ trade: BotTradeView; market: string }>): JSX.Element {
  const size = `${formatAmount(trade.size)} ${market}`;
  const costs = (
    <>
      <span className="whitespace-nowrap">fees {formatUsd(trade.fees)}</span> ·{' '}
      <span className="whitespace-nowrap">funding {signedUsd(Number(trade.funding))}</span>
    </>
  );
  const opened = formatDay(trade.openedAt, true);
  const closed = formatDay(trade.closedAt, true);
  return (
    <ListTableItem columns={COLUMNS}>
      <div className="min-w-0 tabular-nums">
        <p className="font-medium text-ink">
          <SideText side={trade.side} /> {formatPrice(trade.entryPrice)} → {formatPrice(trade.exitPrice)}
        </p>
        <p className="mt-0.5 text-xs text-sub">
          <span className="@xl:hidden">
            {opened} – {closed} · {trade.reason}
            <span className="block text-mute">
              {size} · {costs}
            </span>
          </span>
          <span className="hidden @xl:inline">opened {opened}</span>
        </p>
      </div>
      <p className={MIDDLE}>
        {size}
        <span className={UNDER}>{costs}</span>
      </p>
      <p className={MIDDLE}>
        {trade.reason}
        <span className={UNDER}>{closed}</span>
      </p>
      <Result value={trade.net} className="text-right font-medium" />
    </ListTableItem>
  );
}

/** The positions a bot closed, the latest first. */
export function TradeList({
  trades,
  market,
}: Readonly<{ trades: readonly BotTradeView[]; market: string }>): JSX.Element {
  if (trades.length === 0) return <Empty>No closed position yet.</Empty>;
  return (
    <ListTable columns={COLUMNS} head={HEAD}>
      {trades.map((t) => (
        <TradeRow key={`${t.openedAt}-${t.closedAt}`} trade={t} market={market} />
      ))}
    </ListTable>
  );
}
