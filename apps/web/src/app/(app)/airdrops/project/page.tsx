'use client';

import type { AirdropCardResponse, AirdropLink } from '@defigents/api-contract';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX, type ReactNode } from 'react';
import { ActivityCard, ActivityMissing } from '@/components/airdrops/activity.tsx';
import { ProjectLogo } from '@/components/airdrops/logo.tsx';
import { FarmLog, MyFarming } from '@/components/airdrops/my-farming.tsx';
import { ProjectData, ProjectDataMissing } from '@/components/airdrops/project-data.tsx';
import { TaskList } from '@/components/airdrops/task-list.tsx';
import { Timeline } from '@/components/airdrops/timeline.tsx';
import { TradingCard } from '@/components/airdrops/trading.tsx';
import { TrackingCard } from '@/components/airdrops/tracking.tsx';
import { Alert, Badge, Button, Card, cn } from '@/components/ui.tsx';
import {
  CATEGORY_LABELS,
  COST_LABELS,
  daysUntil,
  formatDeadlineDay,
  LINK_KIND_LABELS,
  PRIORITY_LABELS,
  PRIORITY_TONE,
  relativeDay,
  REQUIREMENT_LABELS,
  STATUS_LABELS,
  STATUS_TONE,
  AIRDROPS_HREF,
} from '@/lib/airdrops.ts';
import { api } from '@/lib/api.ts';
import { formatDate, formatUsd } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useSession } from '@/lib/session.tsx';
import { cacheKey, clearApiCache, useApiData } from '@/lib/use-api-data.ts';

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

/** A day of the card (`2026-12-10`) as the pages show dates. */
const day = (date: string): string => formatDate(`${date}T00:00:00Z`);

/** The risks shown before "Show all". */
const RISKS_SHOWN = 3;
/** A longer "why" is cut to three lines until "Read more". */
const WHY_SHORT = 280;

/**
 * Our judgement (A8), kept short (A9): priority, why it is worth it in three lines, the main risks;
 * the rest on "Read more".
 */
