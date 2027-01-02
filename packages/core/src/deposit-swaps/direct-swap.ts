import { parseAssetId, type AssetId, type ChainId } from '../ids/caip.ts';
import { rankSwapQuotes, SwapRefusedError, type SwapQuote, type SwapRouteProvider } from '../trading/swap.ts';
import { ownSwapSeconds, OWN_SWAP_SOLANA } from './own-swap.ts';
import type { OwnSwapGas } from './own-swap-gas.ts';
import { ownSwapKeep, type OwnSwapKeep } from './own-swap-keep.ts';
import type { NetworkCosts } from './signed-route.ts';
import {
  DepositSwapRefusedError,
  type ComesBack,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
} from './quote.ts';

/** Its id among the services it is compared with. */
export const DIRECT_SWAP = 'direct';

const BPS = 10_000n;
/** How far the price may move before the swap would not go through: 1%, as asked to the services. */
const SLIPPAGE_BPS = 100;
/** A Solana transaction with a priority fee, in lamports: its routes do not tell the network cost. */
export const SOLANA_TRANSACTION = 50_000n;
/**
 * Of a token swapped there from an address of ours: its account opened, the gas sent, the swap, the delivery, our part,
 * and the last one, which takes back the rest. Lamports of each: three times what the first real ones took, which also
 * pays for our part when it leaves in two transactions.
 */
const OWN_TRANSACTIONS = 6n;
const OWN_TRANSACTION = 20_000n;

export interface DirectSwapOptions {
  readonly id?: string;
  readonly routes: readonly SwapRouteProvider[];
  /** Milliseconds, as the clock of the caller tells them. */
  readonly now: () => number;
  /** For a swap that can really be opened; without it, the costs are those of an estimate. */
  readonly own?: OwnSwapCosts | undefined;
}

/** What a swap through an address of ours needs from the network (ADR 0063). */
export interface OwnSwapCosts {
  /** A deposit in the network's own coin leaves some of itself out of the swap, to pay for it. */
  readonly gas: (chain: ChainId) => Promise<OwnSwapGas>;
  readonly costs: NetworkCosts;
  /** What opening the recipient's account of a coin takes, in the network's own; zero when it is there. */
  readonly opening: (chain: ChainId, asset: AssetId, owner: string) => Promise<bigint>;
}

/** In base units of what is bought. */
interface NetworkCost {
  readonly total: bigint;
  /** The part of it that opens the recipient's account. */
  readonly account: bigint;
}

/**
 * What the user would get if the deposit came to an address of ours and we swapped it ourselves on the same
 * network (ADR 0056, section 9). Only to compare: nothing here makes an address, builds or signs, and this
 * way stays off until the numbers and the legal opinion say otherwise.
 *
 * Every cost of ours is taken out of what arrives: the swap, the transactions around it, our fee.
 */
export class DirectSwapQuotes implements DepositSwapQuoter {
  readonly id: string;
  readonly takesAppFee = true;
  readonly #routes: readonly SwapRouteProvider[];
  readonly #now: () => number;
  readonly #own: OwnSwapCosts | undefined;

  constructor(options: DirectSwapOptions) {
    this.id = options.id ?? DIRECT_SWAP;
    this.#routes = options.routes;
    this.#now = options.now;
    this.#own = options.own;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return this.#chainOf(sell, buy) !== undefined;
  }

