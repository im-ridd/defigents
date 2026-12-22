import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { barSchema, type Bar } from './bar.ts';
import { indicatorSeries, type Indicator, type IndicatorValue } from './indicator.ts';
import { defaultIndicators } from './registry.ts';

/**
 * Every indicator against values computed once with TA-Lib (tools/talib-reference) on real candles of
 * Hyperliquid: BTC in 4 hours and ETH in 1 hour, 1000 bars each. Supertrend and VWAP, which TA-Lib
 * lacks, against a second implementation written in Python from their public definitions.
 *
 * Declared tolerance: |ours − reference| ≤ 1e-9 × max(1, |reference|). Warm-up bars must match exactly.
 */
const TOLERANCE = 1e-9;
const SERIES = ['btc-4h', 'eth-1h'] as const;

const candlesFile = z.object({
  bars: z.array(z.object({ t: z.number(), o: z.number(), h: z.number(), l: z.number(), c: z.number(), v: z.number() })),
});

const referenceFile = z.object({
  generatedWith: z.string(),
  cases: z.array(
    z.object({
      type: z.string(),
      params: z.record(z.string(), z.unknown()),
      outputs: z.record(z.string(), z.array(z.number().nullable())),
    }),
  ),
});

type ReferenceCase = z.infer<typeof referenceFile>['cases'][number];

function readFixture(file: string): unknown {
  return JSON.parse(readFileSync(resolve(import.meta.dirname, '../../fixtures', file), 'utf8'));
}

function loadBars(series: string): Bar[] {
  return candlesFile
    .parse(readFixture(`candles-${series}.json`))
    .bars.map((b) => barSchema.parse({ time: b.t, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }));
}

function withinTolerance(actual: number, expected: number): boolean {
  return Math.abs(actual - expected) <= TOLERANCE * Math.max(1, Math.abs(expected));
}

/** The first bar where an output differs from the reference, described; `undefined` when all match. */
function firstMismatch(
  values: readonly (IndicatorValue | null)[],
  output: string,
  expected: readonly (number | null)[],
): string | undefined {
  for (const [i, want] of expected.entries()) {
    const got = values[i]?.[output] ?? null;
    const same = want === null ? got === null : got !== null && withinTolerance(got, want);
    if (!same) return `bar ${i}: ${output} = ${String(got)}, reference ${String(want)}`;
  }
  return undefined;
}

function label(c: ReferenceCase): string {
  return `${c.type} ${JSON.stringify(c.params)}`;
}

const registry = defaultIndicators();
/** Ours, with no counterpart in TA-Lib: checked by hand in their own tests. */
const OWN = new Set(['swing-levels']);

for (const series of SERIES) {
  const bars = loadBars(series);
  const reference = referenceFile.parse(readFixture(`reference-${series}.json`));

  describe(`indicators against TA-Lib on ${series} (${reference.generatedWith})`, () => {
    it('has the whole series and a case for every registered indicator', () => {
      expect(bars).toHaveLength(1000);
      const covered = new Set(reference.cases.map((c) => c.type));
      expect(registry.types().filter((t) => !covered.has(t) && !OWN.has(t))).toEqual([]);
    });

    it.each(reference.cases.map((c) => [label(c), c] as const))('%s', (_, c) => {
      const indicator = registry.create(c);
      expect([...indicator.outputs].sort((a, b) => a.localeCompare(b))).toEqual(
        Object.keys(c.outputs).sort((a, b) => a.localeCompare(b)),
      );
      const values = indicatorSeries(indicator, bars);
      for (const [output, expected] of Object.entries(c.outputs)) {
        expect(firstMismatch(values, output, expected)).toBeUndefined();
        expect(expected.findIndex((v) => v !== null) + 1).toBe(indicator.warmup);
      }
    });

    it.each(reference.cases.map((c) => [label(c), c] as const))(
      '%s resumes from its state saved as JSON, and never mutates it',
      (_, c) => {
        const indicator = registry.create(c);
        const whole = indicatorSeries(indicator, bars);
        const half = bars.length / 2;
        let state = indicator.init();
        for (const bar of bars.slice(0, half)) state = indicator.update(state, bar).state;

        const saved = JSON.stringify(state);
        state = JSON.parse(saved) as unknown;
        const resumed = bars.slice(half).map((bar) => {
          const before = JSON.stringify(state);
          const step = indicator.update(state, bar);
          expect(JSON.stringify(state)).toBe(before);
          state = step.state;
          return step.value;
        });
        expect(resumed).toEqual(whole.slice(half));
      },
    );
  });
}

describe('the reference set', () => {
  it('exercises the Supertrend in both directions', () => {
    const bars = loadBars('btc-4h');
    const indicator: Indicator = registry.create({ type: 'supertrend' });
    const directions = new Set(indicatorSeries(indicator, bars).map((v) => v?.direction));
    expect(directions).toEqual(new Set([undefined, 1, -1]));
  });
});
