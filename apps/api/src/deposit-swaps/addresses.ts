import { isValidBitcoinAddress, isValidLitecoinAddress } from '@defigents/bitcoin';
import { DEPOSIT_SWAP_COINS, parseAssetId, walletAddress, type AssetId, type ChainId } from '@defigents/core';
import { isValidSolanaAddress } from '@defigents/solana';
import { isValidTronAddress } from '@defigents/tron';
import { keccak_256 } from '@noble/hashes/sha3';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';

const chainOf = (asset: AssetId): ChainId => parseAssetId(asset).chainId;

/** Bitcoin and Litecoin share a family but not their addresses: a coin sent to the other network is lost. */
const CHECKS: ReadonlyMap<ChainId, (address: string) => boolean> = new Map([
  [chainOf(DEPOSIT_SWAP_COINS.btc.asset), isValidBitcoinAddress],
  [chainOf(DEPOSIT_SWAP_COINS.ltc.asset), isValidLitecoinAddress],
  [chainOf(DEPOSIT_SWAP_COINS.sol.asset), isValidSolanaAddress],
  [chainOf(DEPOSIT_SWAP_COINS.usdtTron.asset), isValidTronAddress],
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

/** The contracts of the tokens themselves: what is sent there is lost, and pasting one is an easy slip. */
const TOKEN_CONTRACTS: ReadonlySet<string> = new Set(
  Object.values(DEPOSIT_SWAP_COINS).flatMap(({ asset }) => {
    const { assetNamespace, assetReference } = parseAssetId(asset);
    return assetNamespace === 'slip44' ? [] : [assetReference.toLowerCase()];
  }),
);

/** Whether `address` can receive `asset` on its own network; false for a network we do not know. */
export function canReceive(asset: AssetId, address: string): boolean {
  if (TOKEN_CONTRACTS.has(address.toLowerCase())) return false;
  const chain = chainOf(asset);
  const check = CHECKS.get(chain);
  if (check !== undefined) return check(address);
  return chain.startsWith('eip155:') && isEvmAddress(address);
}
