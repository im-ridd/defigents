import {
  addDecimals,
  decimal,
  multiplyDecimals,
  negateDecimal,
  subtractDecimals,
  type AssetId,
  type DecimalString,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import type { ImperialApi, RawOrder, RawPosition } from './api.ts';
import type { ImperialChain } from './chain.ts';
import { marketOf } from './markets.ts';
import { coinsOf } from './trades.ts';
import { fromUnits, USD_PLACES } from './units.ts';

/**
 * A wallet's account on Imperial (ADR 0057). There is no balance to ask for: it is the USDC free on
 * the chain, the margin of each position with its profit and funding, and the margin that orders
 * waiting to open hold.
 */

const ZERO = decimal('0');

export interface HeldPosition {
  readonly market: AssetId;
  readonly side: 'long' | 'short';
  /** Coins, positive. */
  readonly size: DecimalString;
  readonly entryPrice: DecimalString;
  readonly mark: DecimalString;
  readonly margin: DecimalString;
  /** At the mark, before funding and fees. */
  readonly profit: DecimalString;
  /** Paid (positive) or received since the last settlement, not booked yet. */
  readonly fundingOwed: DecimalString;
  readonly liquidationPrice: DecimalString | null;
  /** Whole, as orders take it. */
  readonly leverage: number;
}

export interface ImperialAccount {
  /** Free USDC: what can be withdrawn. */
  readonly cash: DecimalString;
  readonly positions: readonly HeldPosition[];
  /** Margin of the positions and of the orders that wait to open. */
  readonly marginUsed: DecimalString;
  readonly equity: DecimalString;
}

const sum = (values: readonly DecimalString[]): DecimalString => values.reduce(addDecimals, ZERO);

export function heldPosition(raw: RawPosition, sizeDecimals: number): HeldPosition {
  const size = coinsOf(raw, sizeDecimals);
  const move = multiplyDecimals(subtractDecimals(raw.markPrice, raw.entryPrice), size);
  return {
    market: marketOf(raw.asset),
    side: raw.side,
    size,
    entryPrice: raw.entryPrice,
    mark: raw.markPrice,
    margin: raw.collateralUsd,
    profit: raw.side === 'long' ? move : negateDecimal(move),
    fundingOwed: raw.accruedFundingUsd ?? ZERO,
    liquidationPrice: raw.liquidationPrice,
    leverage: Math.max(1, Math.round(Number(raw.leverageX))),
  };
}

/** How many decimals the sizes of each market have. */
export async function sizeDecimalsOf(api: ImperialApi): Promise<(symbol: string) => number> {
  const known = new Map((await api.markets()).map((m) => [m.symbol, m.sizeDecimals]));
  return (symbol) => {
    const decimals = known.get(symbol);
    if (decimals === undefined) throw new ProviderError('imperial', 'invalid-response', `unknown market ${symbol}`);
    return decimals;
  };
}

const waitingMargin = (orders: readonly RawOrder[]): DecimalString[] =>
  orders.filter((o) => o.action === 'increase').map((o) => fromUnits(o.collateralAmount, USD_PLACES));

export async function readAccount(api: ImperialApi, chain: ImperialChain, wallet: string): Promise<ImperialAccount> {
  const [raw, orders, free] = await Promise.all([api.positions(wallet), api.openOrders(wallet), chain.cash(wallet)]);
  const decimalsOf = raw.length === 0 ? () => 0 : await sizeDecimalsOf(api);
  const positions = raw.map((p) => heldPosition(p, decimalsOf(p.asset)));
  const cash = fromUnits(free, USD_PLACES);
  const marginUsed = sum([...positions.map((p) => p.margin), ...waitingMargin(orders)]);
  const open = sum(positions.map((p) => subtractDecimals(p.profit, p.fundingOwed)));
  return { cash, positions, marginUsed, equity: sum([cash, marginUsed, open]) };
}
