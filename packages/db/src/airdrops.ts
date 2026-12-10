import { and, asc, desc, eq, isNotNull, isNull, max, ne, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import {
  airdropCandidates,
  airdropPosts,
  airdropProjects,
  airdropProposals,
  airdropUpdates,
  type AirdropHackRecord,
  type AirdropRaiseRecord,
} from './schema/airdrops.ts';

/**
 * The worker's side of the airdrop inbox (Fase 2 A2, ADR 0037): the posts of the curated channel
 * and what the language model read in them. Global tables, written only through the definer
 * functions of migration 0078.
 */
type Executor = Database | Transaction;

export interface AirdropPostRecord {
  readonly id: number;
  readonly postedAt: Date;
  readonly text: string;
  readonly url: string | null;
  readonly replyTo: number | null;
}

/** Stores the posts not stored yet; returns how many. */
export async function recordAirdropPosts(
  db: Executor,
  source: string,
  posts: readonly AirdropPostRecord[],
): Promise<number> {
  if (posts.length === 0) return 0;
  const payload = posts.map((p) => ({
    id: p.id,
    posted_at: p.postedAt.toISOString(),
    text: p.text,
    url: p.url,
    reply_to: p.replyTo,
  }));
  const result = await db.execute<{ written: number }>(
    sql`select app.airdrop_record_posts(${source}, ${JSON.stringify(payload)}::jsonb) as written`,
  );
  return result.rows[0]?.written ?? 0;
}

/** The number of the newest post stored from a source; null when none is. */
export async function newestAirdropPost(db: Executor, source: string): Promise<number | null> {
  const [row] = await db
    .select({ id: max(airdropPosts.postId) })
    .from(airdropPosts)
    .where(eq(airdropPosts.source, source));
  return row?.id ?? null;
}

export interface PendingAirdropPost extends AirdropPostRecord {
  readonly source: string;
}

/** Posts waiting for the model, oldest first: a reply is read after the post it answers. */
export async function pendingAirdropPosts(db: Executor, limit: number): Promise<PendingAirdropPost[]> {
  const p = airdropPosts;
  return db
    .select({ source: p.source, id: p.postId, postedAt: p.postedAt, text: p.text, url: p.url, replyTo: p.replyTo })
    .from(p)
    .where(eq(p.state, 'pending'))
    .orderBy(asc(p.postedAt), asc(p.postId))
    .limit(limit);
}

export interface AirdropCardRef {
  readonly id: string;
  readonly name: string;
  /** Its links' URLs: a project's own site tells it apart (see matchingCard in core). */
  readonly links: string[];
}

/** Every card of the catalog, by name. */
export async function airdropCardRefs(db: Executor): Promise<AirdropCardRef[]> {
  const rows = await db
    .select({ id: airdropProjects.id, name: airdropProjects.name, links: airdropProjects.links })
    .from(airdropProjects)
    .orderBy(asc(airdropProjects.name));
  return rows.map((row) => ({ id: row.id, name: row.name, links: row.links.map((link) => link.url) }));
}

/** The candidates of the radar that are not cards yet, each with the links of its signals (A8c). */
export async function airdropCandidateRefs(db: Executor): Promise<AirdropCardRef[]> {
  const candidates = await db
    .select({ id: airdropCandidates.id, name: airdropCandidates.name })
    .from(airdropCandidates)
    .where(ne(airdropCandidates.state, 'card'))
    .orderBy(desc(airdropCandidates.createdAt));
  const signals = await db
    .select({ id: airdropProposals.candidateId, links: sql<unknown>`${airdropProposals.project} -> 'links'` })
    .from(airdropProposals)
    .where(isNotNull(airdropProposals.candidateId));
  const links = new Map<string, Set<string>>();
  for (const signal of signals) {
    if (signal.id === null || !Array.isArray(signal.links)) continue;
    const own = links.get(signal.id) ?? new Set<string>();
    for (const link of signal.links) if (typeof link === 'string') own.add(link);
    links.set(signal.id, own);
  }
  return candidates.map((c) => ({ id: c.id, name: c.name, links: [...(links.get(c.id) ?? [])] }));
}

/** An open proposal for a new card from before the radar (A8c), to become a candidate's signal. */
export interface AirdropOrphanProposal {
  readonly id: string;
  readonly name: string;
  readonly project: unknown;
  readonly source: string;
  readonly postId: number;
  readonly replyTo: number | null;
}

/** The open proposals for a new card with no candidate, oldest post first. */
export function airdropOrphanProposals(db: Executor): Promise<AirdropOrphanProposal[]> {
  const p = airdropProposals;
  return db
    .select({
      id: p.id,
      name: p.name,
      project: p.project,
      source: p.source,
      postId: p.postId,
      replyTo: airdropPosts.replyTo,
    })
    .from(p)
    .innerJoin(airdropPosts, and(eq(airdropPosts.source, p.source), eq(airdropPosts.postId, p.postId)))
    .where(and(eq(p.state, 'open'), isNull(p.projectId), isNull(p.candidateId)))
    .orderBy(asc(airdropPosts.postedAt), asc(p.createdAt));
}

/** Makes the proposals given the signals of a candidate, or of a new one named so; its id, or null. */
export async function adoptAirdropProposals(
  db: Executor,
  ids: readonly string[],
  candidateId: string | null,
  name: string,
): Promise<string | null> {
  const array = `{${ids.join(',')}}`;
  const result = await db.execute<{ id: string | null }>(
    sql`select app.airdrop_adopt_proposals(${array}::uuid[], ${candidateId}::uuid, ${name}) as id`,
  );
  return result.rows[0]?.id ?? null;
}

/**
 * The cards a post is about: those its proposals point to (unless dismissed), the card made from it
 * and the cards whose timeline cites it. Used for the replies, which update the post they answer.
 */
export async function airdropCardsOfPost(db: Executor, source: string, postId: number): Promise<string[]> {
  const ids = new Set<string>();
  const proposals = await db
    .select({ id: airdropProposals.projectId })
    .from(airdropProposals)
    .where(
      and(
        eq(airdropProposals.source, source),
        eq(airdropProposals.postId, postId),
        isNotNull(airdropProposals.projectId),
        ne(airdropProposals.state, 'dismissed'),
      ),
    );
  for (const row of proposals) if (row.id !== null) ids.add(row.id);
  const [post] = await db
    .select({ url: airdropPosts.url })
    .from(airdropPosts)
    .where(and(eq(airdropPosts.source, source), eq(airdropPosts.postId, postId)));
  const url = post?.url;
  if (url) {
    const cards = await db
      .select({ id: airdropProjects.id })
      .from(airdropProjects)
      .where(eq(airdropProjects.sourceUrl, url));
    const updates = await db
      .select({ id: airdropUpdates.projectId })
      .from(airdropUpdates)
      .where(eq(airdropUpdates.sourceUrl, url));
    for (const row of [...cards, ...updates]) ids.add(row.id);
  }
  return [...ids].sort((a, b) => a.localeCompare(b));
}

export interface AirdropProposalRecord {
  /** The card it updates; null for a signal of the radar. */
  readonly projectId: string | null;
  /** The candidate it is a signal of; null for a new candidate (or news about a card). */
  readonly candidateId: string | null;
  readonly name: string;
  /** The project as the post describes it (`ExtractedProject` of core). */
  readonly project: unknown;
}

export interface AirdropReadingRecord {
  readonly kind: string;
  readonly summary: string;
  readonly proposals: readonly AirdropProposalRecord[];
}

/** Saves what the model read in a pending post; null when the post was no longer pending. */
export async function saveAirdropReading(
  db: Executor,
  source: string,
  postId: number,
  reading: AirdropReadingRecord,
): Promise<number | null> {
  const payload = reading.proposals.map((p) => ({
    project_id: p.projectId,
    candidate_id: p.candidateId,
    name: p.name,
    project: p.project,
  }));
  const result = await db.execute<{ written: number | null }>(
    sql`select app.airdrop_save_reading(${source}, ${postId}, ${reading.kind}, ${reading.summary}, ${JSON.stringify(payload)}::jsonb) as written`,
  );
  return result.rows[0]?.written ?? null;
}

/** A failed reading: after `maxAttempts` the post is left alone. */
export async function recordAirdropReadingFailure(
  db: Executor,
  source: string,
  postId: number,
  error: string,
  maxAttempts: number,
): Promise<void> {
  await db.execute(sql`select app.airdrop_record_reading_failure(${source}, ${postId}, ${error}, ${maxAttempts})`);
}

export interface AirdropFactTarget {
  readonly id: string;
  readonly name: string;
  readonly defillamaSlug: string | null;
  readonly coingeckoId: string | null;
}

/** Every card with the ids its facts are read by (A3). */
export function airdropFactTargets(db: Executor): Promise<AirdropFactTarget[]> {
  const p = airdropProjects;
  return db
    .select({ id: p.id, name: p.name, defillamaSlug: p.defillamaSlug, coingeckoId: p.coingeckoId })
    .from(p)
    .orderBy(asc(p.name));
}

/** The facts of a card as the worker saves them (A3); amounts are exact decimals. */
export interface AirdropFactsRecord {
  readonly defillamaSlug: string | null;
  readonly defillamaName: string | null;
  readonly matchedBy: 'card' | 'name' | null;
  readonly tvlUsd: string | null;
  readonly tvlChange30d: string | null;
  readonly firstTvlAt: Date | null;
  readonly raises: readonly AirdropRaiseRecord[];
  readonly hacks: readonly AirdropHackRecord[];
  readonly coingeckoId: string | null;
  readonly tokenSymbol: string | null;
  readonly tokenPriceUsd: string | null;
  readonly marketCapUsd: string | null;
}

/** Replaces the facts of a card, or forgets them with null; false when the card is gone. */
export async function saveAirdropFacts(
  db: Executor,
  projectId: string,
  facts: AirdropFactsRecord | null,
): Promise<boolean> {
  const payload =
    facts === null
      ? null
      : JSON.stringify({
          defillama_slug: facts.defillamaSlug,
          defillama_name: facts.defillamaName,
          matched_by: facts.matchedBy,
          tvl_usd: facts.tvlUsd,
          tvl_change_30d: facts.tvlChange30d,
          first_tvl_at: facts.firstTvlAt?.toISOString() ?? null,
          raises: facts.raises,
          hacks: facts.hacks,
          coingecko_id: facts.coingeckoId,
          token_symbol: facts.tokenSymbol,
          token_price_usd: facts.tokenPriceUsd,
          market_cap_usd: facts.marketCapUsd,
        });
  const result = await db.execute<{ saved: boolean }>(
    sql`select app.airdrop_save_facts(${projectId}::uuid, ${payload}::jsonb) as saved`,
  );
  return result.rows[0]?.saved ?? false;
}
