import { decimal, type DecimalString } from '@defigents/core';
import { z } from 'zod';
import { InvalidFundingTrialError } from '../errors.ts';

/**
 * Funding between venues (Agents 5, ADR 0045): short a coin where longs pay the most, long the same
 * amount where they pay the least. The price cancels out; what is left is the difference in funding,
 * minus the costs, and the points of the venues that give them.
 */

/** The venues a trial can choose from. */
export const TRIAL_VENUES = ['hyperliquid', 'pacifica', 'extended', 'lighter', 'aster'] as const;
/** Arch and Imperial serve only the points plans (ADR 0047). */
export const FUNDING_VENUES = [...TRIAL_VENUES, 'arch', 'imperial'] as const;
export type FundingVenue = (typeof FUNDING_VENUES)[number];

export interface FundingVenueTerms {
  readonly name: string;
  /** Base taker fee, as a fraction of the order's value (official fee pages, 2026-12-23). */
  readonly takerFee: DecimalString;
  /** The same of an order that waits in the book. */
  readonly makerFee: DecimalString;
  /** Coins with a taker fee of their own. */
  readonly dearer?: { readonly coins: ReadonlySet<string>; readonly takerFee: DecimalString };
  /** A points programme was running at the last review (research 05, December 2026). */
  readonly points: boolean;
  /** One maker stands behind every price: what others traded says nothing of how much it takes. */
  readonly singleMaker?: true;
}

/** Aster's "Group B" (its fee page, 2026-12-23). */
const ASTER_GROUP_B = {
  coins: new Set(
    'AEON ASTEROID AVL BAY BASECAT CARDS CATE DELTA FONE MEME MARSCOIN NES O OKB PREDICT PUNDIAI RTX'.split(' '),
  ),
  takerFee: decimal('0.001'),
};

export const FUNDING_VENUE_TERMS: Readonly<Record<FundingVenue, FundingVenueTerms>> = {
  hyperliquid: { name: 'Hyperliquid', takerFee: decimal('0.00045'), makerFee: decimal('0.00015'), points: false },
  pacifica: { name: 'Pacifica', takerFee: decimal('0.0004'), makerFee: decimal('0.00015'), points: true },
  extended: { name: 'Extended', takerFee: decimal('0.00035'), makerFee: decimal('0'), points: true },
  lighter: { name: 'Lighter', takerFee: decimal('0'), makerFee: decimal('0'), points: false },
  aster: { name: 'Aster', takerFee: decimal('0.0004'), makerFee: decimal('0'), dearer: ASTER_GROUP_B, points: true },
  // An order that waits is filled by the same maker, at the taker's fee (its docs, 2026-12-24).
  arch: { name: 'Arch', takerFee: decimal('0.0002'), makerFee: decimal('0.0002'), points: true, singleMaker: true },
  // One fee for every order (its docs, 2026-12-24).
  imperial: { name: 'Imperial', takerFee: decimal('0.0001'), makerFee: decimal('0.0001'), points: true },
};

/** What taking `coin` from a venue's book costs. */
export function takerFeeOf(venue: FundingVenue, coin: string): DecimalString {
  const { takerFee, dearer } = FUNDING_VENUE_TERMS[venue];
  return dearer?.coins.has(coin) === true ? dearer.takerFee : takerFee;
}

/** `income`: only what pays well after costs. `points`: a venue with points in every pair, at about no cost. */
export const FUNDING_OBJECTIVES = ['income', 'points'] as const;
export type FundingObjective = (typeof FUNDING_OBJECTIVES)[number];

/** The rules of research 09, the same for every trial: only the entry and the exit depend on the objective. */
export const FUNDING_RULES = {
  /** The funding is averaged over this many hours... */
  lookbackHours: 168,
  /** ...and a venue with fewer known hours than this is not judged yet. */
  minHours: 72,
  /** Costs are spread over this many days to compare them with a yearly rate. */
  holdDays: 14,
  /** Positions held at once. */
  slots: 5,
  /** Leverage of each leg. */
  leverage: 2,
  /** Share of the capital put to work: the rest is margin for price moves. */
  invested: decimal('0.8'),
  /** A yearly difference above this is a market in trouble, not an opportunity. */
  maxSpread: 1,
  /** Prices of the two legs further apart than this are not the same market (or one is dead). */
  maxEntryGap: 0.01,
  /** Held legs further apart than this are closed. */
  maxHeldGap: 0.05,
  /** USD traded in 24 hours on each leg, at least. */
  minVolume: 250_000,
  /** A venue's equity under this share of its positions is topped up, then its positions closed. */
  topUpBelow: 0.25,
  closeBelow: 0.15,
  /** What moving funds between two venues costs, in USDC, and the least it is worth paying it for. */
  transferCost: decimal('1'),
  worthMoving: decimal('5'),
} as const;

/** Yearly difference in funding, as a fraction: after costs to enter, before costs to stay. */
export const FUNDING_THRESHOLDS: Readonly<Record<FundingObjective, { readonly enter: number; readonly stay: number }>> =
  {
    income: { enter: 0.1, stay: 0.03 },
    points: { enter: 0, stay: -0.03 },
  };

export const FUNDING_CAPITAL = { min: 200, max: 100_000 } as const;

/** An amount as the operator writes it. */
export const chosenAmount = z
  .string()
  .regex(/^\d{1,9}(?:\.\d{1,6})?$/)
  .transform((text) => decimal(text));

export const fundingTrialConfigSchema = z
  .object({
    objective: z.enum(FUNDING_OBJECTIVES),
    /** USDC, split in equal parts between the venues. */
    capital: chosenAmount,
    venues: z.array(z.enum(TRIAL_VENUES)).min(2),
  })
  .strict();
export type FundingTrialConfig = z.infer<typeof fundingTrialConfigSchema>;

/** Checks what the operator chose; throws with the reason in words. */
export function parseFundingTrialConfig(input: unknown): FundingTrialConfig {
  const parsed = fundingTrialConfigSchema.safeParse(input);
  if (!parsed.success) throw new InvalidFundingTrialError('Choose an objective, a capital and at least two venues');
  const { objective, capital, venues } = parsed.data;
  if (new Set(venues).size !== venues.length) throw new InvalidFundingTrialError('Each venue can be chosen once');
  const amount = Number(capital);
  if (amount < FUNDING_CAPITAL.min || amount > FUNDING_CAPITAL.max) {
    throw new InvalidFundingTrialError(
      `The capital goes from ${String(FUNDING_CAPITAL.min)} to ${String(FUNDING_CAPITAL.max)} USDC`,
    );
  }
  if (objective === 'points' && !venues.some((v) => FUNDING_VENUE_TERMS[v].points)) {
    throw new InvalidFundingTrialError('Choose at least one venue with a points programme');
  }
  return parsed.data;
}
