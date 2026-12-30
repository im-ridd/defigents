'use client';

import type {
  AirdropAlertsResponse,
  AirdropAlertView,
  AirdropSummary,
  ClaimableRewardView,
} from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type JSX, type ReactNode } from 'react';
import { PointsForm } from '@/components/airdrops/my-farming.tsx';
import type { ListActions } from '@/components/airdrops/project-rows.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Alert, Badge, Section, WorkArea } from '@/components/ui.tsx';
import { ALERT_LABELS, merklClaimUrl, projectHref, relativeDay } from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { pointsToNote } from '@/lib/farming.ts';
import { formatAmount, formatUsd, plural } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

/**
 * What waits for the user, before the lists: claims, snapshots and deadlines of the tracked cards (Fase 2
 * A6), points to note again (A9), and the rewards the wallets can claim on Merkl.
 */

const ALERT_TONE = { claim: 'info', snapshot: 'warn', deadline: 'neutral' } as const;

function RowAction({
  label,
  expanded,
  onClick,
  children,
}: Readonly<{ label: string; expanded?: boolean; onClick: () => void; children: ReactNode }>): JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={expanded}
      onClick={onClick}
      className="shrink-0 rounded-lg px-2 py-1 text-sm font-medium text-accent hover:text-ink"
    >
      {children}
    </button>
  );
}

/** One thing to do: what and why, then the button that does it; `children` opens under it. */
function Waiting({
  what,
  why,
  action,
  children,
}: Readonly<{ what: ReactNode; why: ReactNode; action: ReactNode; children?: ReactNode }>): JSX.Element {
  return (
    <li className="py-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-ink">{what}</div>
          <p className="mt-0.5 text-xs text-sub">{why}</p>
        </div>
        {action}
      </div>
      {children}
    </li>
  );
}

function alertDetail(alert: AirdropAlertView, now: Date): string {
  if (alert.deadline) return `${alert.deadline.what} · ${relativeDay(alert.deadline.date, now)}`;
  return alert.kind === 'claim' ? 'The tokens can be claimed now.' : 'A snapshot is announced.';
}

const CardLink = ({ id, name }: Readonly<{ id: string; name: string }>): JSX.Element => (
  <Link href={projectHref(id)} className="hover:underline">
    {name}
  </Link>
);

function PointsRow({
  project,
  days,
  actions,
}: Readonly<{ project: AirdropSummary; days: number; actions: ListActions | undefined }>): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <Waiting
      what={<CardLink id={project.id} name={project.name} />}
      why={<span className="text-warn">Points not noted for {days} days</span>}
      action={
        actions ? (
          <RowAction
            label={`Note the points of ${project.name}`}
            expanded={open}
            onClick={() => {
              setOpen(!open);
            }}
          >
            {open ? 'Cancel' : 'Note points'}
          </RowAction>
        ) : null
      }
    >
      {open && actions ? (
        <div className="mt-3 max-w-sm">
          <PointsForm
            tenantId={actions.tenantId}
            projectId={project.id}
            current={project.points}
            compact
            onSaved={actions.onSaved}
          />
        </div>
      ) : null}
    </Waiting>
  );
}

function Reward({ reward }: Readonly<{ reward: ClaimableRewardView }>): JSX.Element {
  const pending = reward.pending === '0' ? null : `${formatAmount(reward.pending)} pending`;
  return (
    <li>
      <a
        href={merklClaimUrl(reward.address)}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center justify-between gap-3 py-2.5 hover:opacity-80"
      >
        <span className="min-w-0">
          <span className="block truncate text-ink">
            {formatAmount(reward.claimable)} {reward.symbol}
          </span>
          <span className="block truncate text-xs text-mute">
            {[reward.walletLabel, reward.chainName, pending].filter((part) => part !== null).join(' · ')}
          </span>
        </span>
        <span className="shrink-0 text-right text-ink tabular-nums">
          {reward.valueUsd === null ? 'No price' : formatUsd(reward.valueUsd)} <span aria-hidden>↗</span>
        </span>
      </a>
    </li>
  );
}

/** The rewards on Merkl in one line, the biggest first once opened; each opens Merkl's claim page. */
function Rewards({ data }: Readonly<{ data: AirdropAlertsResponse }>): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <Waiting
      what={`${formatUsd(data.rewardsValueUsd)} to claim on Merkl`}
      why={`${plural(data.rewards.length, 'reward')}, claimed with your wallet on Merkl's page. Checked every 6 hours.`}
      action={
        <RowAction
          label="Rewards to claim"
          expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? 'Hide' : 'Show'}
        </RowAction>
      }
    >
      {open ? (
        <ul className="mt-2 divide-y divide-line border-t border-line text-sm">
          {data.rewards.map((reward) => (
            <Reward key={`${reward.walletId}/${reward.chainId}/${reward.assetId}`} reward={reward} />
          ))}
        </ul>
      ) : null}
    </Waiting>
  );
}

/** Nothing when nothing waits; owners and admins dismiss the alerts for the workspace. */
export function ForYou({
  tenantId,
  projects,
  now,
  actions,
}: Readonly<{
  tenantId: string;
  projects: readonly AirdropSummary[];
  now: Date;
  actions: ListActions | undefined;
}>): JSX.Element | null {
  const load = useCallback(() => api.airdropAlerts(tenantId), [tenantId]);
  const alerts = useApiData(load, cacheKey('airdrop-alerts', tenantId));
  const [error, setError] = useState<string | undefined>();
  const { data, reload } = alerts;
  const points = pointsToNote(projects, now);
  const rewards = data !== undefined && data.rewards.length > 0 ? data : undefined;
  const count = (data?.alerts.length ?? 0) + points.length + (rewards === undefined ? 0 : 1);
  if (count === 0) return alerts.error === undefined ? null : <RefreshError requests={[alerts]} />;
  const dismiss = (key: string): void => {
    setError(undefined);
    api
      .dismissAirdropAlert(tenantId, key)
      .then(reload)
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      });
  };
  return (
    <WorkArea>
      <Section title="For you" count={count} hint="Claims, snapshots and deadlines of the next 7 days, points to note.">
        <RefreshError requests={[alerts]} />
        {error === undefined ? null : <Alert tone="error">{error}</Alert>}
        <ul className="divide-y divide-line text-sm">
          {data?.alerts.map((alert) => (
            <Waiting
              key={alert.key}
              what={
                <>
                  <CardLink id={alert.projectId} name={alert.name} />
                  <Badge tone={ALERT_TONE[alert.kind]}>{ALERT_LABELS[alert.kind]}</Badge>
                </>
              }
              why={alertDetail(alert, now)}
              action={
                actions ? (
                  <RowAction
                    label={`Dismiss the alert about ${alert.name}`}
                    onClick={() => {
                      dismiss(alert.key);
                    }}
                  >
                    Dismiss
                  </RowAction>
                ) : null
              }
            />
          ))}
          {points.map(({ project, days }) => (
            <PointsRow key={project.id} project={project} days={days} actions={actions} />
          ))}
          {rewards === undefined ? null : <Rewards data={rewards} />}
        </ul>
      </Section>
    </WorkArea>
  );
}
