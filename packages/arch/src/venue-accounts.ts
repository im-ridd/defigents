import {
  ARCH,
  negateDecimal,
  type ChainId,
  type SignedAccountAction,
  type VenueAccountOverview,
  type VenueAccounts,
  type VenueCredit,
  type VenueNetwork,
  type VenuePositionView,
  type VenueValuePoint,
} from '@defigents/core';
import type { ArchExchange, ExchangeAccount } from './exchange.ts';
import type { ArchMarkets } from './markets.ts';
import type { ArchExplorer } from './explorer.ts';
import { withdrawableOf, type ArchMoneyService } from './money.ts';
import { positionOf } from './positions.ts';
import { changeKeys } from './trading-keys.ts';
import { usd } from './units.ts';

export interface ArchVenueAccountsOptions {
  readonly id: string;
  readonly exchange: ArchExchange;
  readonly markets: ArchMarkets;
  readonly money: ArchMoneyService;
  readonly explorer: ArchExplorer;
}

/** What the open positions hold: Arch's own figure counts the cross ones only, an isolated one has its margin on itself. */
function marginUsed({ initial_margin: cross, positions }: ExchangeAccount): bigint {
  return positions.reduce((sum, position) => sum + (position.isolated ? position.margin : 0n), cross);
}

/** The account of a managed wallet on Arch: the trading account, and the aUSD the wallet holds beside it. */
export class ArchVenueAccounts implements VenueAccounts {
  readonly id: string;
  readonly venue: ChainId = ARCH;
  readonly network: VenueNetwork = 'mainnet';
  readonly #exchange: ArchExchange;
  readonly #markets: ArchMarkets;
  readonly #money: ArchMoneyService;
  readonly #explorer: ArchExplorer;

  constructor(options: ArchVenueAccountsOptions) {
    this.id = options.id;
    this.#exchange = options.exchange;
    this.#markets = options.markets;
    this.#money = options.money;
    this.#explorer = options.explorer;
  }

  async overview(account: string): Promise<VenueAccountOverview> {
    const [trading, inWallet, { keys }] = await Promise.all([
      this.#exchange.account(account),
      this.#money.ausd(account),
      this.#exchange.keys(account),
    ]);
    return {
      equity: usd(trading?.equity ?? 0n),
      withdrawable: usd(trading === null ? 0n : withdrawableOf(trading)),
      marginUsed: usd(trading === null ? 0n : marginUsed(trading)),
      spotQuote: usd(inWallet ?? 0n),
      positions: await this.#positions(trading?.positions ?? []),
      tradingKeys: keys
        .filter((k) => !k.expired)
        .map((k) => ({ name: 'trading key', address: k.public_key, validUntil: new Date(Number(k.valid_until_ms)) })),
    };
  }

  /** Arch keeps no value over time: the app's own readings do. */
  valueHistory(): Promise<readonly VenueValuePoint[]> {
    return Promise.resolve([]);
  }

  deposits(account: string, since: Date): Promise<readonly VenueCredit[]> {
    return this.#explorer.credits(account, since);
  }

  /** The approval of a trading key, or its revocation; the money moves with transactions of the wallet. */
  submitAccountAction(signed: SignedAccountAction): Promise<void> {
    return changeKeys(this.#exchange, signed);
  }

  async #positions(positions: ExchangeAccount['positions']): Promise<VenuePositionView[]> {
    const open = positions.filter((p) => p.size !== 0n);
    if (open.length === 0) return [];
    const book = await this.#markets.book();
    return open.map((raw) => {
      const { size, ...position } = positionOf(raw, book);
      return {
        market: position.market,
        side: raw.size < 0n ? 'short' : 'long',
        size: raw.size < 0n ? negateDecimal(size) : size,
        entryPrice: position.entryPrice,
        value: position.value,
        unrealizedPnl: usd(raw.unrealized_pnl),
        leverage: raw.isolated ? position.leverage : null,
        liquidationPrice: position.liquidationPrice,
      };
    });
  }
}
