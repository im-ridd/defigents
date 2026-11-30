import { base58 } from '@scure/base';

/** Solana addresses have no checksum: a valid one is base58 that decodes to exactly 32 bytes. */
export function isValidSolanaAddress(text: string): boolean {
  try {
    return base58.decode(text).length === 32;
  } catch {
    return false;
  }
}
