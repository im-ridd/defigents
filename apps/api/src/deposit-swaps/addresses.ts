import { isValidBitcoinAddress, isValidLitecoinAddress } from '@defigents/bitcoin';
import { DEPOSIT_SWAP_COINS, parseAssetId, walletAddress, type AssetId, type ChainId } from '@defigents/core';
import { isValidSolanaAddress } from '@defigents/solana';
import { isValidTronAddress } from '@defigents/tron';

const chainOf = (asset: AssetId): ChainId => parseAssetId(asset).chainId;

/** Bitcoin and Litecoin share a family but not their addresses: a coin sent to the other network is lost. */
const CHECKS: ReadonlyMap<ChainId, (address: string) => boolean> = new Map([
  [chainOf(DEPOSIT_SWAP_COINS.btc.asset), isValidBitcoinAddress],
  [chainOf(DEPOSIT_SWAP_COINS.ltc.asset), isValidLitecoinAddress],
  [chainOf(DEPOSIT_SWAP_COINS.sol.asset), isValidSolanaAddress],
  [chainOf(DEPOSIT_SWAP_COINS.usdtTron.asset), isValidTronAddress],
]);

function isEvmAddress(address: string): boolean {
  try {
    walletAddress('eip155', address);
    return true;
  } catch {
    return false;
  }
}

/** Whether `address` can receive `asset` on its own network; false for a network we do not know. */
export function canReceive(asset: AssetId, address: string): boolean {
  const chain = chainOf(asset);
  const check = CHECKS.get(chain);
  if (check !== undefined) return check(address);
  return chain.startsWith('eip155:') && isEvmAddress(address);
}
