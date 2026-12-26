import { decimal, type DecimalString } from '../decimal.ts';
import { HYPERLIQUID, perpAssetId } from '../smart-money/model.ts';
import { hyperliquidPriceRule, lotOfDecimals, PACIFICA, type Instrument } from './instrument.ts';
import type { OrderIntent, TradeFill, VenueFeatures } from './order.ts';

/** Shared test data of the trading domain. */

export const d = (value: string): DecimalString => decimal(value);

export const BTC = perpAssetId(HYPERLIQUID, 'BTC');
export const ETH = perpAssetId(HYPERLIQUID, 'ETH');

/** Hyperliquid's BTC perp: 5 size decimals, so prices have at most 1 decimal. */
export const BTC_PERP: Instrument = {
  venue: HYPERLIQUID,
  market: BTC,
  symbol: 'BTC',
  venueRef: '0',
  kind: 'perp',
  lot: lotOfDecimals(5),
  price: hyperliquidPriceRule('perp', 5),
  minNotional: d('10'),
  maxLeverage: 40,
};

export const SOL_PACIFICA: Instrument = {
  venue: PACIFICA,
  market: perpAssetId(PACIFICA, 'SOL'),
  symbol: 'SOL',
  venueRef: 'SOL',
  kind: 'perp',
  lot: d('0.01'),
  price: { kind: 'tick', tick: d('0.01') },
  minNotional: d('10'),
  maxLeverage: 20,
};

export const HYPERLIQUID_FEATURES: VenueFeatures = {
  postOnly: true,
  reduceOnly: true,
  triggers: true,
  trailing: { share: true },
  twap: true,
  clientIds: true,
  scheduledCancel: true,
  subAccounts: true,
  tradingKeys: true,
  testnet: true,
  stableIds: true,
  endsExits: true,
  provenLookup: true,
  sureStops: true,
  stopMovesPerHour: null,
  exactSizes: true,
};

export function limitBuy(size: string, price: string, overrides: Partial<OrderIntent> = {}): OrderIntent {
  return {
    venue: HYPERLIQUID,
    market: BTC,
    side: 'buy',
    size: d(size),
    type: { kind: 'limit', price: d(price), timeInForce: 'gtc' },
    reduceOnly: false,
    bot: null,
    ...overrides,
  };
}

let fillCount = 0;

export function fill(side: 'buy' | 'sell', size: string, price: string, fee = '0', market = BTC): TradeFill {
  fillCount += 1;
  return {
    id: `fill-${fillCount}`,
    market,
    side,
    size: d(size),
    price: d(price),
    fee: d(fee),
    at: new Date(Date.UTC(2026, 11, 15, 12, 0, fillCount)),
  };
}
