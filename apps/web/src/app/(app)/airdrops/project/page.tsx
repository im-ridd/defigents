'use client';

import type { AirdropCardResponse, AirdropLink } from '@defigents/api-contract';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState, type JSX } from 'react';
import { ActivityCard, ActivityMissing } from '@/components/airdrops/activity.tsx';
import { ProjectLogo } from '@/components/airdrops/logo.tsx';
import { FarmLog, MyFarming } from '@/components/airdrops/my-farming.tsx';
import { ProjectData, ProjectDataMissing } from '@/components/airdrops/project-data.tsx';
import { External, Part, Row, RowList, Under } from '@/components/airdrops/rows.tsx';
import { TaskList } from '@/components/airdrops/task-list.tsx';
import { Timeline } from '@/components/airdrops/timeline.tsx';
import { TradingCard } from '@/components/airdrops/trading.tsx';
import { TrackingCard } from '@/components/airdrops/tracking.tsx';
import { RefreshError } from '@/components/refresh-error.tsx';
import {
  Alert,
  BackLink,
  Badge,
  Button,
  cn,
  Columns,
  Fold,
  Folds,
  Section,
  TextButton,
  WorkArea,
} from '@/components/ui.tsx';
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
    <Section
      title="Our take"
      actions={
        <span className="flex items-center gap-3 text-sm text-sub">
          {card.reviewedAt ? `Reviewed ${day(card.reviewedAt)}` : null}
          {card.priority ? <Badge tone={PRIORITY_TONE[card.priority]}>{PRIORITY_LABELS[card.priority]}</Badge> : null}
        </span>
      }
    >
      <div className="max-w-3xl space-y-4 text-sm">
        {card.why ? (
          <p className={cn('whitespace-pre-wrap text-sub', open ? null : 'line-clamp-3')}>{card.why}</p>
        ) : null}
        {risks.length > 0 ? (
          <div>
            <p className="mb-1.5 font-medium text-ink">Main risks</p>
            <ul className="list-disc space-y-1 pl-5 text-sub">
              {risks.map((risk) => (
                <li key={risk}>{risk}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {long ? (
          <TextButton
            onClick={() => {
              setOpen(!open);
            }}
          >
            {open ? 'Read less' : 'Read more'}
          </TextButton>
        ) : null}
      </div>
    </Section>
  );
}

/** What farming it asks for, besides the tasks: accounts, capital, time and cost. */
function WhatItTakes({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element | null {
  const needs = card.requirements.map((r) => REQUIREMENT_LABELS[r]).join(', ');
  const rows = [
    ['You need', needs === '' ? null : needs],
    ['Capital', card.capital],
    ['Time', card.timeNeeded],
    ['Cost', card.cost === null ? null : COST_LABELS[card.cost]],
  ].filter((row): row is [string, string] => row[1] !== null);
  if (rows.length === 0) return null;
  return (
    <Section title="What it takes">
      <RowList>
        {rows.map(([label, value]) => (
          <Row key={label} label={label}>
            {value}
          </Row>
        ))}
      </RowList>
    </Section>
  );
}

/** Tokenomics, points conversion, seasons… each with its source and the day it was true. */
function KeyFacts({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element | null {
  if (card.keyFacts.length === 0) return null;
  return (
    <Part title="Key facts">
      <RowList>
        {card.keyFacts.map((fact) => (
          <Row key={`${fact.label}-${fact.value}`} label={fact.label}>
            {fact.value}
            {fact.sourceUrl || fact.asOf ? (
              <Under>
                {fact.asOf ? day(fact.asOf) : null}
                {fact.sourceUrl && fact.asOf ? ' · ' : null}
                {fact.sourceUrl ? <External href={fact.sourceUrl}>source</External> : null}
              </Under>
            ) : null}
          </Row>
        ))}
      </RowList>
    </Part>
  );
}

const hostOf = (url: string): string => new URL(url).hostname.replace(/^www\./, '');

/** The project's own pages first, the sources the card was written from last. */
function LinkRows({ links }: Readonly<{ links: readonly AirdropLink[] }>): JSX.Element {
  const ordered = links.toSorted((a, b) => Number(a.kind === 'source') - Number(b.kind === 'source'));
  return (
    <>
      {ordered.map((link) => (
        <Row key={link.url} label={link.kind === 'other' ? link.label : LINK_KIND_LABELS[link.kind]}>
          <External href={link.url}>{link.kind === 'other' ? hostOf(link.url) : link.label}</External>
        </Row>
      ))}
    </>
  );
}

function Details({ card }: Readonly<{ card: AirdropCardResponse }>): JSX.Element {
  return (
    <Part title="Details">
      <RowList>
        <Row label="Raised">{card.raisedUsd === null ? '—' : formatUsd(card.raisedUsd, true)}</Row>
        <Row label="Backers">{card.backers.length > 0 ? card.backers.join(', ') : '—'}</Row>
        <Row label="Chains">{card.chains.length > 0 ? card.chains.join(', ') : '—'}</Row>
        <LinkRows links={card.links} />
        {card.sourceUrl ? (
          <Row label="Picked in">
            <External href={card.sourceUrl}>channel post</External>
          </Row>
        ) : null}
      </RowList>
    </Part>
  );
}

function Deadlines({ card, now }: Readonly<{ card: AirdropCardResponse; now: Date }>): JSX.Element {
  return (
    <Section title="Deadlines">
      <ul className="divide-y divide-line text-sm">
        {card.deadlines.map((d) => (
          <li
            key={`${d.date}-${d.what}`}
            className={cn('py-2.5', daysUntil(d.date, now) < 0 ? 'text-mute' : 'text-ink')}
          >
            <span className="flex justify-between gap-3">
              <span className="min-w-0 break-words">{d.what}</span>
              <span className="shrink-0 text-right text-xs">
                {formatDeadlineDay(d.date)}
                <span className="block text-mute">{relativeDay(d.date, now)}</span>
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Section>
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
    <Folds>
      <Fold bare title="More about the project" hint="Key facts, links, funding, news">
        <div className="grid gap-x-10 gap-y-8 nav:grid-cols-2">
          <div className="space-y-8">
            <KeyFacts card={card} />
            <Timeline projectId={card.id} updates={card.updates} curator={curator} onSaved={onSaved} />
          </div>
          <div className="space-y-8">
            <Details card={card} />
            {card.facts ? <ProjectData facts={card.facts} now={now} /> : null}
            {!card.facts && curator ? <ProjectDataMissing /> : null}
          </div>
        </div>
      </Fold>
    </Folds>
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
      <Button variant="secondary" busy={busy} onClick={toggle}>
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
      className="inline-flex rounded-lg bg-ink px-4 py-2 text-sm font-medium text-page hover:bg-white"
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
  return <p className="text-xs text-mute">{terms.filter((t) => t !== null).join(' · ')}</p>;
}

function Header({
  card,
  curator,
  onSaved,
}: Readonly<{ card: AirdropCardResponse; curator: boolean; onSaved: () => void }>): JSX.Element {
  return (
    <header className="space-y-3">
      <BackLink href={AIRDROPS_HREF} label="Airdrops" />
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4">
        <div className="flex min-w-0 items-start gap-4">
          <ProjectLogo projectId={card.id} name={card.name} version={card.logoVersion} size="large" />
          <div className="min-w-0 space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight break-words">
              {card.name}
              {card.ticker ? <span className="ml-2 text-base font-normal text-mute">${card.ticker}</span> : null}
            </h1>
            {card.tagline ? <p className="text-sm text-sub">{card.tagline}</p> : null}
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
                  className="rounded-lg bg-strong px-4 py-2 text-sm font-medium text-ink hover:bg-edge"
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
  const opened = useApiData(loadCard, cacheKey('airdrop', tenantId, id));
  const { data: card, reload } = opened;
  const loadWallets = useCallback(() => (tenantId ? api.wallets(tenantId) : Promise.resolve(undefined)), [tenantId]);
  const wallets = useApiData(loadWallets, cacheKey('wallets', tenantId));
  const [now] = useState(() => new Date());
  if (!card || !tenant) {
    if (opened.error !== undefined) return <RefreshError requests={[opened]} />;
    return <p className="text-sm text-mute">Loading…</p>;
  }
  const canEdit = tenant.role === 'owner' || tenant.role === 'admin';
  const deadlines = card.deadlines.length > 0;
  return (
    <div className="space-y-8">
      <Header card={card} curator={me.operator} onSaved={() => void reload()} />
      <RefreshError requests={[opened, wallets]} />
      <Columns
        side={
          <>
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
          </>
        }
        last={<MoreAbout card={card} now={now} curator={me.operator} onSaved={reload} />}
      >
        <WorkArea>
          <MyFarming tenantId={tenant.id} card={card} canEdit={canEdit} now={now} onSaved={reload} />
        </WorkArea>
        {/* In one column the deadlines come before the tasks; with a side column, at its top. */}
        {deadlines ? (
          <div className="lg:hidden">
            <Deadlines card={card} now={now} />
          </div>
        ) : null}
        <TaskList tenantId={tenant.id} card={card} canEdit={canEdit} operator={me.operator} onSaved={reload} />
        <OurTake card={card} />
        <FarmLog card={card} />
      </Columns>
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
    <Suspense fallback={<p className="text-sm text-mute">Loading…</p>}>
      <ProjectFromAddress />
    </Suspense>
  );
}
