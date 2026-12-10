'use client';

import type { AirdropCardResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX, type ReactNode } from 'react';
import { ActivityCard, ActivityMissing } from '@/components/airdrops/activity.tsx';
import { ProjectData, ProjectDataMissing } from '@/components/airdrops/project-data.tsx';
import { TaskList } from '@/components/airdrops/task-list.tsx';
import { Timeline } from '@/components/airdrops/timeline.tsx';
import { CostCard, TradingCard } from '@/components/airdrops/trading.tsx';
import { TrackingCard } from '@/components/airdrops/tracking.tsx';
import { Alert, Badge, Card } from '@/components/ui.tsx';
import {
  CATEGORY_LABELS,
  COST_LABELS,
  daysUntil,
  formatDeadlineDay,
  relativeDay,
  STATUS_LABELS,
  STATUS_TONE,
} from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

function Fact({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="flex justify-between gap-3 py-2">
      <dt className="shrink-0 text-zinc-400">{label}</dt>
      <dd className="min-w-0 text-right break-words text-zinc-100">{children}</dd>
    </div>
  );
}

function External({ href, children }: Readonly<{ href: string; children: ReactNode }>): JSX.Element {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-emerald-300 hover:underline">
      {children}
    </a>
  );
}

function Details({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element {
  return (
    <Card title="Details">
      <dl className="divide-y divide-zinc-800 text-sm">
        <Fact label="Raised">{card.raisedUsd === null ? '—' : formatUsd(card.raisedUsd, true)}</Fact>
        <Fact label="Backers">{card.backers.length > 0 ? card.backers.join(', ') : '—'}</Fact>
        <Fact label="Chains">{card.chains.length > 0 ? card.chains.join(', ') : '—'}</Fact>
        <Fact label="Cost">{card.cost === null ? '—' : COST_LABELS[card.cost]}</Fact>
        {card.links.map((link) => (
          <Fact key={link.url} label={link.label}>
            <External href={link.url}>{new URL(link.url).hostname}</External>
          </Fact>
        ))}
        {card.sourceUrl ? (
          <Fact label="Picked in">
            <External href={card.sourceUrl}>channel post</External>
          </Fact>
        ) : null}
      </dl>
    </Card>
  );
}

function Deadlines({ card, now }: Readonly<{ card: AirdropCardResponse; now: Date }>): JSX.Element {
  return (
    <Card title="Deadlines">
      <ul className="space-y-2 text-sm">
        {card.deadlines.map((d) => (
          <li key={`${d.date}-${d.what}`} className={daysUntil(d.date, now) < 0 ? 'text-zinc-500' : 'text-zinc-100'}>
            <span className="flex justify-between gap-3">
              <span className="min-w-0 break-words">{d.what}</span>
              <span className="shrink-0 text-right text-xs">
                {formatDeadlineDay(d.date)}
                <span className="block text-zinc-500">{relativeDay(d.date, now)}</span>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Header({ card, curator }: Readonly<{ card: AirdropCardResponse; curator: boolean }>): JSX.Element {
  return (
    <header className="space-y-3">
      <Link href="/airdrops" className="text-sm text-zinc-400 hover:text-zinc-100">
        ← Airdrops
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight break-words">
            {card.name}
            {card.ticker ? <span className="ml-2 text-base font-normal text-zinc-500">${card.ticker}</span> : null}
          </h1>
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={STATUS_TONE[card.status]}>{STATUS_LABELS[card.status]}</Badge>
            <Badge>{CATEGORY_LABELS[card.category]}</Badge>
          </div>
        </div>
        {curator ? (
          <Link
            href={`/airdrops/edit?id=${card.id}`}
            className="rounded-lg bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-700"
          >
            Edit card
          </Link>
        ) : null}
      </div>
    </header>
  );
}

function Project({ id }: Readonly<{ id: string }>): JSX.Element {
  const { me, tenant } = useSession();
  const tenantId = tenant?.id;
  const loadCard = useCallback(
    () => (tenantId ? api.airdrop(tenantId, id) : Promise.resolve(undefined)),
    [tenantId, id],
  );
  const { data: card, error, reload } = useApiData(loadCard, cacheKey('airdrop', tenantId, id));
  const loadWallets = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const wallets = useApiData(loadWallets, cacheKey('wallets', tenantId));
  const [now] = useState(() => new Date());
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  if (!card || !tenant) return <p className="text-sm text-zinc-500">Loading…</p>;
  const canEdit = tenant.role === 'owner' || tenant.role === 'admin';
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Header card={card} curator={me.operator} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {card.why ? (
            <Card title="Why it is worth it">
              <p className="text-sm whitespace-pre-wrap text-zinc-200">{card.why}</p>
            </Card>
          ) : null}
          {/* On phones the deadlines come before the tasks; from the large breakpoint, in the side column. */}
          {card.deadlines.length > 0 ? (
            <div className="lg:hidden">
              <Deadlines card={card} now={now} />
            </div>
          ) : null}
          <TaskList tenantId={tenant.id} card={card} canEdit={canEdit} onSaved={reload} />
          <Timeline projectId={card.id} updates={card.updates} curator={me.operator} onSaved={reload} />
        </div>
        <div className="space-y-6">
          {card.deadlines.length > 0 ? (
            <div className="hidden lg:block">
              <Deadlines card={card} now={now} />
            </div>
          ) : null}
          <Details card={card} />
          {card.facts ? <ProjectData facts={card.facts} now={now} /> : null}
          {!card.facts && me.operator ? <ProjectDataMissing /> : null}
          <ActivityCard card={card} now={now} />
          {card.activity === null && card.trading === null && me.operator ? <ActivityMissing /> : null}
          <TradingCard card={card} now={now} />
          <CostCard card={card} />
          <TrackingCard
            tenantId={tenant.id}
            card={card}
            wallets={wallets.data?.wallets ?? []}
            canEdit={canEdit}
            onSaved={reload}
          />
        </div>
      </div>
    </div>
  );
}

function ProjectFromAddress(): JSX.Element {
  const id = useSearchParams().get('id');
  if (id === null) return <Alert tone="error">No airdrop given.</Alert>;
  return <Project id={id} />;
}

/** An airdrop card: why it is worth it, what to do, its timeline, and what this workspace does about it. */
export default function AirdropPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <ProjectFromAddress />
    </Suspense>
  );
}
