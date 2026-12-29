import { parseAssetId, type AssetId, type ChainId } from '../ids/caip.ts';
import { rankSwapQuotes, SwapRefusedError, type SwapQuote, type SwapRouteProvider } from '../trading/swap.ts';
import { ownSwapSeconds } from './own-swap.ts';
import {
  DepositSwapRefusedError,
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

export interface DirectSwapOptions {
  readonly id?: string;
  readonly routes: readonly SwapRouteProvider[];
  /** Milliseconds, as the clock of the caller tells them. */
  readonly now: () => number;
  /**
   * What stays out of a swap that sells the network's own coin, to pay for it (`ownSwapGas`). Without it the costs are
   * taken from what arrives, as if somebody else paid them.
   */
  readonly reserve?: ((chain: ChainId) => Promise<bigint>) | undefined;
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
  readonly #reserve: DirectSwapOptions['reserve'];

  constructor(options: DirectSwapOptions) {
    this.id = options.id ?? DIRECT_SWAP;
    this.#routes = options.routes;
    this.#now = options.now;
    this.#reserve = options.reserve;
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
    const network = kept > 0n ? 0n : transactions(sell) * networkCost(best, chain);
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
      seconds: ownSwapSeconds(chain),
      expiresAt: best.expiresAt,
    };
  }

  async #keptFor(sell: AssetId, chain: ChainId): Promise<bigint> {
    if (this.#reserve === undefined || parseAssetId(sell).assetNamespace !== 'slip44') return 0n;
    return this.#reserve(chain);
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

/**
 * How many transactions to count, each at the price of the swap, which is the dearest: the swap and our fee; for
 * a token also the gas sent to its address and the approval, cheaper together than one swap.
 */
function transactions(sell: AssetId): bigint {
  return parseAssetId(sell).assetNamespace === 'slip44' ? 2n : 3n;
}

/** What the swap's transaction costs, in what is bought. */
function networkCost(quote: SwapQuote, chain: ChainId): bigint {
  if (quote.networkFeeInBuy !== null) return quote.networkFeeInBuy;
  if (chain.startsWith('solana:')) {
    // One of the two is the network's own coin: its cost is known in that one.
    if (parseAssetId(quote.buy).assetNamespace === 'slip44') return SOLANA_TRANSACTION;
    if (parseAssetId(quote.sell).assetNamespace === 'slip44') {
      return (quote.expectedBuy * SOLANA_TRANSACTION) / quote.sellAmount;
    }
  }
  throw new DepositSwapRefusedError('no-route', 'The route does not tell what the network costs');
}
