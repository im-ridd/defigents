import {
  DEPOSIT_SWAP_COINS,
  DepositSwapRefusedError,
  type AssetId,
  type DepositSwapQuoter,
  type ListedSwapCoin,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { quoteAddress } from './public-addresses.ts';
import type { SwapCoinNames } from './shared.ts';

/**
 * Which coins a service swaps now, and not only names (docs/piani/fase-swap-4.md, S-4d): on 2026-12-29 NEAR Intents
 * had no price for a fifth of its list, TON among them. Each is priced against a coin that everybody swaps;
 * nothing is opened.
 */

/** Makes the quotes of a service that knows its coins by these names. */
export type QuoterOf = (names: SwapCoinNames) => DepositSwapQuoter;

/** Tried in this order: the second is for the coins the first happens not to go with. */
const HUBS: readonly AssetId[] = [DEPOSIT_SWAP_COINS.usdcArbitrum.asset, DEPOSIT_SWAP_COINS.usdcSolana.asset];
/** Dollars swapped in a trial, and the same in the units of the coins above. */
export const TRIAL_USD = 100;
const TRIAL_UNITS = 100_000_000n;
const AT_ONCE = 6;

/** Told of every trial that got no answer. */
type OnSilence = () => void;

/** No answer says nothing of the coin, and too small an amount says that a larger one goes. */
async function works(
  quoter: DepositSwapQuoter,
  pair: { readonly sell: AssetId; readonly buy: AssetId; readonly amount: bigint },
  onSilence: OnSilence | undefined,
): Promise<boolean> {
  const [recipient, refundTo] = [quoteAddress(pair.buy), quoteAddress(pair.sell)];
  if (recipient === undefined || refundTo === undefined) return false;
  try {
    await quoter.quote({ ...pair, recipient, refundTo, appFeeBps: 0 });
    return true;
  } catch (error) {
    if (error instanceof DepositSwapRefusedError) return error.reason === 'too-small';
    onSilence?.();
    return true;
  }
}

async function withSomeHub(coin: AssetId, goes: (hub: AssetId) => Promise<boolean>): Promise<boolean> {
  for (const hub of HUBS) {
    if (hub !== coin && (await goes(hub))) return true;
  }
  return false;
}

/** Whether the service delivers a coin now. */
export const isDelivered = (quoter: DepositSwapQuoter, coin: AssetId, onSilence?: OnSilence): Promise<boolean> =>
  withSomeHub(coin, (hub) => works(quoter, { sell: hub, buy: coin, amount: TRIAL_UNITS }, onSilence));

const isTaken = (quoter: DepositSwapQuoter, coin: AssetId, amount: bigint, onSilence: OnSilence): Promise<boolean> =>
  withSomeHub(coin, (hub) => works(quoter, { sell: coin, buy: hub, amount }, onSilence));

/** With more trials than this without an answer, for each coin, the service is in trouble: nothing is learnt. */
const SILENCES = 0.1;

/**
 * The coins with what the service does with them now. `amountOf` is about a hundred dollars of a coin; one without a
 * price cannot be tried, and is not said to be taken. A service in trouble is an outage, not a list of dead coins.
 */
export async function triedCoins(
  service: string,
  quoter: DepositSwapQuoter,
  coins: readonly ListedSwapCoin[],
  amountOf: (coin: ListedSwapCoin) => bigint | undefined,
): Promise<readonly ListedSwapCoin[]> {
  let silences = 0;
  const onSilence = (): void => {
    silences += 1;
  };
  const tried: ListedSwapCoin[] = [];
  const left = [...coins];
  const next = async (): Promise<void> => {
    for (let coin = left.shift(); coin !== undefined; coin = left.shift()) {
      const amount = coin.takesDeposits ? amountOf(coin) : undefined;
      const delivers = await isDelivered(quoter, coin.asset, onSilence);
      const takesDeposits = amount !== undefined && (await isTaken(quoter, coin.asset, amount, onSilence));
      tried.push({ ...coin, delivers, takesDeposits });
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, next));
  if (silences > coins.length * SILENCES || !tried.some((coin) => coin.delivers)) {
    throw new ProviderError(service, 'transient', 'its coins could not be tried');
  }
  return tried;
}
