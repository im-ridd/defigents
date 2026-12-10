import type { DecimalString } from '../decimal.ts';
import type { Provider } from '../portfolio/ports.ts';
import { nameKey } from './proposals.ts';

/**
 * Public facts about an airdrop project (Fase 2 A3, ADR 0037): its size, money raised, hacks, age
 * and token, read from a data provider instead of taken from the channel's word.
 */

/** A funding round. */
export interface ProjectRaise {
  readonly at: Date;
  /** `Seed`, `Series A`… */
  readonly round: string | null;
  readonly amountUsd: DecimalString | null;
  readonly valuationUsd: DecimalString | null;
  readonly leadInvestors: readonly string[];
  readonly otherInvestors: readonly string[];
}

export interface ProjectHack {
  readonly at: Date;
  readonly lostUsd: DecimalString | null;
  readonly returnedUsd: DecimalString | null;
  /** `Oracle Manipulation`, `Private Key Compromised`… */
  readonly classification: string | null;
}

export interface ProjectFacts {
  /** The provider's id of the project. */
  readonly slug: string;
  /** The provider's name of it: shows which project was matched. */
  readonly name: string;
  /** The provider's public page about it. */
  readonly page: string;
  readonly tvlUsd: DecimalString | null;
  /** TVL change over 30 days, in percent; null with less than 30 days of data. */
  readonly tvlChange30d: DecimalString | null;
  /** The first day with deposits. */
  readonly firstTvlAt: Date | null;
  /** Oldest first. */
  readonly raises: readonly ProjectRaise[];
  /** Oldest first. */
  readonly hacks: readonly ProjectHack[];
  /** Its token, when it has one listed on CoinGecko. */
  readonly token: { readonly coingeckoId: string; readonly marketCapUsd: DecimalString | null } | null;
}

/** Facts about projects by the provider's id. Null when it does not know the id; failures throw. */
export interface ProjectFactsProvider extends Provider {
  getFacts(slug: string): Promise<ProjectFacts | null>;
}

export interface TokenQuote {
  readonly coingeckoId: string;
  readonly symbol: string | null;
  readonly priceUsd: DecimalString;
}

/** Prices of tokens by CoinGecko id. Ids it does not know are left out; failures throw. */
export interface TokenQuoteProvider extends Provider {
  getQuotes(coingeckoIds: readonly string[]): Promise<readonly TokenQuote[]>;
}

/** What the provider's ids look like: lowercase words joined by hyphens or dots (`stake.link`). */
export const PROVIDER_ID = /^[a-z0-9][a-z0-9.-]{0,99}$/;

/**
 * The provider's id a project name most likely has (`Hyper Lend` → `hyper-lend`); null when the
 * name has nothing to build one from.
 */
export function guessedSlug(name: string): string | null {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replaceAll(/[̀-ͯ]/g, '')
    .trim()
    .replaceAll(/\s+/g, '-')
    .replaceAll(/[^a-z0-9.-]/g, '');
  return PROVIDER_ID.test(slug) ? slug : null;
}

/**
 * The facts kept for a card: those of the id the card names, or, when it names none, those found by
 * its name only if the provider calls the project the same way (a guessed id may hit another one).
 */
export function factsForCard(
  card: { readonly name: string; readonly slug: string | null },
  facts: ProjectFacts | null,
): ProjectFacts | null {
  if (facts === null) return null;
  if (card.slug !== null) return facts;
  return nameKey(facts.name) === nameKey(card.name) ? facts : null;
}

/** Since when the project is around, as far as the facts tell: its first deposits or first raise. */
export function knownSince(facts: {
  readonly firstTvlAt: Date | null;
  readonly raises: readonly { readonly at: Date }[];
}): Date | null {
  const dates = [facts.firstTvlAt, ...facts.raises.map((r) => r.at)].filter((d): d is Date => d !== null);
  if (dates.length === 0) return null;
  return new Date(Math.min(...dates.map((d) => d.getTime())));
}
