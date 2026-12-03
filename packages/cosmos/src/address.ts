import { sha256 } from '@noble/hashes/sha2';
import { bech32 } from '@scure/base';
import { COSMOS_CHAINS, type CosmosChain } from './chain.ts';

/** Account addresses: 20 bytes (keys); module and contract accounts may have 32. */
const ADDRESS_LENGTHS: ReadonlySet<number> = new Set([20, 32]);

function decode(text: string): { prefix: string; bytes: Uint8Array } | undefined {
  try {
    const decoded = bech32.decode(text.toLowerCase() as `${string}1${string}`);
    return { prefix: decoded.prefix, bytes: bech32.fromWords(decoded.words) };
  } catch {
    return undefined;
  }
}

/** The chain of an address, from its prefix; undefined when the prefix is not one of ours. */
export function cosmosChainOf(address: string): CosmosChain | undefined {
  const prefix = address.toLowerCase().split('1')[0];
  return COSMOS_CHAINS.find((c) => c.prefix === prefix);
}

/** True when `text` is an account of one of our Cosmos chains with a valid checksum. */
export function isValidCosmosAddress(text: string): boolean {
  const decoded = decode(text);
  return (
    decoded !== undefined &&
    COSMOS_CHAINS.some((c) => c.prefix === decoded.prefix) &&
    ADDRESS_LENGTHS.has(decoded.bytes.length)
  );
}

/** Address of an SDK module account (`bonded_tokens_pool`, `distribution`...): the first 20 bytes of its name's hash. */
export function moduleAddress(chain: CosmosChain, module: string): string {
  const bytes = sha256(new TextEncoder().encode(module)).slice(0, 20);
  return bech32.encode(chain.prefix, bech32.toWords(bytes));
}
