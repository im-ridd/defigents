import type { AirdropCardResponse } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Alert, Card } from '@/components/ui.tsx';
import { idleDays } from '@/lib/airdrops.ts';
import { formatDate, formatUsd } from '@/lib/format.ts';
import { agoLabel, Row } from './rows.tsx';

/**
 * What the workspace's wallets did with the project (Fase 2 A4), from the history already read:
 * the transactions they sent to its contracts and the fees, and a reminder when a project being
 * farmed has not been used for a while (on its contracts or, see TradingCard, on its venue).
 */
export function ActivityCard({ card, now }: Readonly<{ card: AirdropCardResponse; now: Date }>): JSX.Element | null {
  const activity = card.activity;
  if (activity === null) return null;
  const idle = idleDays(card.tracking, card.lastActivityAt, now);
  const scope = card.mine && card.mine.walletIds.length > 0 ? 'the wallets you use for it' : 'your wallets';
  return (
    <Card title="My activity" description={`Transactions ${scope} sent to its contracts.`}>
      {idle === null ? null : (
        <div className="mb-3">
          <Alert tone="warning">Not used for {idle} days.</Alert>
        </div>
      )}
      {activity.transactions === 0 || activity.lastAt === null || activity.firstAt === null ? (
        <p className="text-sm text-zinc-400">None yet.</p>
      ) : (
        <dl className="divide-y divide-zinc-800 text-sm">
          <Row label="Last used">
            {agoLabel(activity.lastAt, now)}
            <span className="block text-xs text-zinc-500">{formatDate(activity.lastAt)}</span>
          </Row>
          <Row label="Transactions">
            {activity.transactions}
            {activity.wallets > 1 ? ` from ${String(activity.wallets)} wallets` : ''}
            <span className="block text-xs text-zinc-500">since {formatDate(activity.firstAt)}</span>
          </Row>
          <Row label="Fees paid">
            {formatUsd(activity.feesUsd)}
            {activity.unpricedFees > 0 ? (
              <span className="block text-xs text-zinc-500">{activity.unpricedFees} without a price</span>
            ) : null}
          </Row>
        </dl>
      )}
    </Card>
  );
}

/** For the curator: the card names no contracts, so no workspace sees its activity. */
export function ActivityMissing(): JSX.Element {
  return (
    <Card title="My activity">
      <p className="text-sm text-zinc-400">
        Add the project's contracts or programs in Edit card to see what the wallets did with it.
      </p>
    </Card>
  );
}
