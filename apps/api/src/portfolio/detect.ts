import type { WalletFamily } from '@defigents/api-contract';
import { isValidBitcoinWallet } from '@defigents/bitcoin';
import { InvalidIdentifierError, walletAddress } from '@defigents/core';
import { isValidSolanaAddress } from '@defigents/solana';
import { isValidTronAddress } from '@defigents/tron';

export interface WalletCandidate {
  family: WalletFamily;
  address: string;
}

const FAMILIES: readonly WalletFamily[] = ['eip155', 'bip122', 'tron', 'solana', 'ton', 'steem', 'hive'];

/**
 * Checks the shape cannot do: checksums (Bitcoin, Tron) and the 32-byte key of Solana. Without
 * them a Bitcoin or Tron address would also look like a Solana one (all base58).
 */
const CHECKSUMS: Readonly<Partial<Record<WalletFamily, (address: string) => boolean>>> = {
  bip122: isValidBitcoinWallet,
  tron: isValidTronAddress,
  solana: isValidSolanaAddress,
};

function normalized(family: WalletFamily, text: string): string | undefined {
  try {
    const wallet = walletAddress(family, text);
    const check = CHECKSUMS[family];
    return check === undefined || check(wallet.address) ? wallet.address : undefined;
  } catch (error) {
    if (error instanceof InvalidIdentifierError) return undefined;
    throw error;
  }
}

/**
 * Families a pasted address can belong to, with the address as it will be stored. Usually one;
 * Steem and Hive share the account name format, so a name gives both and the user chooses.
 */
export function detectWalletFamilies(text: string): WalletCandidate[] {
  return FAMILIES.flatMap((family) => {
    const address = normalized(family, text.trim());
    return address === undefined ? [] : [{ family, address }];
  });
}
