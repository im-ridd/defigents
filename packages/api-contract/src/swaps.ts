import { z } from 'zod';
import { baseUnits, caipChain, managedWalletParams } from './agents.ts';
import { isoDate, uuid } from './common.ts';
import { decimalString } from './portfolio.ts';

/**
 * Swaps of managed wallets (Agents 3-8b, ADR 0042): a quote from the best route now, then the swap
 * placed with the passkey and its one-time mandate (the least it must give is the user's worst
 * price). The engine carries it out: approval when needed, a fresh route, signature, broadcast.
 */

const positiveUnits = z.string().regex(/^[1-9]\d{0,77}$/);
const asset = z.string().min(3).max(200);

/** Default room between the route's expected output and the least the swap accepts: 0.5%. */
export const DEFAULT_SWAP_SLIPPAGE_BPS = 50;

const swapFields = {
  chain: caipChain,
  /** CAIP-19 of the asset sold and of the one bought. */
  sell: asset,
  buy: asset,
  /** Base units of `sell`. */
  amount: positiveUnits,
  /** Basis points (50 = 0.5%). */
  slippageBps: z.number().int().min(1).max(1000).default(DEFAULT_SWAP_SLIPPAGE_BPS),
};

const differentAssets = {
  message: 'Choose two different assets',
  path: ['buy'],
};

export const swapQuoteBody = z.object(swapFields).refine((body) => body.sell !== body.buy, differentAssets);
export type SwapQuoteBody = z.infer<typeof swapQuoteBody>;

export const swapQuoteResponse = z.object({
  /** `jupiter`, `kyberswap` or `velora`. */
  provider: z.string(),
  /** Base units of `buy` the route expects to give, and the least it gives (with the slippage). */
  expectedBuy: baseUnits,
  minBuy: baseUnits,
  /** The network fee valued in the asset bought, when the route estimates it. */
  networkFeeInBuy: baseUnits.nullable(),
  /** The router must be allowed to take the token first: one more transaction, done by the engine. */
  approval: z.boolean(),
  /** What the swap is worth in USD, as the caps count it; null when neither side has a price. */
  valueUsd: decimalString.nullable(),
  /** The most a manual swap may be worth, in USD. */
  maxSwapUsd: decimalString,
});
export type SwapQuoteResponse = z.infer<typeof swapQuoteResponse>;

/** The swap the user accepts: the quote's request with its expected output and its least. */
export const placeSwapBody = z
  .object({ ...swapFields, quotedBuy: positiveUnits, minBuy: positiveUnits })
  .refine((body) => body.sell !== body.buy, differentAssets)
  .refine((body) => BigInt(body.minBuy) <= BigInt(body.quotedBuy), {
    message: 'The least it gives cannot be more than the quote',
    path: ['minBuy'],
  });
export type PlaceSwapBody = z.infer<typeof placeSwapBody>;

/** What a wallet is offered to buy on each chain a route serves (its own holdings are offered too). */
export const swapTokenView = z.object({
  asset: z.string(),
  symbol: z.string(),
  decimals: z.number().int(),
  logoUrl: z.string().nullable(),
  /** USD per whole unit, when known. */
  priceUsd: decimalString.nullable(),
});
export type SwapTokenView = z.infer<typeof swapTokenView>;

export const swapTokensResponse = z.object({
  chains: z.array(z.object({ chain: z.string(), name: z.string(), tokens: z.array(swapTokenView) })),
});
export type SwapTokensResponse = z.infer<typeof swapTokensResponse>;

export const swapOrderParams = managedWalletParams.extend({ swapId: uuid });

export const swapOrderStatus = z.enum(['pending', 'approving', 'sent', 'confirmed', 'failed', 'cancelled', 'expired']);
export type SwapOrderStatusView = z.infer<typeof swapOrderStatus>;

export const swapOrderView = z.object({
  id: uuid,
  chain: z.string(),
  sell: z.string(),
  buy: z.string(),
  amount: baseUnits,
  minBuy: baseUnits,
  quotedBuy: baseUnits,
  slippageBps: z.number().int(),
  status: swapOrderStatus,
  /** The route that was signed, once it was. */
  provider: z.string().nullable(),
  txHash: z.string().nullable(),
  approveTxHash: z.string().nullable(),
  /** Why it failed or expired. */
  reason: z.string().nullable(),
  /** Pending or approving: nothing of it is on its way to the chain yet. */
  cancellable: z.boolean(),
  cancelRequested: z.boolean(),
  expiresAt: isoDate,
  createdAt: isoDate,
  finishedAt: isoDate.nullable(),
});
export type SwapOrderView = z.infer<typeof swapOrderView>;

export const swapOrderResponse = z.object({ swap: swapOrderView });
export type SwapOrderResponse = z.infer<typeof swapOrderResponse>;

export const swapOrdersResponse = z.object({ swaps: z.array(swapOrderView) });
export type SwapOrdersResponse = z.infer<typeof swapOrdersResponse>;
