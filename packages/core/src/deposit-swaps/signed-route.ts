import { parseAssetId, type AssetId, type ChainId } from '../ids/caip.ts';
import { MAX_SWAP_KEEP_BPS } from './comparison.ts';
import { SOLANA_TRANSACTION } from './direct-swap.ts';
import {
  DepositSwapRefusedError,
  type DepositSwapQuote,
  type DepositSwapQuoter,
  type DepositSwapRequest,
} from './quote.ts';

/**
 * Swaps between networks that we would sign ourselves, from an address of ours (ADR 0063). Prices only:
 * nothing here makes an address, builds a transaction or signs one.
 */

const BPS = 10_000n;
/** How far the price may move before the swap would not go through: 1%, as asked to the services. */
const SLIPPAGE_BPS = 100;
/** Gas of what comes with the swap itself, rounded up. */
const COIN_TRANSFER_GAS = 21_000n;
const TOKEN_TRANSFER_GAS = 65_000n;
const APPROVAL_GAS = 60_000n;

export interface CrossChainRequest {
  readonly sell: AssetId;
  readonly buy: AssetId;
  /** Base units of `sell`. */
  readonly amount: bigint;
  /** The address that would sign, on the first network, and who receives on the second. */
  readonly sender: string;
  readonly recipient: string;
  readonly slippageBps: number;
}

export interface CrossChainQuote {
  /** Base units of `buy`, with every cost of the route but our own transactions. */
  readonly expectedBuy: bigint;
  readonly minBuy: bigint;
  readonly seconds: number | null;
  readonly expiresAt: Date;
  /** Gas of the transaction that starts it, on an EVM network; zero elsewhere. */
  readonly gas: bigint;
  /** What it takes on top in the first network's own coin, in base units. */
  readonly extraNative: bigint;
}

/** A bridge or a cross-chain exchange that hands out a transaction to sign, not an address. */
export interface CrossChainRoutes {
  readonly id: string;
  supports(sell: AssetId, buy: AssetId): boolean;
  /** What it does not take is a `DepositSwapRefusedError`. */
  quote(request: CrossChainRequest): Promise<CrossChainQuote>;
}

/** Our own transactions on a network. */
export interface NetworkUse {
  readonly chain: ChainId;
  /** Gas on an EVM network, zero elsewhere. */
  readonly gas: bigint;
  /** Base units of the network's own coin, on top of the gas. */
  readonly native: bigint;
}

export interface NetworkCosts {
  /** What it costs, in base units of `coin`, never below the truth. */
  costIn(coin: AssetId, use: NetworkUse): Promise<bigint>;
}

/** Everything we would send on the first network: gas to the address, approval, the swap, our fee. */
function networkUse(sell: AssetId, quote: CrossChainQuote): NetworkUse {
  const { chainId, assetNamespace } = parseAssetId(sell);
  const ownCoin = assetNamespace === 'slip44';
  if (chainId.startsWith('solana:')) {
    return { chain: chainId, gas: 0n, native: quote.extraNative + SOLANA_TRANSACTION * (ownCoin ? 2n : 3n) };
  }
  const around = ownCoin ? COIN_TRANSFER_GAS : COIN_TRANSFER_GAS + APPROVAL_GAS + TOKEN_TRANSFER_GAS;
  return { chain: chainId, gas: quote.gas + around, native: quote.extraNative };
}

export interface SignedRouteOptions {
  readonly routes: CrossChainRoutes;
  readonly costs: NetworkCosts;
}

/** Such a route beside the services that make an address: every cost of ours is out of what arrives. */
export class SignedRouteQuotes implements DepositSwapQuoter {
  readonly id: string;
  readonly takesAppFee = true;
  readonly #routes: CrossChainRoutes;
  readonly #costs: NetworkCosts;

  constructor(options: SignedRouteOptions) {
    this.id = options.routes.id;
    this.#routes = options.routes;
    this.#costs = options.costs;
  }

  supports(sell: AssetId, buy: AssetId): boolean {
    return this.#routes.supports(sell, buy);
  }

  async quote(request: DepositSwapRequest): Promise<DepositSwapQuote> {
    const { sell, buy, amount, appFeeBps } = request;
    if (!Number.isInteger(appFeeBps) || appFeeBps < 0 || appFeeBps > MAX_SWAP_KEEP_BPS) {
      throw new DepositSwapRefusedError('rejected', 'Our fee is outside what we may keep');
    }
    const found = await this.#routes.quote({
      sell,
      buy,
      amount,
      sender: request.refundTo,
      recipient: request.recipient,
      slippageBps: SLIPPAGE_BPS,
    });
    const network = await this.#costs.costIn(buy, networkUse(sell, found));
    const costs = network + (found.expectedBuy * BigInt(appFeeBps)) / BPS;
    const minBuy = found.minBuy - costs;
    if (minBuy <= 0n) throw new DepositSwapRefusedError('too-small', 'The costs would take all of it');
    return {
      provider: this.id,
      sell,
      buy,
      sellAmount: amount,
      expectedBuy: found.expectedBuy - costs,
      minBuy,
      appFeeBps,
      seconds: found.seconds,
      expiresAt: found.expiresAt,
    };
  }
}
