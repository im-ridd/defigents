import { InvalidIdentifierError } from '../errors.ts';

/**
 * CAIP identifiers (ADR 0003): chains (CAIP-2), accounts (CAIP-10) and assets (CAIP-19).
 * Branded strings: a value of these types has always been validated by a constructor below.
 */
export type ChainId = string & { readonly __brand: 'ChainId' };
export type AccountId = string & { readonly __brand: 'AccountId' };
export type AssetId = string & { readonly __brand: 'AssetId' };

const CHAIN_NAMESPACE = /^[-a-z0-9]{3,8}$/;
const CHAIN_REFERENCE = /^[-_a-zA-Z0-9]{1,32}$/;
const ACCOUNT_ADDRESS = /^[-.%a-zA-Z0-9]{1,128}$/;
const ASSET_NAMESPACE = /^[-a-z0-9]{3,8}$/;
const ASSET_REFERENCE = /^[-.%a-zA-Z0-9]{1,128}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

const EVM_NAMESPACE = 'eip155';

export interface ChainIdParts {
  namespace: string;
  reference: string;
}

export interface AccountIdParts {
  chainId: ChainId;
  address: string;
}

export interface AssetIdParts {
  chainId: ChainId;
  assetNamespace: string;
  assetReference: string;
}

function ensure(condition: boolean, message: string): void {
  if (!condition) throw new InvalidIdentifierError(message);
}

export function chainId(namespace: string, reference: string): ChainId {
  ensure(CHAIN_NAMESPACE.test(namespace), `namespace di chain non valido: "${namespace}"`);
  ensure(CHAIN_REFERENCE.test(reference), `reference di chain non valido: "${reference}"`);
  return `${namespace}:${reference}` as ChainId;
}

export function evmChainId(id: number): ChainId {
  ensure(Number.isSafeInteger(id) && id > 0, `chain id EVM non valido: ${id}`);
  return chainId(EVM_NAMESPACE, String(id));
}

export function parseChainId(value: string): ChainIdParts {
  const [namespace, reference, ...rest] = value.split(':');
  ensure(rest.length === 0 && namespace !== undefined && reference !== undefined, `chain id non valido: "${value}"`);
  chainId(namespace ?? '', reference ?? '');
  return { namespace: namespace ?? '', reference: reference ?? '' };
}

export function isEvmChain(id: ChainId): boolean {
  return parseChainId(id).namespace === EVM_NAMESPACE;
}

/** EVM addresses are stored lowercase: the checksum is recomputed only for display. */
function normalizeAddress(chain: ChainId, address: string): string {
  if (!isEvmChain(chain)) return address;
  ensure(EVM_ADDRESS.test(address), `indirizzo EVM non valido: "${address}"`);
  return address.toLowerCase();
}

export function accountId(chain: ChainId, address: string): AccountId {
  ensure(ACCOUNT_ADDRESS.test(address), `indirizzo non valido: "${address}"`);
  return `${chain}:${normalizeAddress(chain, address)}` as AccountId;
}

export function parseAccountId(value: string): AccountIdParts {
  const separator = value.lastIndexOf(':');
  ensure(separator > 0, `account id non valido: "${value}"`);
  const chain = value.slice(0, separator);
  parseChainId(chain);
  const address = value.slice(separator + 1);
  return { chainId: chain as ChainId, address: accountId(chain as ChainId, address).slice(separator + 1) };
}

export function assetId(chain: ChainId, assetNamespace: string, assetReference: string): AssetId {
  ensure(ASSET_NAMESPACE.test(assetNamespace), `namespace di asset non valido: "${assetNamespace}"`);
  ensure(ASSET_REFERENCE.test(assetReference), `reference di asset non valido: "${assetReference}"`);
  const reference = assetNamespace === 'erc20' ? normalizeAddress(chain, assetReference) : assetReference;
  return `${chain}/${assetNamespace}:${reference}` as AssetId;
}

/** Native coin of a chain, identified by its SLIP-44 coin type (ETH = 60). */
export function nativeAssetId(chain: ChainId, slip44CoinType: number): AssetId {
  ensure(
    Number.isSafeInteger(slip44CoinType) && slip44CoinType >= 0,
    `coin type SLIP-44 non valido: ${slip44CoinType}`,
  );
  return assetId(chain, 'slip44', String(slip44CoinType));
}

export function parseAssetId(value: string): AssetIdParts {
  const slash = value.indexOf('/');
  ensure(slash > 0, `asset id non valido: "${value}"`);
  const chain = value.slice(0, slash);
  parseChainId(chain);
  const [assetNamespace, assetReference, ...rest] = value.slice(slash + 1).split(':');
  ensure(
    rest.length === 0 && assetNamespace !== undefined && assetReference !== undefined,
    `asset id non valido: "${value}"`,
  );
  const normalized = assetId(chain as ChainId, assetNamespace ?? '', assetReference ?? '');
  return {
    chainId: chain as ChainId,
    assetNamespace: assetNamespace ?? '',
    assetReference: normalized.slice(normalized.lastIndexOf(':') + 1),
  };
}
