'use client';

import type { AirdropAlertView, AirdropAlertsResponse, ClaimableRewardView } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { projectHref } from '@/components/airdrops/airdrop-tile.tsx';
import { Alert, Badge, Card } from '@/components/ui.tsx';
import { AIRDROPS_HREF, ALERT_LABELS, alertsWorthShowing, merklClaimUrl, relativeDay } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { formatAmount, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';

/** Airdrop alerts (Fase 2 A6): what needs doing on the tracked cards, and the rewards waiting. */

const ALERT_TONE = { claim: 'good', snapshot: 'warn', deadline: 'neutral' } as const;

function alertDetail(alert: AirdropAlertView, now: Date): string {
  if (alert.deadline) return `${alert.deadline.what} · ${relativeDay(alert.deadline.date, now)}`;
  return alert.kind === 'claim' ? 'The tokens can be claimed now.' : 'A snapshot is announced.';
}

function AlertRow({
  alert,
  now,
  onDismiss,
}: Readonly<{ alert: AirdropAlertView; now: Date; onDismiss: (() => void) | undefined }>): JSX.Element {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <Link href={projectHref(alert.projectId)} className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium text-zinc-100">{alert.name}</span>
          <Badge tone={ALERT_TONE[alert.kind]}>{ALERT_LABELS[alert.kind]}</Badge>
        </span>
        <span className="block truncate text-xs text-zinc-400">{alertDetail(alert, now)}</span>
      </Link>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={`Dismiss the alert about ${alert.name}`}
          className="shrink-0 rounded-md px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
        >
          Dismiss
        </button>
      ) : null}
    </li>
  );
}

/** The alerts of the tracked cards; owners and admins dismiss them for the workspace. */
export function AlertsCard({
  tenantId,
  alerts,
  canDismiss,
  onChanged,
}: Readonly<{
  tenantId: string;
  alerts: readonly AirdropAlertView[];
  canDismiss: boolean;
  onChanged: () => Promise<void>;
}>): JSX.Element | null {
  const [now] = useState(() => new Date());
  const [error, setError] = useState<string | undefined>();
  if (alerts.length === 0) return null;
  const dismiss = (key: string): void => {
    setError(undefined);
    api
      .dismissAirdropAlert(tenantId, key)
      .then(onChanged)
      .catch((e: unknown) => {
        setError(errorMessage(e));
      });
  };
  return (
    <Card title="Alerts" description="Claims, snapshots and deadlines of the next 7 days, on the cards you track.">
      {error === undefined ? null : <Alert tone="error">{error}</Alert>}
      <ul className="divide-y divide-zinc-800 text-sm">
        {alerts.map((alert) => (
          <AlertRow
            key={alert.key}
            alert={alert}
            now={now}
            onDismiss={
              canDismiss
                ? () => {
                    dismiss(alert.key);
                  }
                : undefined
            }
          />
        ))}
      </ul>
    </Card>
  );
}

function RewardRow({ reward }: Readonly<{ reward: ClaimableRewardView }>): JSX.Element {
  const pending = reward.pending === '0' ? null : `${formatAmount(reward.pending)} pending`;
  return (
    <li>
      <a
        href={merklClaimUrl(reward.address)}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center justify-between gap-3 py-2.5"
      >
        <span className="min-w-0">
          <span className="block truncate font-medium text-zinc-100">
            {formatAmount(reward.claimable)} {reward.symbol}
          </span>
          <span className="block truncate text-xs text-zinc-400">
            {[reward.walletLabel, reward.chainName, pending].filter((part) => part !== null).join(' · ')}
          </span>
        </span>
        <span className="shrink-0 text-right text-sm text-zinc-200">
          {reward.valueUsd === null ? 'No price' : formatUsd(reward.valueUsd)}
        </span>
      </a>
    </li>
  );
}

/** The rewards the wallets can claim on Merkl, the biggest first; each opens Merkl's claim page. */
export function RewardsCard({ data }: Readonly<{ data: AirdropAlertsResponse }>): JSX.Element | null {
  if (data.rewards.length === 0) return null;
  return (
    <Card
      title="Rewards to claim"
      description={`${formatUsd(data.rewardsValueUsd)} on Merkl, claimed with your wallet on Merkl's page. Checked every 6 hours.`}
    >
      <ul className="divide-y divide-zinc-800 text-sm">
        {data.rewards.map((reward) => (
          <RewardRow key={`${reward.walletId}/${reward.chainId}/${reward.assetId}`} reward={reward} />
        ))}
      </ul>
    </Card>
  );
}

/** On the home: how many alerts and what the rewards are worth, a way to the airdrops. */
export function AlertsBanner({ data }: Readonly<{ data: AirdropAlertsResponse }>): JSX.Element | null {
  if (!alertsWorthShowing(data)) return null;
  const count = data.alerts.length;
  const noun = count === 1 ? 'alert' : 'alerts';
  const parts = [
    count > 0 ? `${String(count)} airdrop ${noun}` : null,
    Number(data.rewardsValueUsd) > 0 ? `${formatUsd(data.rewardsValueUsd)} in rewards to claim` : null,
  ].filter((part) => part !== null);
  return (
    <Link
      href={AIRDROPS_HREF}
      className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100 hover:bg-emerald-500/15"
    >
      <span>{parts.join(' · ')}</span>
      <span aria-hidden="true">→</span>
    </Link>
  );
}
