import {
  amount,
  isOwnSwapShare,
  ownSwapCoin,
  roundDecimal,
  valueOf,
  type AssetId,
  type ChainId,
  type DecimalString,
  type DepositSwapCoin,
  type OwnSwapPurpose,
  type OwnTransactionStatus,
  type PriceProvider,
  type TransactionCostReader,
} from '@defigents/core';
import type { OwnSwapCostRef } from '@defigents/db';
import { errorText, log } from '../log.ts';

/**
 * Reads from the chain what each transaction of our own swaps really cost (docs/piani/fase-swap-3.md, S-3f), and writes
 * it down in dollars of those minutes. Only for the operator to read: no swap waits for it.
 */

export interface EndedOwnTransaction {
  readonly chain: ChainId;
  /** The coin sent to the address. */
  readonly sell: AssetId;
  readonly purpose: OwnSwapPurpose;
  readonly status: OwnTransactionStatus;
  readonly amount: bigint;
  readonly hash: string;
}

export interface OwnTransactionCost {
  readonly paid: bigint;
  readonly paidUsd: DecimalString;
  /** Null for what neither goes to an address as gas nor comes back to us, and for a coin without a price. */
  readonly amountUsd: DecimalString | null;
}

export interface OwnSwapCostStore {
  due(limit: number): Promise<readonly OwnSwapCostRef[]>;
  read(ref: OwnSwapCostRef): Promise<EndedOwnTransaction | undefined>;
  save(ref: OwnSwapCostRef, cost: OwnTransactionCost): Promise<void>;
}

export interface OwnSwapCostDeps {
  readonly store: OwnSwapCostStore;
  /** In order of preference: one that is down, or does not know the transaction, passes to the next. */
  readonly readers: readonly TransactionCostReader[];
  readonly coin: (asset: AssetId) => DepositSwapCoin | undefined;
  readonly prices: Pick<PriceProvider, 'getPrices'>;
}

const ROUND = 50;
/** On Arbitrum a transaction may cost a few hundredths of a cent. */
const USD_PLACES = 12;

async function paidFor(readers: OwnSwapCostDeps['readers'], { chain, hash }: EndedOwnTransaction): Promise<bigint> {
  let why = 'no node knows the transaction';
  for (const reader of readers.filter((r) => r.supportsChain(chain))) {
    try {
      const paid = await reader.paidFor(chain, hash);
      if (paid !== undefined) return paid;
    } catch (error) {
      why = errorText(error);
    }
  }
  throw new Error(why);
}

/** The coin whose dollars are worth knowing: the gas we send and the account we open, what comes back of it, and our part. */
const movedCoin = ({ purpose, sell }: EndedOwnTransaction, native: AssetId): AssetId | undefined => {
  if (purpose === 'gas' || purpose === 'account' || purpose === 'sweep') return native;
  return isOwnSwapShare(purpose) ? sell : undefined;
};

async function costOf(deps: OwnSwapCostDeps, ended: EndedOwnTransaction): Promise<OwnTransactionCost> {
  const native = ownSwapCoin(ended.chain);
  if (native === undefined) throw new Error('no coin pays the network there');
  const paid = await paidFor(deps.readers, ended);
  const moved = movedCoin(ended, native);
  const { prices } = await deps.prices.getPrices({ assets: [...new Set([native, moved ?? native])] });
  const usd = (asset: AssetId, units: bigint): DecimalString | undefined => {
    const price = prices.find(({ assetId }) => assetId === asset)?.usd;
    const coin = deps.coin(asset);
    if (price === undefined || coin === undefined) return undefined;
    return roundDecimal(valueOf(amount(units, coin.decimals), price), USD_PLACES);
  };
  const paidUsd = usd(native, paid);
  if (paidUsd === undefined) throw new Error('no price for the coin that pays the network');
  return { paid, paidUsd, amountUsd: moved === undefined ? null : (usd(moved, ended.amount) ?? null) };
}

/** One that cannot be read now stays due, and never stops the others. Returns how many were written. */
export async function readOwnSwapCosts(deps: OwnSwapCostDeps): Promise<number> {
  let written = 0;
  for (const ref of await deps.store.due(ROUND)) {
    try {
      const ended = await deps.store.read(ref);
      if (ended === undefined) continue;
      await deps.store.save(ref, await costOf(deps, ended));
      written += 1;
    } catch (error) {
      log.warn('cost of an own swap transaction not read', {
        transaction: ref.transactionId,
        error: errorText(error),
      });
    }
  }
  return written;
}