function OurTake({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (card.why === '' && card.risks.length === 0 && card.priority === null) return null;
  const long = card.why.length > WHY_SHORT || card.why.includes('\n') || card.risks.length > RISKS_SHOWN;
  const risks = open ? card.risks : card.risks.slice(0, RISKS_SHOWN);
  return (
    <Card title="Our take" description={card.reviewedAt ? `Reviewed ${day(card.reviewedAt)}` : undefined}>
      {card.priority ? (
        <div className="mb-3">
          <Badge tone={PRIORITY_TONE[card.priority]}>{PRIORITY_LABELS[card.priority]}</Badge>
        </div>
      ) : null}
      {card.why ? (
        <p className={cn('text-sm whitespace-pre-wrap text-zinc-200', open ? null : 'line-clamp-3')}>{card.why}</p>
      ) : null}
      {risks.length > 0 ? (
        <div className="mt-4">
          <p className="mb-1.5 text-xs font-medium tracking-wide text-zinc-400 uppercase">Main risks</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-300">
            {risks.map((risk) => (
              <li key={risk}>{risk}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {long ? (
        <button
          type="button"
          onClick={() => {
            setOpen(!open);
          }}
          className="mt-3 text-sm text-emerald-300 hover:underline"
        >
          {open ? 'Read less' : 'Read more'}
        </button>
      ) : null}
    </Card>
  );
}

/** What farming it asks for, besides the tasks: accounts, capital, time and cost. */
function WhatItTakes({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element | null {
  const rows = [
    ['Capital', card.capital],
    ['Time', card.timeNeeded],
    ['Cost', card.cost === null ? null : COST_LABELS[card.cost]],
  ].filter((row): row is [string, string] => row[1] !== null);
  if (card.requirements.length === 0 && rows.length === 0) return null;
  return (
    <Card title="What it takes">
      {card.requirements.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {card.requirements.map((r) => (
            <Badge key={r}>{REQUIREMENT_LABELS[r]}</Badge>
          ))}
        </div>
      ) : null}
      {rows.length > 0 ? (
        <dl className="mt-2 divide-y divide-zinc-800 text-sm">
          {rows.map(([label, value]) => (
            <Fact key={label} label={label}>
              {value}
            </Fact>
          ))}
        </dl>
      ) : null}
    </Card>
  );
}

/** Tokenomics, points conversion, seasons… each with its source and the day it was true. */
function KeyFacts({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element | null {
  if (card.keyFacts.length === 0) return null;
  return (
    <Card title="Key facts">
      <dl className="divide-y divide-zinc-800 text-sm">
        {card.keyFacts.map((fact) => (
          <Fact key={`${fact.label}-${fact.value}`} label={fact.label}>
            {fact.value}
            {fact.sourceUrl || fact.asOf ? (
              <span className="block text-xs text-zinc-500">
                {fact.asOf ? day(fact.asOf) : null}
                {fact.sourceUrl && fact.asOf ? ' · ' : null}
                {fact.sourceUrl ? <External href={fact.sourceUrl}>source</External> : null}
              </span>
            ) : null}
          </Fact>
        ))}
      </dl>
    </Card>
  );
}

const hostOf = (url: string): string => new URL(url).hostname.replace(/^www\./, '');

/** The project's own pages first, the sources the card was written from last. */
function LinkRows({ links }: Readonly<{ links: readonly AirdropLink[] }>): JSX.Element {
  const ordered = links.toSorted((a, b) => Number(a.kind === 'source') - Number(b.kind === 'source'));
  return (
    <>
      {ordered.map((link) => (
        <Fact key={link.url} label={link.kind === 'other' ? link.label : LINK_KIND_LABELS[link.kind]}>
          <External href={link.url}>{link.kind === 'other' ? hostOf(link.url) : link.label}</External>
        </Fact>
      ))}
    </>
  );
}

function Details({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element {
  return (
    <Card title="Details">
      <dl className="divide-y divide-zinc-800 text-sm">
        <Fact label="Raised">{card.raisedUsd === null ? '—' : formatUsd(card.raisedUsd, true)}</Fact>
        <Fact label="Backers">{card.backers.length > 0 ? card.backers.join(', ') : '—'}</Fact>
        <Fact label="Chains">{card.chains.length > 0 ? card.chains.join(', ') : '—'}</Fact>
        <LinkRows links={card.links} />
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

/**
 * What there is to know about the project but is not needed to farm it (A9), folded: key facts,
 * details and links, the public data read about it, the timeline of news.
 */
function MoreAbout({
  card,
  now,
  curator,
  onSaved,
}: Readonly<{ card: AirdropCardResponse; now: Date; curator: boolean; onSaved: () => Promise<void> }>) {
  return (
    <details className="group rounded-2xl border border-zinc-800 bg-zinc-900/60">
      <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-zinc-100 sm:px-6">
        More about the project
        <span className="ml-2 font-normal text-zinc-500">key facts, links, funding, news</span>
      </summary>
      <div className="grid gap-6 border-t border-zinc-800 p-4 sm:p-6 lg:grid-cols-2">
        <div className="space-y-6">
          <KeyFacts card={card} />
          <Timeline projectId={card.id} updates={card.updates} curator={curator} onSaved={onSaved} />
        </div>
        <div className="space-y-6">
          <Details card={card} />
          {card.facts ? <ProjectData facts={card.facts} now={now} /> : null}
          {!card.facts && curator ? <ProjectDataMissing /> : null}
        </div>
      </div>
    </details>
  );
}

/** The curator publishes a draft, or takes the card back to draft. */
function PublishButton({ card, onSaved }: Readonly<{ card: AirdropCardResponse; onSaved: () => void }>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = (): void => {
    setBusy(true);
    setError(null);
    api
      .publishAirdrop(card.id, !card.published)
      .then(() => {
        clearApiCache();
        onSaved();
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <>
      <Button variant={card.published ? 'ghost' : 'primary'} busy={busy} onClick={toggle}>
        {card.published ? 'Back to draft' : 'Publish'}
      </Button>
      {error ? <Alert tone="error">{error}</Alert> : null}
    </>
  );
}

/**
 * The way to join (A9): our referral when the card has one, marked as ours with what it gives;
 * otherwise the project's app.
 */
function Join({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element | null {
  const href = card.referral?.url ?? card.links.find((link) => link.kind === 'app')?.url;
  if (href === undefined) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-emerald-400"
    >
      {card.referral ? 'Join with our link' : 'Open the app'}
    </a>
  );
}

/** What our referral is, under the buttons: it is ours, its code and what it gives. */
function ReferralTerms({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element | null {
  const referral = card.referral;
  if (referral === null) return null;
  const terms = ['Our referral link', referral.code ? `code ${referral.code}` : null, referral.benefit];
  return <p className="text-xs text-zinc-500">{terms.filter((t) => t !== null).join(' · ')}</p>;
}

function Header({
  card,
  curator,
  onSaved,
}: Readonly<{ card: AirdropCardResponse; curator: boolean; onSaved: () => void }>): JSX.Element {
  return (
    <header className="space-y-3">
      <Link href={AIRDROPS_HREF} className="text-sm text-zinc-400 hover:text-zinc-100">
        ← Airdrops
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-4">
          <ProjectLogo projectId={card.id} name={card.name} version={card.logoVersion} size="large" />
          <div className="min-w-0 space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight break-words">
              {card.name}
              {card.ticker ? <span className="ml-2 text-base font-normal text-zinc-500">${card.ticker}</span> : null}
            </h1>
            {card.tagline ? <p className="text-sm text-zinc-300">{card.tagline}</p> : null}
            <div className="flex flex-wrap gap-1.5">
              {card.published ? null : <Badge tone="warn">Draft</Badge>}
              <Badge tone={STATUS_TONE[card.status]}>{STATUS_LABELS[card.status]}</Badge>
              <Badge>{CATEGORY_LABELS[card.category]}</Badge>
            </div>
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-start gap-2">
            <Join card={card} />
            {curator ? (
              <>
                <PublishButton card={card} onSaved={onSaved} />
                <Link
                  href={`/airdrops/edit?id=${card.id}`}
                  className="rounded-lg bg-zinc-800 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-700"
                >
                  Edit card
                </Link>
              </>
            ) : null}
          </div>
          <ReferralTerms card={card} />
        </div>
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
  const deadlines = card.deadlines.length > 0;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Header card={card} curator={me.operator} onSaved={() => void reload()} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <MyFarming tenantId={tenant.id} card={card} canEdit={canEdit} now={now} onSaved={reload} />
          {/* On phones the deadlines come before the tasks; from the large breakpoint, in the side column. */}
          {deadlines ? (
            <div className="lg:hidden">
              <Deadlines card={card} now={now} />
            </div>
          ) : null}
          <TaskList tenantId={tenant.id} card={card} canEdit={canEdit} operator={me.operator} onSaved={reload} />
          <OurTake card={card} />
          <FarmLog card={card} />
        </div>
        <div className="space-y-6">
          {deadlines ? (
            <div className="hidden lg:block">
              <Deadlines card={card} now={now} />
            </div>
          ) : null}
          <WhatItTakes card={card} />
          <ActivityCard card={card} now={now} />
          {card.activity === null && card.trading === null && me.operator ? <ActivityMissing /> : null}
          <TradingCard card={card} now={now} />
          <TrackingCard
            tenantId={tenant.id}
            card={card}
            wallets={wallets.data?.wallets ?? []}
            canEdit={canEdit}
            onSaved={reload}
          />
        </div>
      </div>
      <MoreAbout card={card} now={now} curator={me.operator} onSaved={reload} />
    </div>
  );
}

function ProjectFromAddress(): JSX.Element {
  const id = useSearchParams().get('id');
  if (id === null) return <Alert tone="error">No airdrop given.</Alert>;
  return <Project id={id} />;
}

/**
 * An airdrop card (A9 layout, the same for every kind of airdrop): what the workspace farmed and
 * the tasks first, our take in short, the history; what it takes and the activity read beside;
 * everything else about the project folded at the bottom.
 */
export default function AirdropPage(): JSX.Element {
  return (
    <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}>
      <ProjectFromAddress />
    </Suspense>
  );
}
