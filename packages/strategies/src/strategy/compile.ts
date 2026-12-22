import { z } from 'zod';
import type { Condition, Operand, Series } from '../conditions/condition.ts';
import {
  ConditionCompiler,
  conditionLookback,
  type CompiledCondition,
  type OperandRef,
} from '../conditions/evaluate.ts';
import { sideChoices } from '../definition/params.ts';
import { strategyDefinitionSchema, type Distance, type StrategyDefinition, type Target } from '../definition/schema.ts';
import { timeframeMs } from '../definition/timeframe.ts';
import { InvalidStrategyError } from '../errors.ts';
import type { PriceSource } from '../indicators/bar.ts';
import type { Indicator } from '../indicators/indicator.ts';
import { defaultIndicators, type IndicatorRegistry } from '../indicators/registry.ts';

/** An indicator of the definition, created with its parameters. */
export interface CompiledIndicator {
  readonly name: string;
  readonly series: Series;
  readonly indicator: Indicator;
}

/** A value of the last closed candle that a condition reads. */
export interface BarKey {
  readonly key: string;
  readonly series: Series;
  readonly source: PriceSource;
}

export interface CompiledConditions {
  readonly entryLong: CompiledCondition | null;
  readonly entryShort: CompiledCondition | null;
  readonly exitLong: CompiledCondition | null;
  readonly exitShort: CompiledCondition | null;
}

/**
 * A definition checked against the indicator registry and made ready to run: every reference
 * resolved, the conditions compiled, the warm-up known. Built once per strategy version.
 */
export interface CompiledStrategy {
  readonly definition: StrategyDefinition;
  readonly indicators: readonly CompiledIndicator[];
  readonly conditions: CompiledConditions;
  /** Counters the conditions keep between bars (`for` nodes). */
  readonly counters: number;
  /** Snapshot keys the strategy reads: a bar with any of them unknown is still warming up. */
  readonly keys: readonly string[];
  readonly bars: readonly BarKey[];
  /** Main candles to feed before the first decision can be made. */
  readonly warmupBars: number;
}

/** The snapshot key of an indicator's output. */
export function indicatorKey(name: string, output: string): string {
  return `${name}.${output}`;
}

/** The snapshot key of a value of the last closed candle. */
export function barKey(series: Series, source: PriceSource): string {
  return `bar:${series}.${source}`;
}

class References {
  readonly #definition: StrategyDefinition;
  readonly #registry: IndicatorRegistry;
  readonly bars = new Map<string, BarKey>();
  readonly distanceKeys = new Set<string>();

  constructor(definition: StrategyDefinition, registry: IndicatorRegistry) {
    this.#definition = definition;
    this.#registry = registry;
  }

  /** The key of an indicator's output; the output may be left out when the indicator has one. */
  indicator(name: string, output: string | undefined): string {
    const spec = this.#definition.indicators[name];
    if (spec === undefined) throw new InvalidStrategyError(`No indicator named "${name}"`);
    const outputs = this.#registry.outputs(spec.type);
    const [only, ...others] = outputs;
    const chosen = output ?? (others.length === 0 ? only : undefined);
    if (chosen === undefined || !outputs.includes(chosen)) {
      throw new InvalidStrategyError(`Indicator "${name}" (${spec.type}) has the outputs ${outputs.join(', ')}`);
    }
    return indicatorKey(name, chosen);
  }

  operand(operand: Operand): OperandRef {
    if ('value' in operand) return { constant: operand.value };
    if ('indicator' in operand) return { key: this.indicator(operand.indicator, operand.output) };
    const series = operand.series ?? 'main';
    if (series === 'filter' && this.#definition.filterTimeframe === undefined) {
      throw new InvalidStrategyError('A filter bar needs a filter timeframe');
    }
    const key = barKey(series, operand.bar);
    this.bars.set(key, { key, series, source: operand.bar });
    return { key };
  }

  distance(distance: Distance | Target | undefined): void {
    if (distance === undefined || !('indicator' in distance)) return;
    this.distanceKeys.add(this.indicator(distance.indicator, distance.output));
  }
}

