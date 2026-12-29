import {
  DOGECOIN_MAINNET,
  isValidBitcoinAddress,
  isValidDogecoinAddress,
  isValidLitecoinAddress,
} from '@defigents/bitcoin';
import {
  DEPOSIT_SWAP_COINS,
  normalizeTonAddress,
  parseAssetId,
  walletAddress,
  type AssetId,
  type ChainId,
  type DepositSwapCoin,
} from '@defigents/core';
import { isValidSolanaAddress } from '@defigents/solana';
import { isValidTronAddress } from '@defigents/tron';
import { keccak_256 } from '@noble/hashes/sha3';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';

/** As wallets show it: the other letters are of the test network, and the raw form is not taken by every service. */
const TON_SHOWN = /^[EU].{47}$/u;
const isTonAddress = (address: string): boolean =>
  TON_SHOWN.test(address) && normalizeTonAddress(address) !== undefined;

const chainOf = (asset: AssetId): ChainId => parseAssetId(asset).chainId;

/** Bitcoin, Litecoin and Dogecoin share a family but not their addresses: a coin sent to another network is lost. */
const CHECKS: ReadonlyMap<ChainId, (address: string) => boolean> = new Map([
  [chainOf(DEPOSIT_SWAP_COINS.btc.asset), isValidBitcoinAddress],
  [chainOf(DEPOSIT_SWAP_COINS.ltc.asset), isValidLitecoinAddress],
  [DOGECOIN_MAINNET, isValidDogecoinAddress],
  [chainOf(DEPOSIT_SWAP_COINS.sol.asset), isValidSolanaAddress],
  [chainOf(DEPOSIT_SWAP_COINS.usdtTron.asset), isValidTronAddress],
  ['ton:-239' as ChainId, isTonAddress],
]);

const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

/** Capitals and small letters of an EVM address spell a checksum (EIP-55): mixed the wrong way, it is a typo. */
function hasGoodChecksum(address: string): boolean {
  const digits = address.slice(2);
  const lower = digits.toLowerCase();
  if (digits === lower || digits === digits.toUpperCase()) return true;
  const hash = bytesToHex(keccak_256(utf8ToBytes(lower)));
  const spelled = Array.from(lower, (c, i) => (Number.parseInt(hash.charAt(i), 16) >= 8 ? c.toUpperCase() : c));
  return spelled.join('') === digits;
}

function isEvmAddress(address: string): boolean {
  try {
    walletAddress('eip155', address);
  } catch {
    return false;
  }
  return address.toLowerCase() !== ZERO_ADDRESS && hasGoodChecksum(address);
}

/** One TON address has several spellings, and a contract is known by ours. */
const plain = (address: string): string => normalizeTonAddress(address) ?? address.toLowerCase();

/** Whether it is the contract of one of the tokens: what is sent there is lost, and pasting one is an easy slip. */
function isTokenContract(address: string, coins: readonly Pick<DepositSwapCoin, 'asset'>[]): boolean {
  const pasted = plain(address);
  return coins.some(({ asset }) => {
    const { assetNamespace, assetReference } = parseAssetId(asset);
    return assetNamespace !== 'slip44' && assetReference.toLowerCase() === pasted;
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
