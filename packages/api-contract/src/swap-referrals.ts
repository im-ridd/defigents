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

/** A link counts only once the operator approved it: the swaps opened before that, or after it was turned down, do not. */
export const swapReferralStatus = z.enum(['waiting', 'approved', 'refused']);
export type SwapReferralStatus = z.infer<typeof swapReferralStatus>;

/** What one person sees of their own: how many swaps, never whose. How big their part is, only the operator sees. */
export const ownSwapReferralsResponse = z.object({
  /** Null until they ask for their link. */
  link: z.object({ code: referralCode, payoutAddress: z.string(), status: swapReferralStatus }).nullable(),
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

/** The operator's book: who to pay, how much and where. */
export const swapReferralBookResponse = z.object({
  shareBps: z.number().int(),
  /** The ones who wait for an answer first, then those with most still to be paid. */
  people: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      code: z.string(),
      payoutAddress: z.string(),
      status: swapReferralStatus,
      /** Made through the link. */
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

/** Approving a link needs a recent passkey check; turning one down does not. */
export const swapReferralApprovalBody = z.object({ approved: z.boolean() });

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
