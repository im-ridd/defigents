import { InvalidStrategyError } from '../errors.ts';
import { compileStrategy, type CompiledStrategy } from '../strategy/compile.ts';
import type { StrategyDefinitionInput } from '../definition/schema.ts';
import { TREND_FOLLOWING_V1 } from './trend-following.ts';

/**
 * The strategies written in the repository (ADR 0044): every version stays here, since a bot runs
 * one fixed version. The catalog page decides which are published (Agents 4-8).
 */
export const STRATEGY_CATALOG: readonly StrategyDefinitionInput[] = [TREND_FOLLOWING_V1];

/** A strategy of the catalog, compiled: the given version, or the latest. */
export function catalogStrategy(id: string, version?: number): CompiledStrategy {
  const versions = STRATEGY_CATALOG.filter((s) => s.id === id && (version === undefined || s.version === version));
  const latest = versions.reduce<StrategyDefinitionInput | undefined>(
    (best, s) => (best === undefined || s.version > best.version ? s : best),
    undefined,
  );
  if (latest === undefined) {
    throw new InvalidStrategyError(`No strategy ${id}${version === undefined ? '' : ` version ${version}`}`);
  }
  return compileStrategy(latest);
}
