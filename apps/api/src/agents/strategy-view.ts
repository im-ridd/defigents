import type { BacktestStrategy, BotStrategy } from '@defigents/api-contract';
import { defaultSides, sideChoices, startModes, type StrategyDefinition } from '@defigents/strategies';
import { startContext, type CatalogEntry } from './strategy-catalog.ts';

/** What a strategy of the catalog lets the user choose, for the backtests and the bots. */
export function strategyView(definition: StrategyDefinition): BacktestStrategy {
  return {
    id: definition.id,
    version: definition.version,
    name: definition.name,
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

/** The versions a workspace may start a bot with, and in which modes. */
export function startableStrategies(entries: readonly CatalogEntry[], operator: boolean): BotStrategy[] {
  return entries.flatMap((entry) => {
    const modes = startModes(startContext(entry, operator));
    return modes.length === 0 ? [] : [{ ...strategyView(entry.definition), stage: entry.stage, modes }];
  });
}
