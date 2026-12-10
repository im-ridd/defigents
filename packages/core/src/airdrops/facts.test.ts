import { describe, expect, it } from 'vitest';
import { decimal } from '../decimal.ts';
import { factsForCard, guessedSlug, knownSince, type ProjectFacts } from './facts.ts';

const facts = (name: string): ProjectFacts => ({
  slug: 'x',
  name,
  page: 'https://defillama.com/protocol/x',
  tvlUsd: decimal('1'),
  tvlChange30d: null,
  firstTvlAt: null,
  raises: [],
  hacks: [],
  token: null,
});

describe('guessedSlug', () => {
  it('lowercases and joins words with hyphens, keeping dots', () => {
    expect(guessedSlug('Hyper Lend')).toBe('hyper-lend');
    expect(guessedSlug('  stake.link ')).toBe('stake.link');
    expect(guessedSlug('Pacífica!')).toBe('pacifica');
  });

  it('gives nothing for a name with no letters or digits', () => {
    expect(guessedSlug('🚀')).toBeNull();
    expect(guessedSlug('-x')).toBeNull();
  });
});

describe('factsForCard', () => {
  it('keeps the facts of the id the card names, whatever their name', () => {
    expect(factsForCard({ name: 'Imperial', slug: 'imperial-perps' }, facts('Imperial Perps'))).not.toBeNull();
  });

  it('keeps facts found by name only when the provider names the project the same way', () => {
    expect(factsForCard({ name: 'Hyper Lend', slug: null }, facts('HyperLend'))).not.toBeNull();
    expect(factsForCard({ name: 'Imperial', slug: null }, facts('Imperial Finance'))).toBeNull();
    expect(factsForCard({ name: 'Imperial', slug: null }, null)).toBeNull();
  });
});

describe('knownSince', () => {
  it('takes the earliest of the first deposits and the raises', () => {
    const raise = (at: string) => ({
      at: new Date(at),
      round: null,
      amountUsd: null,
      valuationUsd: null,
      leadInvestors: [],
      otherInvestors: [],
    });
    expect(
      knownSince({ firstTvlAt: new Date('2025-03-01'), raises: [raise('2025-06-01'), raise('2024-11-01')] }),
    ).toEqual(new Date('2024-11-01'));
    expect(knownSince({ firstTvlAt: new Date('2025-03-01'), raises: [] })).toEqual(new Date('2025-03-01'));
    expect(knownSince({ firstTvlAt: null, raises: [] })).toBeNull();
  });
});
