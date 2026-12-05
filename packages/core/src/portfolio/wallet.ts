import { InvalidIdentifierError } from '../errors.ts';
import { accountId, parseChainId, type AccountId, type ChainId } from '../ids/caip.ts';
import { normalizeTonAddress } from '../ids/ton-address.ts';

/**
 * A wallet is an address within a FAMILY of chains (ADR 0008), not a CAIP-10 account on one chain:
 * the same EVM address is the same wallet on Ethereum, Arbitrum, Base... The chains where it is
 * active are discovered and stored separately.
 *
 * `namespace` is the CAIP-2 namespace of the family (`eip155`, `solana`, `steem`, `hive`, `bip122`,
 * `tron`, `ton`, `cosmos`, `kaspa`).
 * `address` is the address, the account name (Steem/Hive) or, for Bitcoin, an extended public key.
 * The bip122 family holds Bitcoin, Litecoin and Dogecoin: the address tells the chain (ADR 0023, 0029).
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
/** Bitcoin base58 addresses: legacy (1...) and P2SH (3...). */
const BITCOIN_BASE58 = /^[13][1-9A-HJ-NP-Za-km-z]{24,33}$/;
/** Bitcoin bech32/bech32m addresses (bc1q... SegWit, bc1p... Taproot), case-insensitive. */
const BITCOIN_BECH32 = /^bc1[02-9ac-hj-np-z]{8,87}$/;
/** Extended public keys: xpub (legacy), ypub (nested SegWit), zpub (native SegWit). Private data. */
const BITCOIN_EXTENDED = /^[xyz]pub[1-9A-HJ-NP-Za-km-z]{107}$/;
/** Dogecoin base58 addresses (same bip122 family, ADR 0023): P2PKH (D...) and P2SH (A... or 9...). */
const DOGECOIN_BASE58 = /^[DA9][1-9A-HJ-NP-Za-km-z]{24,33}$/;
/** Litecoin (same bip122 family, ADR 0029): L... P2PKH, M... P2SH, ltc1... SegWit (lower case). */
const LITECOIN_BASE58 = /^[LM][1-9A-HJ-NP-Za-km-z]{25,33}$/;
const LITECOIN_BECH32 = /^ltc1[02-9ac-hj-np-z]{8,87}$/;
/** Litecoin account keys: Ltub (legacy and SegWit), Mtub (nested SegWit). Private data. */
const LITECOIN_EXTENDED = /^[LM]tub[1-9A-HJ-NP-Za-km-z]{107}$/;
/** Cosmos SDK accounts (ADR 0024): bech32 with the chain's prefix (cosmos1..., thor1...), lower case. */
const COSMOS_ADDRESS = /^[a-z]{2,10}1[02-9ac-hj-np-z]{38,58}$/;
/** Kaspa (ADR 0025): stored without the `kaspa:` prefix, lower case; `q` keys, `p` scripts. */
const KASPA_PAYLOAD = /^[qp][02-9ac-hj-np-z]{60,70}$/;
/** Kaspa account keys (`kpub`, or `xpub` from some wallets), kept as they are. Private data. */
const KASPA_EXTENDED = /^[kx]pub[1-9A-HJ-NP-Za-km-z]{107}$/;
/** An exchange account (ADR 0027): `<exchange>-<account id>`, made by the app, never typed. */
const CEX_ADDRESS = /^(htx|binance|bybit|okx)-[0-9a-f]{32}$/;
/** Tron: base58check, "T" plus 33 characters (CAIP-10 tron namespace). */
const TRON_ADDRESS = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;

/** Checksums need hashing and live in the family packages; here only the shape is checked. */
function bitcoin(address: string): string | undefined {
  const lower = address.toLowerCase();
  if (BITCOIN_BECH32.test(lower) || LITECOIN_BECH32.test(lower)) return lower;
  const base58 = BITCOIN_BASE58.test(address) || DOGECOIN_BASE58.test(address) || LITECOIN_BASE58.test(address);
  const key = BITCOIN_EXTENDED.test(address) || LITECOIN_EXTENDED.test(address);
  return base58 || key ? address : undefined;
}

/** Family-specific rules: normalised address, or undefined when invalid. */
const FAMILY_RULES: Readonly<Record<string, (address: string) => string | undefined>> = {
  eip155: (a) => (EVM_ADDRESS.test(a) ? a.toLowerCase() : undefined),
  solana: (a) => (SOLANA_ADDRESS.test(a) ? a : undefined),
  steem: (a) => (GRAPHENE_ACCOUNT.test(a.toLowerCase()) ? a.toLowerCase() : undefined),
  hive: (a) => (GRAPHENE_ACCOUNT.test(a.toLowerCase()) ? a.toLowerCase() : undefined),
  bip122: bitcoin,
  tron: (a) => (TRON_ADDRESS.test(a) ? a : undefined),
  ton: normalizeTonAddress,
  kaspa: (a) => {
    if (KASPA_EXTENDED.test(a)) return a;
    const payload = a.toLowerCase().replace(/^kaspa:/, '');
    return KASPA_PAYLOAD.test(payload) ? payload : undefined;
  },
  cex: (a) => (CEX_ADDRESS.test(a) ? a : undefined),
  cosmos: (a) => (COSMOS_ADDRESS.test(a.toLowerCase()) ? a.toLowerCase() : undefined),
};

function ensure(condition: boolean, message: string): void {
  if (!condition) throw new InvalidIdentifierError(message);
}

export function walletAddress(namespace: string, address: string): WalletAddress {
  ensure(NAMESPACE.test(namespace), `famiglia di reti non valida: "${namespace}"`);
  const trimmed = address.trim().replace(/^@/, '');
  const rule = FAMILY_RULES[namespace];
  // Family rules run first: they may turn other encodings (e.g. TON base64url) into a CAIP-safe form.
  const normalized = rule ? rule(trimmed) : trimmed;
  ensure(normalized !== undefined, `indirizzo non valido per ${namespace}: "${address}"`);
  ensure(ADDRESS.test(normalized ?? ''), `indirizzo non valido: "${address}"`);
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
