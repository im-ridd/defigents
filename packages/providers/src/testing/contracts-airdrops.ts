import {
  AIRDROP_CATEGORIES,
  AIRDROP_COSTS,
  AIRDROP_STATUSES,
  POST_KINDS,
  type AirdropExtractor,
  type CuratedFeedProvider,
  type ExtractionRequest,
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
