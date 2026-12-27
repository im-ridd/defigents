import {
  ARCH,
  decimal,
  multiplyDecimals,
  perpAssetId,
  divideDecimals,
  VenueRefusedError,
  type ChainId,
  type VenueAccountOverview,
  type VenueAccounts,
  type VenueCredit,
  type VenueNetwork,
  type VenuePositionView,
  type VenueValuePoint,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import type { ArchExchange, ExchangeAccount } from './exchange.ts';
import type { ArchExplorer } from './explorer.ts';
import { usd, withdrawableOf, type ArchMoneyService } from './money.ts';

const SIZE_PLACES = 12;

export interface ArchVenueAccountsOptions {
  readonly id: string;
  readonly exchange: ArchExchange;
  readonly money: ArchMoneyService;
  readonly explorer: ArchExplorer;
}

/** The account of a managed wallet on Arch: the trading account, and the aUSD the wallet holds beside it. */
export class ArchVenueAccounts implements VenueAccounts {
  readonly id: string;
  readonly venue: ChainId = ARCH;
  readonly network: VenueNetwork = 'mainnet';
  readonly #exchange: ArchExchange;
  readonly #money: ArchMoneyService;
  readonly #explorer: ArchExplorer;

  constructor(options: ArchVenueAccountsOptions) {
    this.id = options.id;
    this.#exchange = options.exchange;
    this.#money = options.money;
    this.#explorer = options.explorer;
  }

  async overview(account: string): Promise<VenueAccountOverview> {
    const [trading, inWallet] = await Promise.all([this.#exchange.account(account), this.#money.ausd(account)]);
    return {
      equity: usd(trading?.equity ?? 0n),
      withdrawable: usd(trading === null ? 0n : withdrawableOf(trading)),
      marginUsed: usd(trading?.initial_margin ?? 0n),
      spotQuote: usd(inWallet ?? 0n),
      positions: await this.#positions(trading?.positions ?? []),
      tradingKeys: [],
    };
  }

  /** Arch keeps no value over time: the app's own readings do. */
  valueHistory(): Promise<readonly VenueValuePoint[]> {
    return Promise.resolve([]);
  }

  deposits(account: string, since: Date): Promise<readonly VenueCredit[]> {
    return this.#explorer.credits(account, since);
  }

  submitAccountAction(): Promise<void> {
    return Promise.reject(
      new VenueRefusedError('unsupported', 'On Arch the wallet moves its account with its own transactions'),
    );
  }

  async #positions(positions: ExchangeAccount['positions']): Promise<VenuePositionView[]> {
    const open = positions.filter((p) => p.size !== 0n);
    if (open.length === 0) return [];
    const lots = await this.#exchange.lots();
    return open.map((p) => {
      const perCoin = lots.get(p.market);
      const units = p.size < 0n ? -p.size : p.size;
      const coin = decimal(String(perCoin ?? 0n));
      const size = divideDecimals(decimal(String(units)), coin, SIZE_PLACES);
      if (size === undefined) throw new ProviderError(this.id, 'invalid-response', 'a position in no market');
      return {
        market: perpAssetId(ARCH, p.symbol.replace(/-PERP$/, '')),
        side: p.size < 0n ? 'short' : 'long',
        size,
        entryPrice: multiplyDecimals(usd(p.entry_price), coin),
        value: usd(units * p.mark_price),
        unrealizedPnl: usd(p.unrealized_pnl),
        leverage: null,
        liquidationPrice: p.liquidation_price === null ? null : multiplyDecimals(usd(p.liquidation_price), coin),
      };
    });
  }
}
