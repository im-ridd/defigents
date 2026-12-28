import type { BacktestStrategy, BotStrategy, StrategyLimits } from '@defigents/api-contract';
import {
  defaultSides,
  sideChoices,
  startModes,
  strategyTitle,
  type RiskLevel,
  type StrategyDefinition,
} from '@defigents/strategies';
import { startContext, type CatalogEntry } from './strategy-catalog.ts';

/** What a strategy of the catalog lets the user choose, for the backtests and the bots. */
export function strategyView(definition: StrategyDefinition): BacktestStrategy {
  return {
    id: definition.id,
    version: definition.version,
    name: strategyTitle(definition),
    summary: definition.summary,
    timeframe: definition.timeframe,
    markets: definition.params.markets,
    budget: definition.params.budget,
    risk: definition.params.risk.default,
    sides: [...sideChoices(definition)],
    defaultSides: defaultSides(definition),
    paperOnly: definition.paperOnly,
  };
}

const BPS = 10_000;

function limitsOf({ params, protections, sizing }: StrategyDefinition): StrategyLimits {
  const level = (risk: RiskLevel): StrategyLimits['risk']['low'] => {
    const { sizeFactor, leverage } = params.risk.levels[risk];
    return { perTrade: sizing.kind === 'risk' ? (sizing.bps * sizeFactor) / BPS : null, leverage };
  };
  return {
    dailyLoss: protections.maxDailyLossBps / BPS,
    totalLoss: protections.maxTotalLossBps / BPS,
    risk: { low: level('low'), medium: level('medium'), high: level('high') },
  };
}

/** The version as a workspace may start it; null when it may not. */
export function botStrategyView(entry: CatalogEntry, operator: boolean): BotStrategy | null {
  const modes = startModes(startContext(entry, operator));
  if (modes.length === 0) return null;
  const { definition, stage } = entry;
  return { ...strategyView(definition), stage, modes, phases: definition.phases, limits: limitsOf(definition) };
}

/** The versions a workspace may start a bot with, and in which modes. */
export function startableStrategies(entries: readonly CatalogEntry[], operator: boolean): BotStrategy[] {
  return entries.flatMap((entry) => botStrategyView(entry, operator) ?? []);
}
