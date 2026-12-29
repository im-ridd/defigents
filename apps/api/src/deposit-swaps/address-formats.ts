import { normalizeTonAddress } from '@defigents/core';
import { keccak_256 } from '@noble/hashes/sha3';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { bech32 } from '@scure/base';

/** How the addresses of the networks without a package of their own are written (docs/piani/fase-swap-4.md). */

/** As wallets show it: the other letters are of the test network, and the raw form is not taken by every service. */
const TON_SHOWN = /^[EU].{47}$/u;
export const isTonAddress = (address: string): boolean =>
  TON_SHOWN.test(address) && normalizeTonAddress(address) !== undefined;

/** Sui and Aptos write them alike, without a checksum: a typo, or one network for the other, cannot be seen. */
const MOVE_ACCOUNT = /^0x[0-9a-f]{64}$/iu;
/** The first ones belong to the network itself. */
const MOVE_RESERVED = /^0x0{62}/u;
export const isMoveAddress = (address: string): boolean => MOVE_ACCOUNT.test(address) && !MOVE_RESERVED.test(address);

const CARDANO_PREFIX = 'addr';
const CARDANO_MAX = 110;
/** In front of an address: its kind in the first half, the main network in the second (CIP-19). */
const CARDANO_MAIN = 1;
/** Bytes of each kind: who is paid and who stakes, or only who is paid. */
const CARDANO_BYTES: ReadonlyMap<number, number> = new Map([
  [0, 57],
  [1, 57],
  [2, 57],
  [3, 57],
  [6, 29],
  [7, 29],
]);

/** `addr1…`: the old forms of before 2020 are not taken by the swap services, and `stake1…` receives nothing. */
export function isCardanoAddress(address: string): boolean {
  try {
    const { prefix, words } = bech32.decode(address as `${string}1${string}`, CARDANO_MAX);
    const bytes = bech32.fromWords(words);
    const header = bytes[0] ?? 0;
    return (
      prefix === CARDANO_PREFIX && (header & 15) === CARDANO_MAIN && CARDANO_BYTES.get(header >> 4) === bytes.length
    );
  } catch {
    return false;
  }
}

/**
 * Whether the capitals of an address in hexadecimal are the ones its hash asks for: mixed the wrong way, it is a typo.
 * All small or all capital letters say nothing, and are taken.
 */
export function hasGoodCapitals(digits: string, hashOf: (lower: string) => Uint8Array): boolean {
  const lower = digits.toLowerCase();
  if (digits === lower || digits === digits.toUpperCase()) return true;
  const hash = bytesToHex(hashOf(lower));
  const spelled = Array.from(lower, (c, i) => (Number.parseInt(hash.charAt(i), 16) >= 8 ? c.toUpperCase() : c));
  return spelled.join('') === digits;
}

/**
 * A name (`alice.near`, `alice.tg`), or the 64 digits of an account that has none. The service also takes the address
 * of an EVM wallet, which on NEAR most wallets cannot open: it would be a slip.
 */
const NEAR_NAME = /^(?:[a-z\d]+(?:[-_][a-z\d]+)*\.)+(?:near|tg)$/u;
const NEAR_LONGEST = 64;
const NEAR_NAMELESS = /^[\da-f]{64}$/u;
export const isNearAddress = (address: string): boolean =>
  NEAR_NAMELESS.test(address) || (address.length <= NEAR_LONGEST && NEAR_NAME.test(address));

/**
 * All 64 digits, and less than 2^251: the service takes any number, also an EVM address or zero, and what is sent
 * there is lost.
 */
const STARKNET_ACCOUNT = /^0x0[0-7][\da-f]{62}$/iu;
/** No account starts with so many zeros: it is a number, or a shorter address filled up. */
const STARKNET_RESERVED = /^0x0{16}/u;
export function isStarknetAddress(address: string): boolean {
  if (!STARKNET_ACCOUNT.test(address) || STARKNET_RESERVED.test(address)) return false;
  return hasGoodCapitals(address.slice(2), (lower) => {
    const short = lower.replace(/^0+/u, '');
    return keccak_256(hexToBytes(short.length % 2 === 0 ? short : `0${short}`));
  });
}
