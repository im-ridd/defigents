import { MARKET_METRICS, type MarketMetricKind, type MarketMetricsProvider } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock, replayFetch, type RecordedExchange } from './fixtures.ts';

/** Capability contract suite of the market context (ADR 0034). */

const DECIMAL = /^-?\d+(?:\.\d+)?$/;
const DAY_MS = 86_400_000;

export interface MarketMetricsContract {
  readonly create: AdapterFactory<MarketMetricsProvider>;
  readonly fixtures: readonly RecordedExchange[];
  /** When the fixtures were recorded: the latest figure of each metric is a few days old at most. */
  readonly recordedAt: Date;
  /** What the source gives: each must be in the answer. */
  readonly metrics: readonly MarketMetricKind[];
  /** The provider's "rate limited" answer delivered with HTTP 200, when it has one. */
  readonly rateLimitBody?: unknown;
}

/**
 * Figures with a known metric, a venue and a subject, an exact decimal value, never in the future,
 * and for each metric at least one recent.
 */
export function describeMarketMetricsContract(name: string, contract: MarketMetricsContract): void {
  describe(`MarketMetricsProvider contract: ${name}`, () => {
    it('reads recent figures of the metrics it gives, as exact decimals', async () => {
      const clock = new ManualClock(contract.recordedAt.getTime());
      const figures = await contract.create(replayFetch(contract.fixtures), clock).metrics();
      expect(new Set(figures.map((f) => f.metric))).toEqual(new Set(contract.metrics));
      const newest = new Map<string, number>();
      for (const figure of figures) {
        expect(MARKET_METRICS).toContain(figure.metric);
        expect(figure.venue.length).toBeGreaterThan(0);
        expect(figure.subject.length).toBeGreaterThan(0);
        expect(figure.value).toMatch(DECIMAL);
        const age = contract.recordedAt.getTime() - figure.at.getTime();
        expect(age, `${figure.metric} ${figure.subject} measured in the future`).toBeGreaterThan(-DAY_MS);
        newest.set(figure.metric, Math.min(newest.get(figure.metric) ?? Infinity, age));
      }
      // A source may give some history too, but its latest figures are recent.
      for (const [metric, age] of newest) expect(age, `${metric} has no recent figure`).toBeLessThan(3 * DAY_MS);
    });

    it.each(failureScenarios(contract.rateLimitBody).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock(contract.recordedAt.getTime()));
        await expectCleanFailure(async () => {
          const figures = await provider.metrics();
          return { failedCount: figures.length === 0 ? 1 : 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}
