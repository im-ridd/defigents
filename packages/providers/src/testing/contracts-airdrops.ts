import {
  AIRDROP_CATEGORIES,
  PROJECT_ROLES,
  AIRDROP_COSTS,
  AIRDROP_STATUSES,
  POST_KINDS,
  NEWS_IMPORTANCES,
  NEWS_REACHES,
  NEWS_TOPICS,
  NEWS_VERDICTS,
  imageMimeOf,
  type AirdropExtractor,
  type ChannelPreviewProvider,
  type CuratedFeedProvider,
  type ExtractionRequest,
  type NewsImageProvider,
  type NewsReader,
  type NewsRequest,
  type ProjectFactsProvider,
  type TokenQuoteProvider,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { FetchFn } from '../http.ts';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock } from './fixtures.ts';

export interface CuratedFeedContract {
  readonly create: AdapterFactory<CuratedFeedProvider>;
  /** Answers the recorded pages. */
  readonly fetch: FetchFn;
  /** A post number an older page was recorded for. */
  readonly before: number;
}

/** A curated channel (ADR 0037): pages newest first, older pages strictly before the post asked. */
export function describeCuratedFeedContract(name: string, contract: CuratedFeedContract): void {
  describe(`CuratedFeedProvider contract: ${name}`, () => {
    it('reads the newest page, newest first, with public links and real dates', async () => {
      const posts = await contract.create(contract.fetch, new ManualClock()).page();
      expect(posts.length).toBeGreaterThan(0);
      expect(posts.map((p) => p.id)).toEqual(posts.map((p) => p.id).toSorted((a, b) => b - a));
      for (const post of posts) {
        expect(new URL(post.url).protocol).toBe('https:');
        expect(Number.isNaN(post.postedAt.getTime())).toBe(false);
      }
    });

    it('reads an older page, only posts before the one asked', async () => {
      const posts = await contract.create(contract.fetch, new ManualClock()).page(contract.before);
      expect(posts.length).toBeGreaterThan(0);
      expect(posts.every((p) => p.id < contract.before)).toBe(true);
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const feed = contract.create(scenario.fetch, new ManualClock());
        // A failure must throw: an empty page would read as "no new posts".
        await expectCleanFailure(async () => {
          await feed.page();
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface ChannelPreviewContract {
  readonly create: AdapterFactory<ChannelPreviewProvider>;
  /** Answers the recorded page of the channel. */
  readonly fetch: FetchFn;
  readonly channel: string;
}

/** A look at a public channel (ADR 0066): its name and its latest posts, newest first. */
export function describeChannelPreviewContract(name: string, contract: ChannelPreviewContract): void {
  describe(`ChannelPreviewProvider contract: ${name}`, () => {
    it('names the channel and shows its latest posts, newest first', async () => {
      const seen = await contract.create(contract.fetch, new ManualClock()).preview(contract.channel);
      expect(seen.channel.toLowerCase()).toBe(contract.channel.toLowerCase());
      expect(seen.title).not.toBe('');
      expect(seen.posts.length).toBeGreaterThan(0);
      expect(seen.posts.map((p) => p.id)).toEqual(seen.posts.map((p) => p.id).toSorted((a, b) => b - a));
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const previews = contract.create(scenario.fetch, new ManualClock());
        // A failure must throw: an empty channel would look like one that never posts.
        await expectCleanFailure(async () => {
          await previews.preview(contract.channel);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface AirdropExtractorContract {
  readonly create: AdapterFactory<AirdropExtractor>;
  /** Answers the recorded request. */
  readonly fetch: FetchFn;
  readonly request: ExtractionRequest;
}

/** A language model reading a post (ADR 0037): answers within the schema, https links only. */
export function describeAirdropExtractorContract(name: string, contract: AirdropExtractorContract): void {
  describe(`AirdropExtractor contract: ${name}`, () => {
    it('answers within the schema', async () => {
      const extraction = await contract.create(contract.fetch, new ManualClock()).extract(contract.request);
      expect(POST_KINDS).toContain(extraction.kind);
      for (const project of extraction.projects) {
        expect(project.name).not.toBe('');
        expect(AIRDROP_CATEGORIES).toContain(project.category);
        expect(PROJECT_ROLES).toContain(project.role);
        if (project.status !== null) expect(AIRDROP_STATUSES).toContain(project.status);
        if (project.cost !== null) expect(AIRDROP_COSTS).toContain(project.cost);
        if (project.raisedUsd !== null) expect(project.raisedUsd).toMatch(/^\d+(?:\.\d+)?$/);
        for (const link of project.links) expect(new URL(link).protocol).toBe('https:');
        for (const deadline of project.deadlines) expect(deadline.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const extractor = contract.create(scenario.fetch, new ManualClock());
        // A failure must throw: the post stays queued and is read again later.
        await expectCleanFailure(async () => {
          await extractor.extract(contract.request);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface NewsReaderContract {
  readonly create: AdapterFactory<NewsReader>;
  /** Answers the recorded request. */
  readonly fetch: FetchFn;
  readonly request: NewsRequest;
}

/** A language model sorting the posts of the news channels (ADR 0066): answers within the schema. */
export function describeNewsReaderContract(name: string, contract: NewsReaderContract): void {
  describe(`NewsReader contract: ${name}`, () => {
    it('answers within the schema, and names only a story it was told of', async () => {
      const reading = await contract.create(contract.fetch, new ManualClock()).read(contract.request);
      expect(NEWS_VERDICTS).toContain(reading.verdict);
      expect(NEWS_REACHES).toContain(reading.reach);
      expect(NEWS_TOPICS).toContain(reading.topic);
      expect(NEWS_IMPORTANCES).toContain(reading.importance);
      if (reading.sameAs !== null) expect(contract.request.recent.map((s) => s.id)).toContain(reading.sameAs);
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const reader = contract.create(scenario.fetch, new ManualClock());
        // A failure must throw: the post keeps waiting and is read again later.
        await expectCleanFailure(async () => {
          await reader.read(contract.request);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface NewsImageContract {
  readonly create: AdapterFactory<NewsImageProvider>;
  /** Answers with a picture. */
  readonly fetch: FetchFn;
  readonly url: string;
}

/** The pictures of the news (ADR 0066): a real image or a failure, never something else. */
export function describeNewsImageContract(name: string, contract: NewsImageContract): void {
  describe(`NewsImageProvider contract: ${name}`, () => {
    it('gives an image whose bytes are what its type says', async () => {
      const { mime, bytes } = await contract.create(contract.fetch, new ManualClock()).image(contract.url);
      expect(bytes.byteLength).toBeGreaterThan(0);
      expect(imageMimeOf(bytes)).toBe(mime);
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const images = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          await images.image(contract.url);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface ProjectFactsContract {
  readonly create: AdapterFactory<ProjectFactsProvider>;
  /** Answers the recorded requests. */
  readonly fetch: FetchFn;
  /** Ids recorded for projects the provider knows. */
  readonly known: readonly string[];
  /** An id recorded for a project it does not know. */
  readonly unknown: string;
}

const DECIMAL = /^\d+(?:\.\d+)?$/;

/** Facts about a project (Fase 2 A3): real dates, exact amounts, oldest first; an unknown id is null. */
export function describeProjectFactsContract(name: string, contract: ProjectFactsContract): void {
  describe(`ProjectFactsProvider contract: ${name}`, () => {
    it.each(contract.known.map((slug) => [slug] as const))('reads the facts of %s', async (slug) => {
      const facts = await contract.create(contract.fetch, new ManualClock()).getFacts(slug);
      expect(facts?.slug).toBe(slug);
      expect(facts?.name).not.toBe('');
      expect(new URL(facts?.page ?? '').protocol).toBe('https:');
      expect(facts).not.toBeNull();
      if (facts?.tvlUsd) expect(facts.tvlUsd).toMatch(DECIMAL);
      if (facts?.firstTvlAt) expect(facts.firstTvlAt.getTime()).not.toBeNaN();
      const dates = [...(facts?.raises ?? []), ...(facts?.hacks ?? [])].map((x) => x.at.getTime());
      for (const at of dates) expect(at).not.toBeNaN();
      for (const list of [facts?.raises ?? [], facts?.hacks ?? []]) {
        const times = list.map((x) => x.at.getTime());
        expect(times).toEqual(times.toSorted((a, b) => a - b));
      }
      for (const raise of facts?.raises ?? []) {
        if (raise.amountUsd !== null) expect(raise.amountUsd).toMatch(DECIMAL);
      }
    });

    it('answers null for an id it does not know', async () => {
      expect(await contract.create(contract.fetch, new ManualClock()).getFacts(contract.unknown)).toBeNull();
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        // A failure must throw: null would read as "not a project it knows" and drop the facts.
        await expectCleanFailure(async () => {
          await provider.getFacts(contract.known[0] ?? '');
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface TokenQuoteContract {
  readonly create: AdapterFactory<TokenQuoteProvider>;
  readonly fetch: FetchFn;
  /** The ids recorded: some known, at least one not. */
  readonly ids: readonly string[];
}

/** Token prices by CoinGecko id (Fase 2 A3): only ids asked, positive exact prices. */
export function describeTokenQuoteContract(name: string, contract: TokenQuoteContract): void {
  describe(`TokenQuoteProvider contract: ${name}`, () => {
    it('prices some of the ids asked and nothing else', async () => {
      const quotes = await contract.create(contract.fetch, new ManualClock()).getQuotes(contract.ids);
      expect(quotes.length).toBeGreaterThan(0);
      expect(quotes.length).toBeLessThan(contract.ids.length);
      for (const quote of quotes) {
        expect(contract.ids).toContain(quote.coingeckoId);
        expect(quote.priceUsd).toMatch(DECIMAL);
      }
    });

    it('asks nothing for no ids', async () => {
      expect(await contract.create(contract.fetch, new ManualClock()).getQuotes([])).toEqual([]);
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          const quotes = await provider.getQuotes(contract.ids);
          return { failedCount: quotes.length === 0 ? contract.ids.length : 0, requested: contract.ids.length };
        }, scenario.kinds);
      },
    );
  });
}
