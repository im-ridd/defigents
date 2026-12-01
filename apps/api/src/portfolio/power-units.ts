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
