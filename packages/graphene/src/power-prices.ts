import {
  amount,
  roundDecimal,
  valueOf,
  type AssetId,
  type ChainId,
  type DailyPriceRequest,
  type DecimalString,
  type Price,
  type PriceHistoryProvider,
  type PriceProvider,
  type PriceReport,
  type PriceRequest,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock } from '@defigents/providers';
import { vestsRatio, type GrapheneNode, type VestsRatio } from './accounts.ts';
import type { GrapheneChain } from './chains.ts';

/** Decimals of the native-per-VESTS ratio and of the VESTS price (prices can have any scale). */
const RATIO_DECIMALS = 18;

/** USD price of one VESTS: the native coin's price times the native coin per VESTS. */
export function vestsPrice(nativeUsd: DecimalString, ratio: VestsRatio): DecimalString {
  // Native per whole VESTS = (fund / 10^3) / (shares / 10^6) = fund × 1000 / shares.
  const perVests = ratio.shares > 0n ? (ratio.fund * 1000n * 10n ** BigInt(RATIO_DECIMALS)) / ratio.shares : 0n;
  return roundDecimal(valueOf(amount(perVests, RATIO_DECIMALS), nativeUsd), RATIO_DECIMALS);
}

async function currentRatio(chain: GrapheneChain, nodes: readonly GrapheneNode[]): Promise<VestsRatio> {
  let last: Error = new ProviderError(`${chain.family}-nodes`, 'transient', 'no node answered');
  for (const node of nodes) {
    try {
      return vestsRatio(chain, await node.globals());
    } catch (error) {
      if (error instanceof Error) last = error;
    }
  }
  throw last;
}

export interface GraphenePowerPricesOptions {
  readonly chain: GrapheneChain;
  readonly nodes: readonly GrapheneNode[];
  /** Current USD price of the native coin, from the other price providers. */
  readonly nativePrice: (asset: AssetId) => Promise<DecimalString | undefined>;
  readonly clock?: Clock | undefined;
}

/**
 * Price of Steem/Hive Power in VESTS (Fase 3, block 3a): no market prices VESTS, so it is the
 * native coin's price times the current VESTS ratio of the chain.
 */
export class GraphenePowerPrices implements PriceProvider {
  readonly id: string;
  readonly #options: GraphenePowerPricesOptions;
  readonly #clock: Clock;

  constructor(options: GraphenePowerPricesOptions) {
    this.id = `${options.chain.family}-power-prices`;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === this.#options.chain.chainId;
  }

  async getPrices(request: PriceRequest): Promise<PriceReport> {
    const { chain, nodes } = this.#options;
    if (!request.assets.includes(chain.power)) return { prices: [], assets: [] };
    const native = await this.#options.nativePrice(chain.native);
    if (native === undefined) return { prices: [], assets: [] };
    const usd = vestsPrice(native, await currentRatio(chain, nodes));
    const provenance = { source: this.id, fetchedAt: new Date(this.#clock.now()) };
    return { prices: [{ assetId: chain.power, usd, provenance }], assets: [] };
  }
}

export interface GraphenePowerPriceHistoryOptions {
  readonly chain: GrapheneChain;
  readonly nodes: readonly GrapheneNode[];
  /** Past prices of the native coin (DefiLlama). */
  readonly base: PriceHistoryProvider;
}

/**
 * Past prices of a Steem/Hive chain: the native coin and the dollar token from the base provider,
 * the power from the native coin's price times TODAY's VESTS ratio. The ratio grows slowly (a few
 * percent a year), so older power values come out a little high; the VESTS themselves are exact.
 */
export class GraphenePowerPriceHistory implements PriceHistoryProvider {
  readonly id: string;
  readonly maxDays: number;
  readonly #options: GraphenePowerPriceHistoryOptions;

  constructor(options: GraphenePowerPriceHistoryOptions) {
    this.id = `${options.chain.family}-power-history`;
    this.maxDays = options.base.maxDays;
    this.#options = options;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === this.#options.chain.chainId;
  }

  async getDailyPrices(request: DailyPriceRequest): Promise<readonly Price[]> {
    const { chain, nodes, base } = this.#options;
    if (request.asset !== chain.power) return base.getDailyPrices(request);
    const native = await base.getDailyPrices({ ...request, asset: chain.native });
    if (native.length === 0) return [];
    const ratio = await currentRatio(chain, nodes);
    return native.map((p) => ({
      assetId: chain.power,
      usd: vestsPrice(p.usd, ratio),
      provenance: { ...p.provenance, source: this.id },
    }));
  }
}
