import {
  amount,
  decimal,
  swapKeptUsd,
  type AssetId,
  type DecimalString,
  type DepositSwapCoin,
  type PriceProvider,
} from '@defigents/core';
import type { DepositSwapRef } from '@defigents/db';
import { errorText, log } from '../log.ts';

/**
 * Writes the delivered swaps of who came through a link in the account book of who invited them
 * (docs/piani/fase-swap-3.md, S-3e). Nothing is paid here: the operator does it by hand.
 */

export interface DeliveredSwap {
  readonly provider: string;
  readonly sell: AssetId;
  readonly sellAmount: bigint;
  readonly appFeeBps: number;
}

export interface ReferralStore {
  due(limit: number): Promise<readonly DepositSwapRef[]>;
  read(ref: DepositSwapRef): Promise<DeliveredSwap | undefined>;
  /** False when it was there already. */
  book(swapId: string, keptUsd: DecimalString): Promise<boolean>;
}

export interface ReferralDeps {
  readonly store: ReferralStore;
  readonly coin: (asset: AssetId) => DepositSwapCoin | undefined;
  readonly prices: Pick<PriceProvider, 'getPrices'>;
}

const ROUND = 50;
const NOTHING = decimal('0');

/** The dollars that stayed with us; a swap without a fee needs no price. */
async function keptOf({ coin, prices }: ReferralDeps, swap: DeliveredSwap): Promise<DecimalString> {
  const { provider, sell, sellAmount, appFeeBps } = swap;
  if (appFeeBps === 0) return NOTHING;
  const sent = coin(sell);
  const { prices: found } = await prices.getPrices({ assets: [sell] });
  const price = found.find(({ assetId }) => assetId === sell)?.usd;
  if (sent === undefined || price === undefined) throw new Error('no price for the coin sent');
  return swapKeptUsd({ provider, appFeeBps, sent: amount(sellAmount, sent.decimals) }, price);
}

/** One that cannot be counted now stays due, and never stops the others. Returns how many were written. */
export async function bookSwapReferrals(deps: ReferralDeps): Promise<number> {
  let booked = 0;
  // In turn, the oldest first: the first swap of a person starts their twelve months.
  for (const ref of await deps.store.due(ROUND)) {
    try {
      const swap = await deps.store.read(ref);
      if (swap !== undefined && (await deps.store.book(ref.swapId, await keptOf(deps, swap)))) booked += 1;
    } catch (error) {
      log.warn('swap not written in the referral book', { swap: ref.swapId, error: errorText(error) });
    }
  }
  return booked;
}
