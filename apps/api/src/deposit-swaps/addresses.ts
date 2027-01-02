import {
  isValidBitcoinAddress,
  isValidBitcoinCashAddress,
  isValidDashAddress,
  isValidDogecoinAddress,
  isValidLitecoinAddress,
  isValidZcashAddress,
} from '@defigents/bitcoin';
import {
  DEPOSIT_SWAP_COINS,
  normalizeTonAddress,
  parseAssetId,
  SWAP_OWN_COINS,
  walletAddress,
  type AssetId,
  type ChainId,
  type DepositSwapCoin,
} from '@defigents/core';
import { isValidCosmosAddress } from '@defigents/cosmos';
import { isValidSolanaAddress } from '@defigents/solana';
import { isValidTronAddress } from '@defigents/tron';
import { keccak_256 } from '@noble/hashes/sha3';
import { utf8ToBytes } from '@noble/hashes/utils';
import {
  hasGoodCapitals,
  isCardanoAddress,
  isMoveAddress,
  isNearAddress,
  isStarknetAddress,
  isStellarAddress,
  isTonAddress,
  isXrpAddress,
} from './address-formats.ts';

const chainOf = (asset: AssetId): ChainId => parseAssetId(asset).chainId;

/** Bitcoin and the networks made after it share a family but not their addresses: a coin sent to another network is lost. */
const CHECKS: ReadonlyMap<ChainId, (address: string) => boolean> = new Map([
  [chainOf(DEPOSIT_SWAP_COINS.btc.asset), isValidBitcoinAddress],
  [chainOf(DEPOSIT_SWAP_COINS.ltc.asset), isValidLitecoinAddress],
  [chainOf(SWAP_OWN_COINS.doge), isValidDogecoinAddress],
  [chainOf(SWAP_OWN_COINS.bch), isValidBitcoinCashAddress],
  [chainOf(SWAP_OWN_COINS.dash), isValidDashAddress],
  [chainOf(SWAP_OWN_COINS.zec), isValidZcashAddress],
  [chainOf(DEPOSIT_SWAP_COINS.sol.asset), isValidSolanaAddress],
  [chainOf(DEPOSIT_SWAP_COINS.usdtTron.asset), isValidTronAddress],
  [chainOf(SWAP_OWN_COINS.ton), isTonAddress],
  [chainOf(SWAP_OWN_COINS.sui), isMoveAddress],
  [chainOf(SWAP_OWN_COINS.apt), isMoveAddress],
  [chainOf(SWAP_OWN_COINS.ada), isCardanoAddress],
  [chainOf(SWAP_OWN_COINS.near), isNearAddress],
  [chainOf(SWAP_OWN_COINS.strk), isStarknetAddress],
  [chainOf(SWAP_OWN_COINS.xrp), isXrpAddress],
  [chainOf(SWAP_OWN_COINS.xlm), isStellarAddress],
]);

const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

/** The capitals of an EVM address are a checksum (EIP-55). */
function isEvmAddress(address: string): boolean {
  try {
    walletAddress('eip155', address);
  } catch {
    return false;
  }
  return (
    address.toLowerCase() !== ZERO_ADDRESS &&
    hasGoodCapitals(address.slice(2), (lower) => keccak_256(utf8ToBytes(lower)))
  );
}

const THORCHAIN_WALLET = /^thor1[02-9ac-hj-np-z]{38}$/u;
/** Whether it is an account of THORChain that somebody has the key of: those of its contracts are longer. */
export const isThorchainWallet = (address: string): boolean =>
  THORCHAIN_WALLET.test(address) && isValidCosmosAddress(address);

/** One TON address has several spellings, and a contract is known by ours. */
const plain = (address: string): string => normalizeTonAddress(address) ?? address.toLowerCase();

/** Whether it is the contract of one of the tokens: what is sent there is lost, and pasting one is an easy slip. */
function isTokenContract(address: string, coins: readonly Pick<DepositSwapCoin, 'asset'>[]): boolean {
  const pasted = plain(address);
  return coins.some(({ asset }) => {
    const { assetNamespace, assetReference } = parseAssetId(asset);
    // On Sui a coin is named after its contract, and then more.
    const [contract = ''] = decodeURIComponent(assetReference).split('::');
    return assetNamespace !== 'slip44' && contract.toLowerCase() === pasted;
  });
}

/**
 * Whether `address` can receive `asset` on its own network; false for a network we do not know, and for the
 * contract of any of the `coins`.
 */
export function canReceive(asset: AssetId, address: string, coins: readonly Pick<DepositSwapCoin, 'asset'>[]): boolean {
  if (isTokenContract(address, coins)) return false;
  const chain = chainOf(asset);
  const check = CHECKS.get(chain);
  if (check !== undefined) return check(address);
  return chain.startsWith('eip155:') && isEvmAddress(address);
}
