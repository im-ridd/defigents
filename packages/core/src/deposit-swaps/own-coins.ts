import { chainId, nativeAssetId, type AssetId } from '../ids/caip.ts';

const own = (namespace: string, reference: string, slip44: number): AssetId =>
  nativeAssetId(chainId(namespace, reference), slip44);

/**
 * The own coins of the networks that only the Swap page knows, or that are not EVM (docs/piani/fase-swap-4.md): the
 * network is part of the id. The bip122 ones are told by a block hash: the genesis, or the first of the fork.
 */
export const SWAP_OWN_COINS = {
  doge: own('bip122', '1a91e3dace36e2be3bf030a65679fe82', 3),
  bch: own('bip122', '000000000000000000651ef99cb9fcbe', 145),
  dash: own('bip122', '00000ffd590b1485b3caadc19b22e637', 5),
  zec: own('bip122', '00040fe8ec8471911baa1db1266ea15d', 133),
  ton: own('ton', '-239', 607),
  sui: own('sui', 'mainnet', 784),
  apt: own('aptos', '1', 637),
  /** Named by CIP-34: network 1, and the number of the main one. */
  ada: own('cip34', '1-764824073', 1815),
  near: own('near', 'mainnet', 397),
  strk: own('starknet', 'SN_MAIN', 9004),
  xrp: own('xrpl', '0', 144),
  xlm: own('stellar', 'pubnet', 148),
} as const satisfies Record<string, AssetId>;
