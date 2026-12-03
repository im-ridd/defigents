import { divideDecimals, roundDecimal, valueOf, type Amount, type DecimalString } from '@defigents/core';

/**
 * Steem/Hive Power is stored and valued in exact VESTS (Fase 3, block 3a), but people read it in
 * STEEM/HIVE: the portfolio shows it in the native coin at the current ratio (display only).
 */
export interface DisplayUnit {
  /** The native coin the power is shown in. */
  readonly nativeAssetId: string;
  readonly symbol: string;
}

export const POWER_UNITS: ReadonlyMap<string, DisplayUnit> = new Map([
  [
    'steem:00000000000000000000000000000000/nai:000000037',
    { nativeAssetId: 'steem:00000000000000000000000000000000/slip44:135', symbol: 'SP' },
  ],
  [
    'hive:beeab0de000000000000000000000000/nai:000000037',
    { nativeAssetId: 'hive:beeab0de000000000000000000000000/slip44:3054', symbol: 'HP' },
  ],
]);

/** Decimals of Power shown in SP/HP, as the chains print it. */
const UNIT_DECIMALS = 3;

/**
 * Steem/Hive Power in SP/HP at today's ratio (price of VESTS over price of the coin), display
 * only; undefined for other assets, or while one of the two prices is unknown.
 */
export function inPowerUnit(
  assetId: string,
  raw: Amount,
  prices: ReadonlyMap<string, DecimalString>,
): { symbol: string; amount: DecimalString } | undefined {
  const unit = POWER_UNITS.get(assetId);
  const power = prices.get(assetId);
  const native = unit ? prices.get(unit.nativeAssetId) : undefined;
  const perUnit = power !== undefined && native !== undefined ? divideDecimals(power, native, 18) : undefined;
  if (!unit || perUnit === undefined) return undefined;
  return { symbol: unit.symbol, amount: roundDecimal(valueOf(raw, perUnit), UNIT_DECIMALS) };
}

/** The assets whose prices `inPowerUnit` needs for these assets: each Power and its coin. */
export function powerPriceIds(assetIds: Iterable<string>): string[] {
  return [...new Set(assetIds)].flatMap((id) => {
    const unit = POWER_UNITS.get(id);
    return unit ? [id, unit.nativeAssetId] : [];
  });
}
