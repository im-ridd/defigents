import { z } from 'zod';
import { decimalString } from './portfolio.ts';

/**
 * Who brings people to Swap gets a part of our fee (docs/piani/fase-swap-3.md, S-3e). An account book: the operator
 * pays by hand, and writes it here. Dollars everywhere.
 */

/** What a link carries. */
export const referralCode = z.string().regex(/^[a-z2-9]{8}$/);

export const swapReferralPayment = z.object({
  usd: decimalString,
  address: z.string(),
  transaction: z.string(),
  paidAt: z.iso.datetime(),
});
export type SwapReferralPaymentView = z.infer<typeof swapReferralPayment>;

/** What one person sees of their own: how many swaps, never whose. */
export const ownSwapReferralsResponse = z.object({
  /** Null until they ask for their link. */
  link: z.object({ code: referralCode, payoutAddress: z.string() }).nullable(),
  /** The part of our fee that goes to who invites, in basis points, and for how many months from the first swap. */
  shareBps: z.number().int(),
  months: z.number().int(),
  /** Whether they came through somebody's link. */
  invited: z.boolean(),
  swaps: z.number().int(),
  owedUsd: decimalString,
  paidUsd: decimalString,
  /** Still to be paid. */
  dueUsd: decimalString,
  /** The newest first. */
  payments: z.array(swapReferralPayment),
});
export type OwnSwapReferralsResponse = z.infer<typeof ownSwapReferralsResponse>;

/** Makes the link the first time, and changes the address afterwards; needs a recent passkey check. */
export const swapReferrerBody = z.object({ payoutAddress: z.string().trim().min(1).max(120) });
export type SwapReferrerBody = z.infer<typeof swapReferrerBody>;

export const acceptSwapReferralBody = z.object({ code: referralCode });
export const acceptSwapReferralResponse = z.object({
  /** `already`: they came through a link before. `swapped`: they had swapped before coming. */
  outcome: z.enum(['accepted', 'already', 'own', 'swapped', 'unknown']),
});
export type AcceptSwapReferralResponse = z.infer<typeof acceptSwapReferralResponse>;

/** The operator's book: who to pay, how much and where. */
export const swapReferralBookResponse = z.object({
  shareBps: z.number().int(),
  /** The ones with most still to be paid first. */
  people: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      code: z.string(),
      payoutAddress: z.string(),
      /** How many came through the link, and the swaps they made. */
      invited: z.number().int(),
      swaps: z.number().int(),
      owedUsd: decimalString,
      paidUsd: decimalString,
      dueUsd: decimalString,
      lastPaidAt: z.iso.datetime().nullable(),
    }),
  ),
});
export type SwapReferralBookResponse = z.infer<typeof swapReferralBookResponse>;
export type SwapReferralPersonView = SwapReferralBookResponse['people'][number];

export const swapReferralPersonParams = z.object({ personId: z.uuid() });

export const swapReferralSwapsResponse = z.object({
  /** The newest first. */
  swaps: z.array(
    z.object({
      id: z.uuid(),
      bookedAt: z.iso.datetime(),
      /** Dollars that stayed with us, and the part that goes to who invited. */
      keptUsd: decimalString,
      shareBps: z.number().int(),
      owedUsd: decimalString,
    }),
  ),
});
export type SwapReferralSwapsResponse = z.infer<typeof swapReferralSwapsResponse>;

/** A payment made by hand; needs a recent passkey check. */
export const recordSwapReferralPaymentBody = z.object({
  usd: z
    .string()
    .regex(/^\d{1,12}(?:\.\d{1,6})?$/)
    .refine((usd) => /[1-9]/.test(usd), { message: 'Write how much was paid' }),
  /** Where it was sent. */
  address: z.string().trim().min(1).max(120),
  transaction: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z]{32,100}$/, { message: 'Paste the transaction, without its link' }),
});
export type RecordSwapReferralPaymentBody = z.infer<typeof recordSwapReferralPaymentBody>;

/** Of the next swaps; those already in the book keep theirs. Needs a recent passkey check. */
export const swapReferralShareBody = z.object({ shareBps: z.number().int().min(0).max(10_000) });
