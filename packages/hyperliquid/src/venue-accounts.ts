import {
  decimal,
  HYPERLIQUID,
  VenueRefusedError,
  type ChainId,
  type DecimalString,
  type SignedAccountAction,
  type VenueAccountOverview,
  type VenueAccounts,
  type VenueCredit,
  type VenueNetwork,
  type VenueValuePoint,
} from '@defigents/core';
import { positionsOf } from './adapters.ts';
import type { HyperliquidApi, RawPortfolio, RawSpotState } from './api.ts';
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

/** The venue's windows of the whole account (perp and spot), the finest first. */
const VALUE_WINDOWS = ['day', 'week', 'month'] as const;

/**
 * The account's value over the month from the venue's three windows: each one only before the
 * finer one starts, so the latest day keeps its finest points. Oldest first.
 */
export function valuePoints(raw: RawPortfolio): VenueValuePoint[] {
  const points: VenueValuePoint[] = [];
  let before = Number.POSITIVE_INFINITY;
  for (const window of VALUE_WINDOWS) {
    const history = raw.find(([name]) => name === window)?.[1].accountValueHistory ?? [];
    const kept = history.filter(([time]) => time < before);
    points.push(...kept.map(([time, value]) => ({ at: new Date(time), value })));
    before = Math.min(before, ...history.map(([time]) => time));
  }
  return points.sort((a, b) => a.at.getTime() - b.at.getTime());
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

  async valueHistory(account: string): Promise<readonly VenueValuePoint[]> {
    return valuePoints(await this.#api.portfolio(account.toLowerCase()));
  }

  async deposits(account: string, since: Date): Promise<readonly VenueCredit[]> {
    const updates = await this.#api.ledgerUpdates(account.toLowerCase(), since.getTime());
    return updates
      .flatMap(({ time, delta }) =>
        delta.type === 'deposit' && delta.usdc ? [{ at: new Date(time), amount: delta.usdc }] : [],
      )
      .toSorted((a, b) => a.at.getTime() - b.at.getTime());
  }

  async submitAccountAction(signed: SignedAccountAction): Promise<void> {
    const { action, nonce, signature, expiresAfter } = signed;
    if (typeof signature === 'string') throw new TypeError('Hyperliquid takes r, s and v, not a base58 signature');
    const answer = await this.#exchange.submit({ action, nonce, signature, expiresAfter });
    if (answer.status === 'err') throw new VenueRefusedError('rejected', answer.message);
  }
}