  /** The network both are on, when it is served. */
  #chainOf(sell: AssetId, buy: AssetId): ChainId | undefined {
    const from = parseAssetId(sell);
    if (sell === buy || parseAssetId(buy).chainId !== from.chainId) return undefined;
    return this.#routes.some((r) => r.supportsChain(from.chainId)) ? from.chainId : undefined;
  }

  async quote(request: DepositSwapRequest): Promise<DepositSwapQuote> {
    const { sell, buy, amount, appFeeBps } = request;
    const chain = this.#chainOf(sell, buy);
    if (chain === undefined) throw new DepositSwapRefusedError('unsupported', 'No direct swap for this pair');
    const kept = await this.#keptFor(sell, chain);
    if (kept >= amount) throw new DepositSwapRefusedError('too-small', 'The costs would take all of it');
    const best = await this.#best({ ...request, amount: amount - kept }, chain);
    const rent = await this.#rentFor(request, chain);
    const { total: network, account } =
      kept > 0n
        ? // All of it comes out of what is kept: the part that will not come back is told, and not taken twice.
          { total: 0n, account: (best.expectedBuy * rent) / (amount - kept) }
        : await this.#networkCost(best, chain, rent);
    const costs = network + (best.expectedBuy * BigInt(appFeeBps)) / BPS;
    const expectedBuy = best.expectedBuy - costs;
    const minBuy = best.minBuy - costs;
    if (minBuy <= 0n) throw new DepositSwapRefusedError('too-small', 'The costs would take all of it');
    return {
      provider: this.id,
      sell,
      buy,
      sellAmount: amount,
      expectedBuy,
      minBuy,
      appFeeBps,
      keeps: await this.#keeps(request, { chain, network, gross: best.expectedBuy }),
      ...(account > 0n && { accountCost: account }),
      ...(kept > 0n && { comesBack: comesBackOf(best, chain, { kept, rent }) }),
      seconds: ownSwapSeconds(chain),
      expiresAt: best.expiresAt,
    };
  }

  /** What would come to us, in the coin sent: a deposit in the network's own coin already pays for its gas. */
  async #keeps(
    { sell, amount, appFeeBps }: DepositSwapRequest,
    cost: { readonly chain: ChainId; readonly network: bigint; readonly gross: bigint },
  ): Promise<OwnSwapKeep | undefined> {
    if (this.#own === undefined) return undefined;
    if (isOwnCoin(sell)) {
      const { send } = await this.#own.gas(cost.chain);
      return ownSwapKeep({ sellAmount: amount, gas: 0n, appFeeBps, sending: send });
    }
    const gas = (amount * cost.network) / cost.gross;
    // Sending a token costs less than any of the transactions we count.
    return ownSwapKeep({ sellAmount: amount, gas, appFeeBps, sending: gas / transactions(sell) });
  }

  async #keptFor(sell: AssetId, chain: ChainId): Promise<bigint> {
    if (this.#own === undefined || !isOwnCoin(sell)) return 0n;
    return (await this.#own.gas(chain)).reserve;
  }

  /** What opening the recipient's account takes, in the network's own coin; zero where there is nothing to open. */
  async #rentFor({ buy, arrivesAt }: DepositSwapRequest, chain: ChainId): Promise<bigint> {
    const isNeeded = chain === OWN_SWAP_SOLANA && !isOwnCoin(buy) && arrivesAt !== undefined;
    return this.#own === undefined || !isNeeded ? 0n : this.#own.opening(chain, buy, arrivesAt);
  }

  /**
   * What we would pay the network, in what is bought. On Solana much more is sent to the address, and it comes back at
   * the end with the rent of its accounts: only what does not is counted, which is the fees, and the account of a
   * recipient who never held that coin (`rent`).
   */
  async #networkCost(best: SwapQuote, chain: ChainId, rent: bigint): Promise<NetworkCost> {
    if (this.#own === undefined || chain !== OWN_SWAP_SOLANA) {
      return { total: transactions(best.sell) * networkCost(best, chain), account: 0n };
    }
    const { costs } = this.#own;
    const costOf = (native: bigint): Promise<bigint> => costs.costIn(best.buy, { chain, gas: 0n, native });
    try {
      const total = await costOf(OWN_TRANSACTIONS * OWN_TRANSACTION + rent);
      return { total, account: rent === 0n ? 0n : await costOf(rent) };
    } catch (error) {
      throw new DepositSwapRefusedError('no-route', 'The network cost has no price in this coin', { cause: error });
    }
  }

  /** The route that leaves the most; a provider that is down counts only when no other answers. */
  async #best(request: DepositSwapRequest, chain: ChainId): Promise<SwapQuote> {
    const { sell, buy, amount, recipient } = request;
    const asked = { chain, sell, buy, amount, wallet: recipient, slippageBps: SLIPPAGE_BPS };
    const answers = await Promise.allSettled(
      this.#routes.filter((r) => r.supportsChain(chain)).map((r) => r.quote(asked)),
    );
    const quotes = answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : []));
    const [best] = rankSwapQuotes(quotes, asked, 1n, new Date(this.#now())).ranked;
    if (best !== undefined) return best;
    const outage = answers.find((a) => a.status === 'rejected' && !(a.reason instanceof SwapRefusedError));
    if (outage?.status === 'rejected') throw outage.reason;
    throw new DepositSwapRefusedError('no-route', 'No direct route for this pair');
  }
}

const isOwnCoin = (asset: AssetId): boolean => parseAssetId(asset).assetNamespace === 'slip44';

/**
 * How many transactions to count, each at the price of the swap, which is the dearest: the swap and our fee; for
 * a token also the gas sent to its address, the approval and the gas paid back, cheaper together than one swap.
 */
function transactions(sell: AssetId): bigint {
  return isOwnCoin(sell) ? 2n : 3n;
}

/**
 * What is not spent of the coin kept aside for the gas: it is the user's, and goes back to them when the swap is over.
 * Counted short, with more transactions than there are and each at its dearest.
 */
function comesBackOf(
  best: SwapQuote,
  chain: ChainId,
  { kept, rent }: { readonly kept: bigint; readonly rent: bigint },
): ComesBack | undefined {
  const spent = chain === OWN_SWAP_SOLANA ? OWN_TRANSACTIONS * OWN_TRANSACTION + rent : spentOnEvm(best);
  if (spent === undefined || spent >= kept) return undefined;
  const amount = kept - spent;
  return { amount, worth: (best.expectedBuy * amount) / best.sellAmount };
}

/** In the coin sold, which is the network's own; undefined when the route does not tell its cost. */
function spentOnEvm({ sell, sellAmount, expectedBuy, networkFeeInBuy }: SwapQuote): bigint | undefined {
  if (networkFeeInBuy === null) return undefined;
  return (transactions(sell) * networkFeeInBuy * sellAmount) / expectedBuy;
}

/** What the swap's transaction costs, in what is bought. */
function networkCost(quote: SwapQuote, chain: ChainId): bigint {
  if (quote.networkFeeInBuy !== null) return quote.networkFeeInBuy;
  if (chain.startsWith('solana:')) {
    // One of the two is the network's own coin: its cost is known in that one.
    if (isOwnCoin(quote.buy)) return SOLANA_TRANSACTION;
    if (isOwnCoin(quote.sell)) {
      return (quote.expectedBuy * SOLANA_TRANSACTION) / quote.sellAmount;
    }
  }
  throw new DepositSwapRefusedError('no-route', 'The route does not tell what the network costs');
}
