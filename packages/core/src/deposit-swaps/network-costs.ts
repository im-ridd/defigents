import { compareDecimals, parseDecimal } from '../decimal-math.ts';
import { decimal, type DecimalString } from '../decimal.ts';
import type { AssetId, ChainId } from '../ids/caip.ts';
import type { PriceProvider } from '../portfolio/ports.ts';
import { DEPOSIT_SWAP_COINS, depositSwapCoin, OFFERED_SWAP_COINS, type DepositSwapCoin } from './coins.ts';
import type { NetworkCosts, NetworkUse } from './signed-route.ts';

const { eth, ethArbitrum, sol } = DEPOSIT_SWAP_COINS;
/** The coin that pays the network, where we would sign (ADR 0063, section 4). */
const OWN_COINS: readonly DepositSwapCoin[] = [eth, ethArbitrum, sol];
/** Prices and gas are kept this long: one press of the page asks several routes at once. */
const KEEP_MS = 15_000;
/** Gas may cost more by the time we send: half as much again is counted. */
const GAS_MARGIN = { times: 3n, over: 2n };
const NO_PRICES: ReadonlyMap<AssetId, DecimalString> = new Map();

export interface MarketNetworkCostsOptions {
  /** Base units of the network's coin per unit of gas, tip included. */
  readonly gasPrice: (chain: ChainId) => Promise<bigint>;
  readonly prices: Pick<PriceProvider, 'getPrices'>;
  /** Milliseconds, as the clock of the caller tells them. */
  readonly now: () => number;
  /** The coins it can count in; without it, only those of the short list. */
  readonly coin?: ((asset: AssetId) => DepositSwapCoin | undefined) | undefined;
}

/** What our transactions cost at the gas and market prices of the moment. */
export class MarketNetworkCosts implements NetworkCosts {
  readonly #options: MarketNetworkCostsOptions;
  readonly #kept = new Map<string, { readonly until: number; readonly value: Promise<unknown> }>();

  constructor(options: MarketNetworkCostsOptions) {
    this.#options = options;
  }

  async costIn(coin: AssetId, use: NetworkUse): Promise<bigint> {
    const paid = OWN_COINS.find((c) => c.asset.startsWith(`${use.chain}/`));
    const wanted = (this.#options.coin ?? depositSwapCoin)(coin);
    if (paid === undefined || wanted === undefined) throw new Error('a network or a coin we do not price');
    const same = wanted.asset === paid.asset;
    const [gasPrice, prices] = await Promise.all([this.#gasPrice(use), same ? NO_PRICES : this.#pricesWith(wanted)]);
    const native = use.native + (use.gas * gasPrice * GAS_MARGIN.times) / GAS_MARGIN.over;
    if (same) return native;
    return exchanged(
      native,
      { coin: paid, price: priceOf(prices, paid) },
      { coin: wanted, price: priceOf(prices, wanted) },
    );
  }

  #gasPrice({ chain, gas }: NetworkUse): Promise<bigint> {
    return gas === 0n ? Promise.resolve(0n) : this.#keep(`gas:${chain}`, () => this.#options.gasPrice(chain));
  }

  /** The short list is read together; any other coin with the ones that pay the networks. */
  #pricesWith({ asset }: DepositSwapCoin): Promise<ReadonlyMap<AssetId, DecimalString>> {
    const listed = OFFERED_SWAP_COINS.some((c) => c.asset === asset);
    const asked = listed ? OFFERED_SWAP_COINS : [...OWN_COINS, { asset }];
    return this.#keep(listed ? 'prices' : `prices:${asset}`, async () => {
      const { prices } = await this.#options.prices.getPrices({ assets: asked.map((c) => c.asset) });
      return new Map(prices.map((p) => [p.assetId, p.usd]));
    });
  }

  /** The same reading for whoever asks within a few seconds; a failed one is asked again. */
  #keep<T>(key: string, read: () => Promise<T>): Promise<T> {
    const known = this.#kept.get(key);
    if (known !== undefined && known.until > this.#options.now()) return known.value as Promise<T>;
    const value = read();
    this.#kept.set(key, { until: this.#options.now() + KEEP_MS, value });
    value.catch(() => {
      this.#kept.delete(key);
    });
    return value;
  }
}

function priceOf(prices: ReadonlyMap<AssetId, DecimalString>, coin: DepositSwapCoin): DecimalString {
  const price = prices.get(coin.asset);
  if (price === undefined || compareDecimals(price, decimal('0')) <= 0) throw new Error(`no price of ${coin.symbol}`);
  return price;
}

interface Priced {
  readonly coin: DepositSwapCoin;
  readonly price: DecimalString;
}

/** `amount` of one coin worth in another, both in base units: rounded up, a cost is never made smaller. */
function exchanged(amount: bigint, from: Priced, to: Priced): bigint {
  const [paid, wanted] = [parseDecimal(from.price), parseDecimal(to.price)];
  const top = amount * paid.units * 10n ** BigInt(to.coin.decimals + wanted.scale);
  const bottom = wanted.units * 10n ** BigInt(from.coin.decimals + paid.scale);
  return (top + bottom - 1n) / bottom;
}
