import { assetId, chainId, nativeAssetId, normalizeTonAddress, type AssetId, type ChainId } from '@defigents/core';

/**
 * TON mainnet (ADR 0011). TON has no CAIP namespace: `ton:-239` uses the global id of the mainnet,
 * the same one TON Connect uses. TON is SLIP-44 607 (9 decimals); jettons are `jetton:<master>`
 * with the master address in the normalised form `<workchain>.<hex>`.
 */
export const TON_MAINNET: ChainId = chainId('ton', '-239');
export const TON: AssetId = nativeAssetId(TON_MAINNET, 607);
export const TON_DECIMALS = 9;

export const TONAPI_URL = 'https://tonapi.io';

/** Jetton asset id from a master address in any form; undefined when the address is invalid. */
export function jettonToken(master: string): AssetId | undefined {
  const normalized = normalizeTonAddress(master);
  return normalized === undefined ? undefined : assetId(TON_MAINNET, 'jetton', normalized);
}

/** Raw form `<workchain>:<hex>` accepted by TON APIs, from the stored `<workchain>.<hex>`. */
export function tonRawAddress(normalized: string): string {
  return normalized.replace('.', ':');
}
