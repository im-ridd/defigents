import { assetId, chainId, nativeAssetId, type AssetId, type ChainId } from '@defigents/core';

/** Solana mainnet (CAIP-2: genesis hash prefix) and its native coin, SOL (SLIP-44 501). */
export const SOLANA_MAINNET: ChainId = chainId('solana', '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
export const SOL: AssetId = nativeAssetId(SOLANA_MAINNET, 501);
export const SOL_DECIMALS = 9;

/** SPL token programs: classic and Token-2022. A wallet can hold tokens of both. */
export const TOKEN_PROGRAMS = [
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
] as const;

/** Addresses some providers use to mean "native SOL" (the system program). */
const NATIVE_ALIASES = new Set(['11111111111111111111111111111111']);

/** CAIP-19 id of an SPL token: `solana:<genesis>/token:<mint>`. */
export function splToken(mint: string): AssetId {
  return assetId(SOLANA_MAINNET, 'token', mint);
}

export function isSolanaNativeAlias(address: string): boolean {
  return NATIVE_ALIASES.has(address);
}

export const SOLANA_PUBLIC_RPC = 'https://api.mainnet-beta.solana.com';

export function heliusRpcUrl(apiKey: string): string {
  return `https://mainnet.helius-rpc.com/?api-key=${encodeURIComponent(apiKey)}`;
}
