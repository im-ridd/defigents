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

function ensure(condition: boolean, message: string): void {
  if (!condition) throw new InvalidIdentifierError(message);
}

export function walletAddress(namespace: string, address: string): WalletAddress {
  ensure(NAMESPACE.test(namespace), `famiglia di reti non valida: "${namespace}"`);
  const trimmed = address.trim();
  ensure(ADDRESS.test(trimmed), `indirizzo non valido: "${address}"`);
  if (namespace !== 'eip155') return { namespace, address: trimmed };
  ensure(EVM_ADDRESS.test(trimmed), `indirizzo EVM non valido: "${address}"`);
  return { namespace, address: trimmed.toLowerCase() };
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