function createIndicators(definition: StrategyDefinition, registry: IndicatorRegistry): CompiledIndicator[] {
  return Object.entries(definition.indicators).map(([name, spec]) => {
    if (spec.series === 'filter' && definition.filterTimeframe === undefined) {
      throw new InvalidStrategyError(`Indicator "${name}" is on the filter series, but there is no filter timeframe`);
    }
    return { name, series: spec.series, indicator: registry.create({ type: spec.type, params: spec.params }) };
  });
}

function checkDistances(definition: StrategyDefinition, refs: References): void {
  const { exits, sizing } = definition;
  refs.distance(exits.stop);
  for (const step of exits.takeProfits ?? []) refs.distance(step.at);
  refs.distance(exits.trailing?.distance);
  refs.distance(exits.trailing?.activateAfter);
  refs.distance(exits.breakeven?.after);
  if (sizing.kind === 'volatility') refs.distance(sizing);
}

/** Main candles until every indicator, of both series, has a value. */
function indicatorWarmup(
  definition: StrategyDefinition,
  indicators: readonly CompiledIndicator[],
  bars: readonly BarKey[],
): number {
  const main = Math.max(0, ...indicators.filter((i) => i.series === 'main').map((i) => i.indicator.warmup));
  const { filterTimeframe } = definition;
  const usesFilter = indicators.some((i) => i.series === 'filter') || bars.some((b) => b.series === 'filter');
  if (filterTimeframe === undefined || !usesFilter) return main;
  const ratio = timeframeMs(filterTimeframe) / timeframeMs(definition.timeframe);
  const filter = Math.max(1, ...indicators.filter((i) => i.series === 'filter').map((i) => i.indicator.warmup));
  // The first filter candle is whole only from the start of its period: up to ratio − 1 bars more.
  return Math.max(main, filter * ratio + ratio - 1);
}

function compileSide(compiler: ConditionCompiler, condition: Condition | undefined): CompiledCondition | null {
  return condition === undefined ? null : compiler.compile(condition);
}

function lookback(definition: StrategyDefinition): number {
  const { entry, exit } = definition;
  const all = [entry.long, entry.short, exit.long, exit.short].filter((c) => c !== undefined);
  return Math.max(0, ...all.map(conditionLookback));
}

function parseDefinition(raw: unknown): StrategyDefinition {
  const parsed = strategyDefinitionSchema.safeParse(raw);
  if (!parsed.success) throw new InvalidStrategyError(z.prettifyError(parsed.error));
  return parsed.data;
}

/**
 * Validates a definition and resolves its references against the registry (indicators, outputs,
 * series). Throws `InvalidStrategyError` (or the registry's errors) with what is wrong.
 */
export function compileStrategy(raw: unknown, registry: IndicatorRegistry = defaultIndicators()): CompiledStrategy {
  const definition = parseDefinition(raw);
  const indicators = createIndicators(definition, registry);
  const refs = new References(definition, registry);
  const compiler = new ConditionCompiler((operand) => refs.operand(operand));
  const conditions: CompiledConditions = {
    entryLong: compileSide(compiler, definition.entry.long),
    entryShort: compileSide(compiler, definition.entry.short),
    exitLong: compileSide(compiler, definition.exit.long),
    exitShort: compileSide(compiler, definition.exit.short),
  };
  checkDistances(definition, refs);
  const sides = definition.params.sides?.default;
  if (sides !== undefined && !sideChoices(definition).includes(sides)) {
    throw new InvalidStrategyError(`The default sides "${sides}" have no entry condition`);
  }
  const bars = [...refs.bars.values()];
  return {
    definition,
    indicators,
    conditions,
    counters: compiler.counters,
    keys: [...new Set([...compiler.keys, ...refs.distanceKeys])],
    bars,
    warmupBars: indicatorWarmup(definition, indicators, bars) + lookback(definition),
  };
}

/** The snapshot key of an indicator's output in a compiled strategy (the output checked by `compileStrategy`). */
export function resolvedKey(compiled: CompiledStrategy, name: string, output: string | undefined): string {
  const found = compiled.indicators.find((i) => i.name === name);
  const chosen = output ?? found?.indicator.outputs[0];
  if (found === undefined || chosen === undefined) throw new InvalidStrategyError(`No indicator named "${name}"`);
  return indicatorKey(name, chosen);
}
