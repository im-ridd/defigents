import { compareDecimals, decimal, type DecimalString } from '@defigents/core';
import { z } from 'zod';
import { InvalidBotParamsError } from '../errors.ts';
import { RISK_LEVELS, type RiskLevel, type SideChoice, type StrategyDefinition } from './schema.ts';

/** What a user chose for one bot, within what the strategy exposes (ADR 0040). */
export interface BotParams {
  /** The venue's name of the market, among the strategy's. */
  readonly market: string;
  /** USDC the bot may risk: its sizes and its loss limits are shares of it. */
  readonly budget: DecimalString;
  readonly risk: RiskLevel;
  readonly sides: SideChoice;
}

/** The sides a user may choose: those the strategy has an entry for, and both when it has two. */
export function sideChoices(definition: StrategyDefinition): readonly SideChoice[] {
  const { long, short } = definition.entry;
  if (long !== undefined && short !== undefined) return ['long', 'short', 'both'];
  return long === undefined ? ['short'] : ['long'];
}

export function defaultSides(definition: StrategyDefinition): SideChoice {
  const choices = sideChoices(definition);
  return definition.params.sides?.default ?? (choices.includes('both') ? 'both' : (choices[0] ?? 'long'));
}

/** The schema of a bot's parameters for this strategy: the API refuses values outside it. */
export function botParamsSchema(definition: StrategyDefinition): z.ZodType<BotParams> {
  const { budget, markets, risk } = definition.params;
  const [first, ...rest] = markets;
  const choices = sideChoices(definition);
  return z.strictObject({
    market: z.enum([first ?? '', ...rest]),
    budget: z
      .string()
      .regex(/^\d+(\.\d+)?$/, 'Write the budget as a plain decimal')
      .transform((value) => decimal(value))
      .refine(
        (value) => compareDecimals(value, budget.min) >= 0 && compareDecimals(value, budget.max) <= 0,
        `The budget must be between ${budget.min} and ${budget.max} USDC`,
      ),
    risk: z.enum(RISK_LEVELS).default(risk.default),
    sides: z
      .enum(['long', 'short', 'both'])
      .refine((side) => choices.includes(side), `This strategy trades ${choices.join(' or ')}`)
      .default(defaultSides(definition)),
  });
}

export function parseBotParams(definition: StrategyDefinition, raw: unknown): BotParams {
  const parsed = botParamsSchema(definition).safeParse(raw);
  if (!parsed.success) throw new InvalidBotParamsError(z.prettifyError(parsed.error));
  return parsed.data;
}
