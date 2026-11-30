import { InvalidIdentifierError } from '../errors.ts';
import { accountId, parseChainId, type AccountId, type ChainId } from '../ids/caip.ts';

/**
 * A wallet is an address within a FAMILY of chains (ADR 0008), not a CAIP-10 account on one chain:
 * the same EVM address is the same wallet on Ethereum, Arbitrum, Base... The chains where it is
 * active are discovered and stored separately.
 *
 * `namespace` is the CAIP-2 namespace of the family (`eip155`, `solana`, `steem`, `hive`, `bip122`).
 * `address` is the address, the account name (Steem/Hive) or, for Bitcoin, an extended public key.
 */
export interface WalletAddress {
  readonly namespace: string;
  readonly address: string;
}

const NAMESPACE = /^[-a-z0-9]{3,8}$/;
const ADDRESS = /^[-.%a-zA-Z0-9]{1,128}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** Base58 (no 0, O, I, l), 32 to 44 characters: a Solana public key. */
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
/** Steem/Hive account names: 3-16 characters, lowercase letters, digits, dots and dashes. */
const GRAPHENE_ACCOUNT = /^[a-z][a-z0-9.-]{2,15}$/;

/** Family-specific rules: normalised address, or undefined when invalid. */
const FAMILY_RULES: Readonly<Record<string, (address: string) => string | undefined>> = {
  eip155: (a) => (EVM_ADDRESS.test(a) ? a.toLowerCase() : undefined),
  solana: (a) => (SOLANA_ADDRESS.test(a) ? a : undefined),
  steem: (a) => (GRAPHENE_ACCOUNT.test(a.toLowerCase()) ? a.toLowerCase() : undefined),
  hive: (a) => (GRAPHENE_ACCOUNT.test(a.toLowerCase()) ? a.toLowerCase() : undefined),
};

function ensure(condition: boolean, message: string): void {
  if (!condition) throw new InvalidIdentifierError(message);
}

export function walletAddress(namespace: string, address: string): WalletAddress {
  ensure(NAMESPACE.test(namespace), `famiglia di reti non valida: "${namespace}"`);
  const trimmed = address.trim().replace(/^@/, '');
  ensure(ADDRESS.test(trimmed), `indirizzo non valido: "${address}"`);
  const rule = FAMILY_RULES[namespace];
  if (!rule) return { namespace, address: trimmed };
  const normalized = rule(trimmed);
  ensure(normalized !== undefined, `indirizzo non valido per ${namespace}: "${address}"`);
  return { namespace, address: normalized ?? trimmed };
}

/** True when `chain` belongs to the wallet's family. */
export function walletCovers(wallet: WalletAddress, chain: ChainId): boolean {
  return parseChainId(chain).namespace === wallet.namespace;
}

/** CAIP-10 account of the wallet on one chain of its family. */
export function walletAccount(wallet: WalletAddress, chain: ChainId): AccountId {
  ensure(walletCovers(wallet, chain), `la chain ${chain} non appartiene alla famiglia ${wallet.namespace}`);
  return accountId(chain, wallet.address);
}
