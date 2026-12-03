import { assetId, chainId, type AssetId, type ChainId } from '../ids/caip.ts';

/**
 * Holdings entered by hand (Fase 1b, ADR 0022): coins no network we read can show, Monero first
 * (its addresses are private by design). They live in one wallet of the workspace in the `manual`
 * namespace, as dated entries, so totals, coin pages and the value over time treat them like any
 * other wallet. Pure.
 */
export const MANUAL_NAMESPACE = 'manual';
/** The address of the workspace's single manual wallet. */
export const MANUAL_ADDRESS = 'entries';

/** Monero, CAIP-2 by its genesis block hash (as Bitcoin is). */
export const MONERO_MAINNET: ChainId = chainId('monero', '418015bb9ae982a1975da7d79277c270');
export const XMR: AssetId = assetId(MONERO_MAINNET, 'slip44', '128');

export interface ManualCoin {
  readonly assetId: AssetId;
  readonly chainId: ChainId;
  readonly chainName: string;
  readonly symbol: string;
  readonly name: string;
  readonly decimals: number;
}

/** Coins that can be entered by hand. */
export const MANUAL_COINS: readonly ManualCoin[] = [
  { assetId: XMR, chainId: MONERO_MAINNET, chainName: 'Monero', symbol: 'XMR', name: 'Monero', decimals: 12 },
];

export function manualCoin(asset: string): ManualCoin | undefined {
  return MANUAL_COINS.find((c) => c.assetId === asset);
}
