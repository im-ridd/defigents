import {
  decimal,
  IMPERIAL,
  multiplyDecimals,
  VenueRefusedError,
  type ChainId,
  type VenueAccountOverview,
  type VenueAccounts,
  type VenueCredit,
  type VenueNetwork,
  type VenueValuePoint,
} from '@defigents/core';
import { readAccount } from './account.ts';
import { USDC } from './addresses.ts';
import type { ImperialApi } from './api.ts';
import type { ImperialChain } from './chain.ts';
import { fromUnits, USD_PLACES } from './units.ts';

const ZERO = decimal('0');
const NOTHING: VenueAccountOverview = {
  equity: ZERO,
  withdrawable: ZERO,
  marginUsed: ZERO,
  spotQuote: ZERO,
  positions: [],
  tradingKeys: [],
};
const KEY_NAME = 'Trading key';
/** Our plain transfers and its own site's deposits: both are USDC that came in. */
const DEPOSITS: ReadonlySet<string> = new Set(['deposit', 'external_deposit']);

export interface ImperialVenueAccountsOptions {
  readonly id: string;
  readonly api: ImperialApi;
  readonly chain: ImperialChain;
}

/**
 * The account of a managed wallet on Imperial (ADR 0057): its free USDC and its trading key as the
 * chain says, the rest from the public API. Money and keys move with transactions of the wallet
 * itself (`ImperialCalls`), so no action is sent from here.
 */
export class ImperialVenueAccounts implements VenueAccounts {
  readonly id: string;
  readonly venue: ChainId = IMPERIAL;
  readonly network: VenueNetwork = 'mainnet';
  readonly #api: ImperialApi;
  readonly #chain: ImperialChain;

  constructor(options: ImperialVenueAccountsOptions) {
    this.id = options.id;
    this.#api = options.api;
    this.#chain = options.chain;
  }

  async overview(account: string): Promise<VenueAccountOverview> {
    const user = await this.#chain.user(account);
    if (user === null) return NOTHING;
    const { cash, equity, marginUsed, positions } = await readAccount(this.#api, this.#chain, account);
    return {
      equity,
      withdrawable: cash,
      marginUsed,
      spotQuote: ZERO,
      positions: positions.map((p) => ({
        market: p.market,
        side: p.side,
        size: p.size,
        entryPrice: p.entryPrice,
        value: multiplyDecimals(p.size, p.mark),
        unrealizedPnl: p.profit,
        leverage: p.leverage,
        liquidationPrice: p.liquidationPrice,
      })),
      tradingKeys: user.tradingKey === null ? [] : [{ name: KEY_NAME, address: user.tradingKey, validUntil: null }],
    };
  }

  /** Imperial keeps profits over time, not what the account was worth: the app's own readings do. */
  valueHistory(): Promise<readonly VenueValuePoint[]> {
    return Promise.resolve([]);
  }

  async deposits(account: string, since: Date): Promise<readonly VenueCredit[]> {
    const events = await this.#api.balanceEvents(account, Math.floor(since.getTime() / 1000));
    return events
      .filter((e) => DEPOSITS.has(e.eventType) && e.marketMint === USDC && BigInt(e.amount) > 0n)
      .map((e) => ({ at: new Date(e.eventAt * 1000), amount: fromUnits(e.amount, USD_PLACES) }))
      .filter((c) => c.at >= since)
      .sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  submitAccountAction(): Promise<void> {
    return Promise.reject(
      new VenueRefusedError('unsupported', 'On Imperial the wallet moves its account with its own transactions'),
    );
  }
}
