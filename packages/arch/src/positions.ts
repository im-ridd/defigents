import { negateDecimal, type AssetId, type DecimalString } from '@defigents/core';
import type { ExchangeAccount } from './exchange.ts';
import { marketOf, type MarketBook } from './markets.ts';
import { coinPrice, coinsOf, usd } from './units.ts';

type RawPosition = ExchangeAccount['positions'][number];

export interface ArchPosition {
  readonly market: AssetId;
  /** In coins; negative for a short. */
  readonly size: DecimalString;
  readonly entryPrice: DecimalString;
  /** At the mark, in dollars. */
  readonly value: DecimalString;
  readonly liquidationPrice: DecimalString | null;
  /** Of an isolated position, from its margin; of a cross one, the most its market allows. */
  readonly leverage: number;
}

const PPM = 1_000_000;

function leverageOf({ isolated, margin, entry_price: entry }: RawPosition, lots: bigint, highest: number): number {
  if (!isolated || margin <= 0n) return highest;
  // The margin has a little more than its share, for the fee: the nearest whole number is the one asked.
  return Math.max(1, Math.round(Number(lots * entry) / Number(margin)));
}

export function positionOf(raw: RawPosition, book: MarketBook): ArchPosition {
  const market = book.get(raw.market);
  if (market === undefined) throw new RangeError(`a position in no market: ${raw.symbol}`);
  const perCoin = market.lots_per_unit;
  const lots = raw.size < 0n ? -raw.size : raw.size;
  const coins = coinsOf(lots, perCoin);
  return {
    market: marketOf(raw.symbol),
    size: raw.size < 0n ? negateDecimal(coins) : coins,
    entryPrice: coinPrice(raw.entry_price, perCoin),
    value: usd(lots * raw.mark_price),
    liquidationPrice: raw.liquidation_price === null ? null : coinPrice(raw.liquidation_price, perCoin),
    leverage: leverageOf(raw, lots, Math.max(1, Math.floor(PPM / market.initial_margin_ppm))),
  };
}
