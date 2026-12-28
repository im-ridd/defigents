import type {
  DepositSwapAddressBody,
  DepositSwapAddressResponse,
  DepositSwapCoinsResponse,
  DepositSwapQuoteBody,
  DepositSwapQuoteResponse,
} from '@defigents/api-contract';
import {
  amount,
  decimal,
  divideDecimals,
  keptFeeBps,
  OFFERED_SWAP_COINS,
  parseAssetId,
  SWAP_FEE_BPS,
  swapCostPercent,
  type DepositSwapCoin,
} from '@defigents/core';
import type { QuoteDepositSwapResult } from '@defigents/jobs';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError, SwapRefusedError } from '../errors.ts';
import { canReceive } from './addresses.ts';
import type { DepositSwapAsker } from './deposit-swap-quoter.ts';

/**
 * The Swap page (ADR 0056): the coins, what each service would deliver, and whether an address is right for its
 * network. Only the platform's own account until a legal opinion says otherwise. Nothing is opened here, and the
 * user's addresses go no further than the check.
 */

const HUNDRED = decimal('100');

export interface DepositSwapServiceDeps {
  readonly asker: DepositSwapAsker;
  readonly logos: (assetIds: readonly string[]) => Promise<ReadonlyMap<string, { readonly logoUrl: string | null }>>;
  readonly isOperator: (userId: string) => Promise<boolean>;
}

function offered(asset: string): DepositSwapCoin {
  const coin = OFFERED_SWAP_COINS.find((c) => c.asset === asset);
  if (coin === undefined) throw new SwapRefusedError('This coin cannot be swapped here');
  return coin;
}

/** What the user loses against the market, when both prices were read. */
function costOf(
  sent: { readonly coin: DepositSwapCoin; readonly units: string; readonly price: string | null },
  received: { readonly coin: DepositSwapCoin; readonly units: string; readonly price: string | null },
): string | null {
  const [sell, buy] = [sent, received].map(({ coin, units, price }) =>
    price === null ? undefined : { amount: amount(BigInt(units), coin.decimals), price: decimal(price) },
  );
  if (sell === undefined || buy === undefined) return null;
  return swapCostPercent(sell, buy) ?? null;
}

/** What stays with us of our fee, in percent of what is sent. */
const keptPercent = (provider: string, feeBps: number): string =>
  divideDecimals(decimal(String(keptFeeBps(provider, feeBps))), HUNDRED, 2) ?? '0';

export class DepositSwapService {
  readonly #deps: DepositSwapServiceDeps;

  constructor(deps: DepositSwapServiceDeps) {
    this.#deps = deps;
  }

  async #operatorOnly(session: SessionContext): Promise<void> {
    if (!(await this.#deps.isOperator(session.userId))) throw new NotFoundError('Not found');
  }

  async coins(session: SessionContext): Promise<DepositSwapCoinsResponse> {
    await this.#operatorOnly(session);
    const logos = await this.#deps.logos(OFFERED_SWAP_COINS.map((c) => c.asset));
    return {
      coins: OFFERED_SWAP_COINS.map(({ asset, symbol, decimals, network }) => ({
        asset,
        chain: parseAssetId(asset).chainId,
        network,
        symbol,
        decimals,
        logoUrl: logos.get(asset)?.logoUrl ?? null,
      })),
    };
  }

  async quote(session: SessionContext, body: DepositSwapQuoteBody): Promise<DepositSwapQuoteResponse> {
    await this.#operatorOnly(session);
    const [sell, buy] = [offered(body.sell), offered(body.buy)];
    const appFeeBps = body.withFee ? SWAP_FEE_BPS : 0;
    const result = await this.#deps.asker.quote({ sell: sell.asset, buy: buy.asset, amount: body.amount, appFeeBps });
    const { sellPrice, buyPrice, missing } = result;
    const routeOf = (quote: QuoteDepositSwapResult['quotes'][number]): DepositSwapQuoteResponse['routes'][number] => ({
      ...quote,
      cost: costOf(
        { coin: sell, units: body.amount, price: sellPrice },
        { coin: buy, units: quote.expectedBuy, price: buyPrice },
      ),
      kept: keptPercent(quote.provider, appFeeBps),
    });
    return { routes: result.quotes.map(routeOf), missing, sellPriceUsd: sellPrice, buyPriceUsd: buyPrice };
  }

  async checkAddress(session: SessionContext, body: DepositSwapAddressBody): Promise<DepositSwapAddressResponse> {
    await this.#operatorOnly(session);
    return { valid: canReceive(offered(body.asset).asset, body.address) };
  }
}
