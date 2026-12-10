import { decimal, type ProjectFacts, type ProjectFactsProvider, type TokenQuoteProvider } from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { LIST_LIMIT, refreshFacts, type FactsRecord, type FactsStore, type FactTarget } from './airdrop-facts.ts';

function projectFacts(slug: string, name: string, coingeckoId: string | null = null): ProjectFacts {
  return {
    slug,
    name,
    page: `https://defillama.com/protocol/${slug}`,
    tvlUsd: decimal('20000000'),
    tvlChange30d: decimal('5.5'),
    firstTvlAt: new Date('2026-09-01T00:00:00Z'),
    raises: [
      {
        at: new Date('2026-05-01T00:00:00Z'),
        round: 'Seed',
        amountUsd: decimal('1500000'),
        valuationUsd: null,
        leadInvestors: ['Fund Alpha'],
        otherInvestors: [],
      },
    ],
    hacks: [],
    token: coingeckoId === null ? null : { coingeckoId, marketCapUsd: decimal('900000000') },
  };
}

const KNOWN: Record<string, ProjectFacts> = {
  pacifica: projectFacts('pacifica', 'Pacifica'),
  imperial: projectFacts('imperial', 'Imperial Finance'),
  'hyper-perp': projectFacts('hyper-perp', 'Hyper Perp', 'hyper'),
};

function provider(fail: ReadonlySet<string> = new Set()): ProjectFactsProvider & { asked: string[] } {
  const asked: string[] = [];
  return {
    id: 'facts',
    asked,
    getFacts: (slug) => {
      asked.push(slug);
      if (fail.has(slug)) return Promise.reject(new ProviderError('facts', 'transient', 'HTTP 503'));
      return Promise.resolve(KNOWN[slug] ?? null);
    },
  };
}

function quotes(fail = false): TokenQuoteProvider & { asked: string[][] } {
  const asked: string[][] = [];
  return {
    id: 'quotes',
    asked,
    getQuotes: (ids) => {
      asked.push([...ids]);
      if (fail) return Promise.reject(new ProviderError('quotes', 'transient', 'HTTP 503'));
      const priced = ids.filter((id) => id !== 'unpriced');
      return Promise.resolve(
        priced.map((id) => ({ coingeckoId: id, symbol: id.toUpperCase(), priceUsd: decimal('2') })),
      );
    },
  };
}

class MemoryStore implements FactsStore {
  readonly saved = new Map<string, FactsRecord | null>();
  readonly cards: FactTarget[];
  constructor(cards: FactTarget[]) {
    this.cards = cards;
  }
  targets(): Promise<FactTarget[]> {
    return Promise.resolve(this.cards);
  }
  save(projectId: string, facts: FactsRecord | null): Promise<void> {
    this.saved.set(projectId, facts);
    return Promise.resolve();
  }
}

const card = (id: string, name: string, defillamaSlug: string | null = null, coingeckoId: string | null = null) => ({
  id,
  name,
  defillamaSlug,
  coingeckoId,
});

describe('refreshFacts', () => {
  it('finds a card by its name only when DefiLlama names it the same way', async () => {
    const store = new MemoryStore([card('a', 'Pacifica'), card('b', 'Imperial'), card('c', 'Unknown One')]);
    const facts = provider();
    expect(await refreshFacts({ facts, quotes: quotes(), store })).toBe(1);
    expect(facts.asked).toEqual(['pacifica', 'imperial', 'unknown-one']);
    expect(store.saved.get('a')).toMatchObject({
      defillamaSlug: 'pacifica',
      matchedBy: 'name',
      tvlUsd: '20000000',
      raises: [{ at: '2026-05-01T00:00:00.000Z', amountUsd: '1500000', leadInvestors: ['Fund Alpha'] }],
      coingeckoId: null,
    });
    expect(store.saved.get('b')).toBeNull();
    expect(store.saved.get('c')).toBeNull();
  });

  it('trusts the id the card names, and prices its token with the market cap', async () => {
    const store = new MemoryStore([card('a', 'Imperial', 'imperial'), card('b', 'Hyper', 'hyper-perp')]);
    const prices = quotes();
    expect(await refreshFacts({ facts: provider(), quotes: prices, store })).toBe(2);
    expect(store.saved.get('a')).toMatchObject({ defillamaName: 'Imperial Finance', matchedBy: 'card' });
    expect(store.saved.get('b')).toMatchObject({
      coingeckoId: 'hyper',
      tokenSymbol: 'HYPER',
      tokenPriceUsd: '2',
      marketCapUsd: '900000000',
    });
    expect(prices.asked).toEqual([['hyper']]);
  });

  it('prices the token a card names even without DefiLlama, without a market cap it does not know', async () => {
    const store = new MemoryStore([card('a', 'Nowhere', null, 'nowhere'), card('b', 'Hyper', 'hyper-perp', 'other')]);
    await refreshFacts({ facts: provider(), quotes: quotes(), store });
    expect(store.saved.get('a')).toMatchObject({ defillamaSlug: null, matchedBy: null, tokenPriceUsd: '2' });
    expect(store.saved.get('b')).toMatchObject({ coingeckoId: 'other', marketCapUsd: null });
  });

  it('keeps the token of a card even when it has no price', async () => {
    const store = new MemoryStore([card('a', 'Hyper', 'hyper-perp', 'unpriced')]);
    await refreshFacts({ facts: provider(), quotes: quotes(), store });
    expect(store.saved.get('a')).toMatchObject({ coingeckoId: 'unpriced', tokenPriceUsd: null });
  });

  it('keeps what a card had when it could not be read, saves the others, then fails', async () => {
    const store = new MemoryStore([card('a', 'Pacifica'), card('b', 'Imperial', 'imperial')]);
    await expect(refreshFacts({ facts: provider(new Set(['pacifica'])), quotes: quotes(), store })).rejects.toThrow(
      ProviderError,
    );
    expect(store.saved.has('a')).toBe(false);
    expect(store.saved.get('b')).toMatchObject({ defillamaSlug: 'imperial' });
  });

  it('keeps what the cards with a token had when the prices could not be read', async () => {
    const store = new MemoryStore([card('a', 'Pacifica'), card('b', 'Hyper', 'hyper-perp')]);
    await expect(refreshFacts({ facts: provider(), quotes: quotes(true), store })).rejects.toThrow(ProviderError);
    expect(store.saved.get('a')).toMatchObject({ defillamaSlug: 'pacifica' });
    expect(store.saved.has('b')).toBe(false);
  });

  it('keeps only the latest rounds', async () => {
    const many = projectFacts('many', 'Many');
    const raise = many.raises[0];
    if (raise === undefined) throw new Error('fixture');
    KNOWN.many = {
      ...many,
      raises: Array.from({ length: LIST_LIMIT + 5 }, (_, i) => ({ ...raise, at: new Date(Date.UTC(2020, 0, i + 1)) })),
    };
    const store = new MemoryStore([card('a', 'Many', 'many')]);
    await refreshFacts({ facts: provider(), quotes: quotes(), store });
    const raises = store.saved.get('a')?.raises ?? [];
    expect(raises).toHaveLength(LIST_LIMIT);
    expect(raises[0]?.at).toBe('2020-01-06T00:00:00.000Z');
  });
});
