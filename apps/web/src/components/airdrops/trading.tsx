import type { AirdropCardResponse, AirdropTradingView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Alert, Card } from '@/components/ui.tsx';
import { idleDays, VENUE_LABELS } from '@/lib/airdrops.ts';
import { formatAgo, formatAmount, formatDate, formatUsd } from '@/lib/format.ts';
import { agoLabel, Row } from './rows.tsx';

const pnlTone = (value: string | null): string => {
  if (value === null || Number(value) === 0) return 'text-zinc-100';
  return value.startsWith('-') ? 'text-red-300' : 'text-emerald-300';
};

function Pnl({ value }: Readonly<{ value: string | null }>): JSX.Element {
  return <span className={pnlTone(value)}>{formatUsd(value)}</span>;
}

/** Why there is nothing to show: not read yet, no account at the venue, or no trades. */
function emptyText(trading: AirdropTradingView, venue: string, scope: string): string {
  if (trading.checkedAt === null) return 'Not read yet: the wallets are read within the hour.';
  if (trading.accounts === 0) return `${venue} has no account for ${scope}.`;
  return 'No trades yet.';
}

function Figures({ trading, now }: Readonly<{ trading: AirdropTradingView; now: Date }>): JSX.Element | null {
  if (trading.fills === 0 || trading.lastAt === null || trading.firstAt === null) return null;
  return (
    <dl className="divide-y divide-zinc-800 text-sm">
      <Row label="Last trade">
        {agoLabel(trading.lastAt, now)}
        <span className="block text-xs text-zinc-500">{formatDate(trading.lastAt)}</span>
      </Row>
      <Row label="Volume">
        {formatUsd(trading.volumeUsd)}
        <span className="block text-xs text-zinc-500">{formatUsd(trading.volume7dUsd)} in the last 7 days</span>
      </Row>
      <Row label="Trades">
        {trading.fills.toLocaleString('en-US')}
        <span className="block text-xs text-zinc-500">since {formatDate(trading.firstAt)}</span>
      </Row>
      <Row label="Fees paid">{formatUsd(trading.feesUsd)}</Row>
      <Row label="Realized PnL">
        <Pnl value={trading.realizedPnlUsd} />
        <span className="block text-xs text-zinc-500">closed trades, after fees</span>
      </Row>
    </dl>
  );
}

/**
 * What the workspace's wallets did on the card's venue (Fase 2 A5), read from the venue by their
 * addresses: volume, fees, PnL and the accounts' equity, with the reminder of a farm left idle
 * when the card has no contracts to show it (see ActivityCard).
 */
export function TradingCard({ card, now }: Readonly<{ card: AirdropCardResponse; now: Date }>): JSX.Element | null {
  const trading = card.trading;
  if (trading === null) return null;
  const venue = VENUE_LABELS[trading.venue];
  const scope = card.mine && card.mine.walletIds.length > 0 ? 'the wallets you use for it' : 'your wallets';
  const idle = card.activity === null ? idleDays(card.tracking, card.lastActivityAt, now) : null;
  return (
    <Card title={`My trading on ${venue}`} description={`Trades of ${scope} on ${venue}.`}>
      {idle === null ? null : (
        <div className="mb-3">
          <Alert tone="warning">No trades for {idle} days.</Alert>
        </div>
      )}
      {trading.fills === 0 ? <p className="text-sm text-zinc-400">{emptyText(trading, venue, scope)}</p> : null}
      <Figures trading={trading} now={now} />
      {trading.accounts > 0 ? (
        <dl className="mt-1 divide-y divide-zinc-800 border-t border-zinc-800 text-sm">
          <Row label="Equity">{formatUsd(trading.equityUsd)}</Row>
          <Row label="Account PnL">
            <Pnl value={trading.pnlUsd} />
            <span className="block text-xs text-zinc-500">since opened, open positions included</span>
          </Row>
        </dl>
      ) : null}
      {trading.checkedAt === null ? null : (
        <p className="mt-2 text-xs text-zinc-500">
          {trading.complete || trading.accounts === 0 ? 'Read' : 'Older trades still being read; read'}{' '}
          {formatAgo(trading.checkedAt, now.getTime())}.
        </p>
      )}
    </Card>
  );
}

/** What the airdrop cost the workspace so far and, with the points noted, what each point cost (A5). */
export function CostCard({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element | null {
  const costs = card.costs;
  if (costs === null) return null;
  return (
    <Card title="Cost" description="Network fees, venue fees and what you noted as spent.">
      <dl className="divide-y divide-zinc-800 text-sm">
        <Row label="Spent so far">{formatUsd(costs.totalUsd)}</Row>
        <Row label="Points">{costs.points === null ? '—' : formatAmount(costs.points)}</Row>
        <Row label="Cost per point">
          {costs.perPointUsd === null ? '—' : `$${formatAmount(costs.perPointUsd)}`}
          {costs.points === null ? (
            <span className="block text-xs text-zinc-500">note the points in My tracking</span>
          ) : null}
        </Row>
      </dl>
      <PointsHistory history={card.pointsHistory} />
    </Card>
  );
}

/** At most this many days of the points history are listed. */
const HISTORY_SHOWN = 8;

/**
 * The points noted day by day (A8), newest first, with what each reading added: the progress of
 * programs that only show points on their own site.
 */
function PointsHistory({ history }: Readonly<{ history: AirdropCardResponse['pointsHistory'] }>): JSX.Element | null {
  if (history.length < 2) return null;
  const rows = history
    .map((entry, i) => ({ ...entry, added: i === 0 ? null : Number(entry.points) - Number(history[i - 1]?.points) }))
    .toReversed()
    .slice(0, HISTORY_SHOWN);
  return (
    <div className="mt-4">
      <p className="mb-1 text-xs font-medium text-zinc-400">Points over time</p>
      <ul className="space-y-1 text-xs">
        {rows.map((row) => (
          <li key={row.day} className="flex justify-between gap-3 tabular-nums">
            <span className="text-zinc-500">{formatDate(`${row.day}T00:00:00Z`)}</span>
            <span className="text-zinc-200">
              {formatAmount(row.points)}
              <Added value={row.added} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Added({ value }: Readonly<{ value: number | null }>): JSX.Element | null {
  if (value === null || value === 0) return null;
  return (
    <span className={value > 0 ? 'ml-2 text-emerald-300' : 'ml-2 text-red-300'}>
      {value > 0 ? '+' : ''}
      {formatAmount(String(value))}
    </span>
  );
}
