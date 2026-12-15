import {
  decimal,
  HYPERLIQUID,
  VenueRefusedError,
  type ChainId,
  type DecimalString,
  type SignedAccountAction,
  type VenueAccountOverview,
  type VenueAccounts,
  type VenueNetwork,
} from '@defigents/core';
import { positionsOf } from './adapters.ts';
import type { HyperliquidApi, RawSpotState } from './api.ts';
import type { HyperliquidExchange } from './exchange.ts';

export interface HyperliquidVenueAccountsOptions {
  /** Adapter id, e.g. `hyperliquid-accounts-testnet`. */
  readonly id: string;
  readonly network: VenueNetwork;
  /** Both made for the same network. */
  readonly api: HyperliquidApi;
  readonly exchange: HyperliquidExchange;
}

const ZERO = decimal('0');

function spotUsdc(state: RawSpotState): DecimalString {
  return state.balances.find((b) => b.coin === 'USDC')?.total ?? ZERO;
}

/**
 * The account of a managed wallet on Hyperliquid (Agents 3-5): margin, positions, spot USDC and the
 * API wallets it approved, read from the public info API; account actions the signer signed (a
 * trading key's approval, a withdrawal) posted to `/exchange` as they are.
 */
export class HyperliquidVenueAccounts implements VenueAccounts {
  readonly id: string;
  readonly venue: ChainId = HYPERLIQUID;
  readonly network: VenueNetwork;
  readonly #api: HyperliquidApi;
  readonly #exchange: HyperliquidExchange;

  constructor(options: HyperliquidVenueAccountsOptions) {
    this.id = options.id;
    this.network = options.network;
    this.#api = options.api;
    this.#exchange = options.exchange;
  }

  async overview(account: string): Promise<VenueAccountOverview> {
    const user = account.toLowerCase();
    const [margin, spot, agents] = await Promise.all([
      this.#api.clearinghouse(user),
      this.#api.spotState(user),
      this.#api.agents(user),
    ]);
    return {
      equity: margin.marginSummary.accountValue,
      withdrawable: margin.withdrawable ?? ZERO,
      marginUsed: margin.marginSummary.totalMarginUsed ?? ZERO,
      spotQuote: spotUsdc(spot),
      positions: positionsOf(margin).map((p) => ({
        market: p.asset,
        side: p.side,
        size: p.size,
        entryPrice: p.entryPrice ?? null,
        value: p.value,
        unrealizedPnl: p.unrealizedPnl,
        leverage: p.leverage ?? null,
        liquidationPrice: p.liquidationPrice ?? null,
      })),
      tradingKeys: agents.map((a) => ({
        name: a.name,
        address: a.address.toLowerCase(),
        validUntil: a.validUntil === undefined || a.validUntil === null ? null : new Date(a.validUntil),
      })),
    };
  }

  async submitAccountAction(signed: SignedAccountAction): Promise<void> {
    const answer = await this.#exchange.submit(signed);
    if (answer.status === 'err') throw new VenueRefusedError('rejected', answer.message);
  }
}
