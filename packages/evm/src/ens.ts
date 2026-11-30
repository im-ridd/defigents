import type { NameResolver } from '@defigents/core';
import { jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { decodeFunctionResult, encodeFunctionData, parseAbi, zeroAddress, type Hex } from 'viem';
import { namehash, normalize } from 'viem/ens';
import { z } from 'zod';

/** ENS registry on Ethereum mainnet (same address since 2020). */
export const ENS_REGISTRY: Hex = '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e';

const REGISTRY_ABI = parseAbi(['function resolver(bytes32 node) view returns (address)']);
const RESOLVER_ABI = parseAbi(['function addr(bytes32 node) view returns (address)']);
const HexData = z.string().regex(/^0x[0-9a-fA-F]*$/);

export interface EnsResolverOptions {
  readonly id: string;
  readonly http: HttpClient;
  /** Ethereum mainnet JSON-RPC endpoint. */
  readonly url: string;
}

/** ENSIP-15 normalised name, or `undefined` when the name is not a valid ENS name. */
function normalized(name: string): string | undefined {
  try {
    return normalize(name.trim());
  } catch {
    return undefined;
  }
}

/**
 * `.eth` names to their Ethereum address, read on-chain (ADR 0016): the registry gives the
 * name's resolver, the resolver gives the address. Names served off-chain (CCIP-read) are not
 * followed: their resolver reverts and the name counts as unresolved.
 */
export class EnsResolver implements NameResolver {
  readonly id: string;
  readonly namespace = 'eip155';
  readonly #options: EnsResolverOptions;

  constructor(options: EnsResolverOptions) {
    this.id = options.id;
    this.#options = options;
  }

  supportsName(name: string): boolean {
    return name.trim().toLowerCase().endsWith('.eth');
  }

  async resolve(name: string): Promise<string | undefined> {
    const ensName = normalized(name);
    if (ensName === undefined) return undefined;
    const node = namehash(ensName);
    const resolver = await this.#address(
      ENS_REGISTRY,
      encodeFunctionData({ abi: REGISTRY_ABI, functionName: 'resolver', args: [node] }),
      (data) => decodeFunctionResult({ abi: REGISTRY_ABI, functionName: 'resolver', data }),
    );
    if (resolver === undefined || resolver === zeroAddress) return undefined;
    const address = await this.#address(
      resolver,
      encodeFunctionData({ abi: RESOLVER_ABI, functionName: 'addr', args: [node] }),
      (data) => decodeFunctionResult({ abi: RESOLVER_ABI, functionName: 'addr', data }),
    );
    return address === undefined || address === zeroAddress ? undefined : address.toLowerCase();
  }

  /** One eth_call returning an address; `undefined` when the contract refuses the call. */
  async #address(to: Hex, data: Hex, decode: (data: Hex) => Hex): Promise<Hex | undefined> {
    const { http, url } = this.#options;
    let raw: unknown;
    try {
      raw = await jsonRpc(http, url, 'eth_call', [{ to, data }, 'latest']);
    } catch (error) {
      if (error instanceof ProviderError && error.kind === 'rejected') return undefined;
      throw error;
    }
    const parsed = HexData.safeParse(raw);
    if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'eth_call without data');
    if (parsed.data === '0x') return undefined;
    try {
      return decode(parsed.data as Hex);
    } catch (error) {
      throw new ProviderError(http.service, 'invalid-response', 'ENS answer not decodable', { cause: error });
    }
  }
}
