import type { Condition } from '../conditions/condition.ts';
import type { StrategyDefinition, StrategyDefinitionInput } from '../definition/schema.ts';

const BTC_IS_CALM: Condition = { op: 'btc-swings', is: 'calm' };

function alsoCalm(entry: Condition): Condition {
  const conditions = entry.op === 'and' ? entry.conditions : [entry];
  return { op: 'and', conditions: [...conditions, BTC_IS_CALM] };
}

/**
 * A strategy like another one, but that opens only while Bitcoin is calm (ADR 0062): everything else is
 * the frozen version it comes from, its exits included, so the two trials differ in this alone. It is a
 * strategy of its own, not the next version: the two run side by side, and neither replaces the other.
 */
export function calmOnly(
  from: StrategyDefinition,
  own: Pick<StrategyDefinitionInput, 'id' | 'name' | 'summary'>,
): StrategyDefinitionInput {
  const { long, short } = from.entry;
  return {
    ...from,
    ...own,
    version: 1,
    entry: {
      ...(long === undefined ? {} : { long: alsoCalm(long) }),
      ...(short === undefined ? {} : { short: alsoCalm(short) }),
    },
  };
}
