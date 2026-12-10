import type { AirdropCardResponse } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { Alert, Card } from '@/components/ui.tsx';
import { daysSince, idleDays } from '@/lib/airdrops.ts';
import { formatDate, formatUsd } from '@/lib/format.ts';

function Row({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="flex justify-between gap-3 py-2">
      <dt className="shrink-0 text-zinc-400">{label}</dt>
      <dd className="min-w-0 text-right text-zinc-100">{children}</dd>
    </div>
  );
}

function agoLabel(iso: string, now: Date): string {
  const days = daysSince(iso, now);
  if (days === 0) return 'today';
  return days === 1 ? 'yesterday' : `${String(days)} days ago`;
}

/**
 * What the workspace's wallets did with the project (Fase 2 A4), from the history already read:
 * the transactions they sent to its contracts, the fees and the cost so far, and a reminder when a
 * project being farmed has not been used for a while.
 */
export function ActivityCard({ card, now }: Readonly<{ card: AirdropCardResponse; now: Date }>): JSX.Element | null {
  const activity = card.activity;
  if (activity === null) return null;
  const idle = idleDays(card.tracking, activity.lastAt, now);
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
      <dl className="mt-1 border-t border-zinc-800 text-sm">
        <Row label="Cost so far">
          {formatUsd(activity.costUsd)}
          <span className="block text-xs text-zinc-500">fees and what you noted as spent</span>
        </Row>
      </dl>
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
