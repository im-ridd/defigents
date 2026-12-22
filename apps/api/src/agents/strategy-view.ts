import type { BacktestStrategy } from '@defigents/api-contract';
import {
  compileStrategy,
  defaultSides,
  sideChoices,
  STRATEGY_CATALOG,
  type StrategyDefinition,
} from '@defigents/strategies';

/** What a strategy of the catalog lets the user choose, for the backtests and the bots. */
function strategyView(definition: StrategyDefinition): BacktestStrategy {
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

export function catalogView(): BacktestStrategy[] {
  return STRATEGY_CATALOG.map((input) => strategyView(compileStrategy(input).definition));
}
