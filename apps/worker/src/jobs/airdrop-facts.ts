import {
  factsForCard,
  guessedSlug,
  type ProjectFacts,
  type ProjectFactsProvider,
  type TokenQuote,
  type TokenQuoteProvider,
} from '@defigents/core';

/** Rounds and hacks kept per card, the latest ones. */
export const LIST_LIMIT = 50;

export interface FactTarget {
  readonly id: string;
  readonly name: string;
  /** The DefiLlama id the card names; null to look it up by name. */
  readonly defillamaSlug: string | null;
  /** Its token's CoinGecko id, when the card names one. */
  readonly coingeckoId: string | null;
}

/** The facts of a card as stored (see `AirdropFactsRecord` of the db package). */
export interface FactsRecord {
  readonly defillamaSlug: string | null;
  readonly defillamaName: string | null;
  readonly matchedBy: 'card' | 'name' | null;
  readonly tvlUsd: string | null;
  readonly tvlChange30d: string | null;
  readonly firstTvlAt: Date | null;
  readonly raises: readonly {
    at: string;
    round: string | null;
    amountUsd: string | null;
    valuationUsd: string | null;
    leadInvestors: string[];
    otherInvestors: string[];
  }[];
  readonly hacks: readonly {
    at: string;
    lostUsd: string | null;
    returnedUsd: string | null;
    classification: string | null;
  }[];
  readonly coingeckoId: string | null;
  readonly tokenSymbol: string | null;
  readonly tokenPriceUsd: string | null;
  readonly marketCapUsd: string | null;
}

export interface FactsStore {
  targets(): Promise<FactTarget[]>;
  /** Replaces the facts of a card; null forgets them. */
  save(projectId: string, facts: FactsRecord | null): Promise<void>;
}

export interface FactsDependencies {
  readonly facts: ProjectFactsProvider;
  readonly quotes: TokenQuoteProvider;
  readonly store: FactsStore;
}

interface Reading {
  readonly target: FactTarget;
  readonly facts: ProjectFacts | null;
  readonly coingeckoId: string | null;
}

const matchedBy = (target: FactTarget): 'card' | 'name' => (target.defillamaSlug === null ? 'name' : 'card');
const latest = <T>(list: readonly T[]): T[] => list.slice(-LIST_LIMIT);

/** What is stored for a card: its DefiLlama facts and its token's price, or null when nothing is known. */
export function factsRecord(reading: Reading, quote: TokenQuote | undefined): FactsRecord | null {
  const { facts, target } = reading;
  if (facts === null && quote === undefined) return null;
  const token = facts?.token ?? null;
  // DefiLlama's market cap is that of the project's own token, not of another one the card names.
  const marketCapUsd = token !== null && token.coingeckoId === reading.coingeckoId ? token.marketCapUsd : null;
  return {
    defillamaSlug: facts?.slug ?? null,
    defillamaName: facts?.name ?? null,
    matchedBy: facts === null ? null : matchedBy(target),
    tvlUsd: facts?.tvlUsd ?? null,
    tvlChange30d: facts?.tvlChange30d ?? null,
    firstTvlAt: facts?.firstTvlAt ?? null,
    raises: latest(facts?.raises ?? []).map((r) => ({
      at: r.at.toISOString(),
      round: r.round,
      amountUsd: r.amountUsd,
      valuationUsd: r.valuationUsd,
      leadInvestors: [...r.leadInvestors],
      otherInvestors: [...r.otherInvestors],
    })),
    hacks: latest(facts?.hacks ?? []).map((h) => ({
      at: h.at.toISOString(),
      lostUsd: h.lostUsd,
      returnedUsd: h.returnedUsd,
      classification: h.classification,
    })),
    coingeckoId: reading.coingeckoId,
    tokenSymbol: quote?.symbol ?? null,
    tokenPriceUsd: quote?.priceUsd ?? null,
    marketCapUsd,
  };
}

/** The DefiLlama facts of a card: by the id it names, or by its name when the provider names it the same. */
async function readCard(provider: ProjectFactsProvider, target: FactTarget): Promise<Reading> {
  const slug = target.defillamaSlug ?? guessedSlug(target.name);
  const found = slug === null ? null : await provider.getFacts(slug);
  const facts = factsForCard({ name: target.name, slug: target.defillamaSlug }, found);
  return { target, facts, coingeckoId: target.coingeckoId ?? facts?.token?.coingeckoId ?? null };
}

const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

/**
 * Reads the facts of every card (Fase 2 A3): DefiLlama's facts one card at a time, then the prices
 * of their tokens in one go, and saves them. A card that could not be read keeps what it had; so do
 * the cards with a token when the prices could not be read. The first failure then fails the job.
 * Returns the cards with facts.
 */
export async function refreshFacts(deps: FactsDependencies): Promise<number> {
  const readings: Reading[] = [];
  let failure: Error | undefined;
  for (const target of await deps.store.targets()) {
    try {
      readings.push(await readCard(deps.facts, target));
    } catch (error) {
      failure ??= asError(error);
    }
  }
  const ids = readings.flatMap((r) => (r.coingeckoId === null ? [] : [r.coingeckoId]));
  let quotes: Map<string, TokenQuote> | undefined = new Map();
  try {
    if (ids.length > 0) quotes = new Map((await deps.quotes.getQuotes(ids)).map((q) => [q.coingeckoId, q]));
  } catch (error) {
    failure ??= asError(error);
    quotes = undefined;
  }
  let known = 0;
  for (const reading of readings) {
    if (quotes === undefined && reading.coingeckoId !== null) continue;
    const record = factsRecord(reading, reading.coingeckoId === null ? undefined : quotes?.get(reading.coingeckoId));
    await deps.store.save(reading.target.id, record);
    if (record !== null) known += 1;
  }
  if (failure !== undefined) throw failure;
  return known;
}
