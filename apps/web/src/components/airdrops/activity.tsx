import type { AirdropCardResponse } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Alert, Section } from '@/components/ui.tsx';
import { idleDays } from '@/lib/airdrops.ts';
import { formatDate, formatUsd } from '@/lib/format.ts';
import { agoLabel, Row, RowList, Under } from './rows.tsx';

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
    <Section title="My activity" hint={`Transactions ${scope} sent to its contracts.`}>
      {idle === null ? null : (
        <div className="mb-3">
          <Alert tone="warning">Not used for {idle} days.</Alert>
        </div>
      )}
      {activity.transactions === 0 || activity.lastAt === null || activity.firstAt === null ? (
        <p className="text-sm text-sub">None yet.</p>
      ) : (
        <RowList>
          <Row label="Last used">
            {agoLabel(activity.lastAt, now)}
            <Under>{formatDate(activity.lastAt)}</Under>
          </Row>
          <Row label="Transactions">
            {activity.transactions}
            {activity.wallets > 1 ? ` from ${String(activity.wallets)} wallets` : ''}
            <Under>since {formatDate(activity.firstAt)}</Under>
          </Row>
          <Row label="Fees paid">
            {formatUsd(activity.feesUsd)}
            {activity.unpricedFees > 0 ? <Under>{activity.unpricedFees} without a price</Under> : null}
          </Row>
        </RowList>
      )}
    </Section>
  );
}

/** For the curator: the card names no contracts, so no workspace sees its activity. */
export function ActivityMissing(): JSX.Element {
  return (
    <Section title="My activity">
      <p className="text-sm text-sub">
        Add the project's contracts or programs in Edit card to see what the wallets did with it.
      </p>
    </Section>
  );
}
