import type { WalletFamily } from '@defigents/api-contract';
import { isValidBip122Wallet } from '@defigents/bitcoin';
import { isValidCosmosAddress } from '@defigents/cosmos';
import { isValidKaspaAddress, isValidKaspaExtendedKey } from '@defigents/kaspa';
import { InvalidIdentifierError, walletAddress } from '@defigents/core';
import { isValidSolanaAddress } from '@defigents/solana';
import { isValidTronAddress } from '@defigents/tron';

export interface WalletCandidate {
  family: WalletFamily;
  address: string;
  /** The name it was resolved from (ENS, SNS, TON DNS), null for a pasted address. */
  name: string | null;
}

const FAMILIES: readonly WalletFamily[] = [
  'eip155',
  'bip122',
  'tron',
  'solana',
  'ton',
  'cosmos',
  'kaspa',
  'steem',
  'hive',
];

/** Families whose accounts are names: the same name may exist on one chain, both or neither. */
export const NAMED_ACCOUNT_FAMILIES: ReadonlySet<WalletFamily> = new Set(['steem', 'hive']);

/**
 * Name services whose names would otherwise pass for Steem/Hive account names (`vitalik.eth` is
 * a valid Steem name). Their names are recognised and, until they are resolved (not yet),
 * refused with a clear message instead of being taken for a Steem or Hive account.
 */
const NAME_SERVICES: readonly { suffix: string; service: string }[] = [
  { suffix: '.eth', service: 'ENS' },
  { suffix: '.sol', service: 'Solana Name Service' },
  { suffix: '.ton', service: 'TON DNS' },
  { suffix: '.bnb', service: 'SPACE ID' },
  { suffix: '.arb', service: 'SPACE ID' },
  { suffix: '.crypto', service: 'Unstoppable Domains' },
  { suffix: '.nft', service: 'Unstoppable Domains' },
  { suffix: '.x', service: 'Unstoppable Domains' },
  { suffix: '.wallet', service: 'Unstoppable Domains' },
  { suffix: '.btc', service: 'Bitcoin Name System' },
  { suffix: '.lens', service: 'Lens' },
];

/** The name service a pasted name belongs to, if any. */
export function nameServiceOf(text: string): string | undefined {
  const name = text.trim().toLowerCase();
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(name)) return undefined;
  return NAME_SERVICES.find((entry) => name.endsWith(entry.suffix))?.service;
}

/**
 * Checks the shape cannot do: checksums (Bitcoin, Litecoin, Dogecoin, Tron, Cosmos, Kaspa) and the 32-byte key of Solana. Without
 * them a Bitcoin or Tron address would also look like a Solana one (all base58).
 */
const CHECKSUMS: Readonly<Partial<Record<WalletFamily, (address: string) => boolean>>> = {
  bip122: isValidBip122Wallet,
  tron: isValidTronAddress,
  solana: isValidSolanaAddress,
  cosmos: isValidCosmosAddress,
  kaspa: (address) => isValidKaspaAddress(address) || isValidKaspaExtendedKey(address),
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
  if (nameServiceOf(text) !== undefined) return [];
  return FAMILIES.flatMap((family) => {
    const address = normalized(family, text.trim());
    return address === undefined ? [] : [{ family, address, name: null }];
  });
}

/**
 * Steem/Hive accounts with the very text of a name-service name (`jacopo.eth` is a valid account
 * name too): offered next to the resolved address, only where the account exists.
 */
export function accountNameCandidates(text: string): WalletCandidate[] {
  return [...NAMED_ACCOUNT_FAMILIES].flatMap((family) => {
    const address = normalized(family, text.trim().toLowerCase());
    return address === undefined ? [] : [{ family, address, name: null }];
  });
}

/** The candidate for an address a name resolved to, or undefined if it is not valid for that family. */
export function resolvedCandidate(namespace: string, address: string, name: string): WalletCandidate | undefined {
  const family = FAMILIES.find((f) => f === namespace);
  if (family === undefined) return undefined;
  const stored = normalized(family, address);
  return stored === undefined ? undefined : { family, address: stored, name };
}
