import { normalizeTonAddress } from '@defigents/core';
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
