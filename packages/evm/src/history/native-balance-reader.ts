import type { AssetId, ChainId, NativeBalanceReader, WalletAddress } from '@defigents/core';
import { jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { findEvmChain } from '../chains.ts';
import type { RpcUrlResolver } from '../rpc.ts';

const Hex = z.string().regex(/^0x[0-9a-fA-F]+$/);
const BlockSchema = z.object({ timestamp: Hex });

export interface EvmNativeBalanceReaderOptions {
  /** Adapter id, e.g. `alchemy-balance-at`. */
  readonly id: string;
  readonly http: HttpClient;
  /** Archive RPC endpoint of a chain; chains without one are not supported. */
  readonly url: RpcUrlResolver;
}

/** Native balance at any past block and block times, from an archive EVM RPC (block 4d). */
export class EvmNativeBalanceReader implements NativeBalanceReader {
  readonly id: string;
  readonly #options: EvmNativeBalanceReaderOptions;

  constructor(options: EvmNativeBalanceReaderOptions) {
    this.id = options.id;
    this.#options = options;
  }

  supportsChain(chain: ChainId): boolean {
    const evm = findEvmChain(chain);
    return evm !== undefined && this.#options.url(evm) !== undefined;
  }

  nativeAsset(chain: ChainId): AssetId {
    const evm = findEvmChain(chain);
    if (!evm) throw new ProviderError(this.#options.http.service, 'rejected', `${this.id}: chain not supported`);
    return evm.nativeAsset;
  }

  async balanceAt(wallet: WalletAddress, chain: ChainId, block: bigint): Promise<bigint> {
    const raw = await jsonRpc(this.#options.http, this.#url(chain), 'eth_getBalance', [
      wallet.address,
      `0x${block.toString(16)}`,
    ]);
    const parsed = Hex.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'eth_getBalance');
    return BigInt(parsed.data);
  }

  async blockTime(chain: ChainId, block: bigint): Promise<Date> {
    const raw = await jsonRpc(this.#options.http, this.#url(chain), 'eth_getBlockByNumber', [
      `0x${block.toString(16)}`,
      false,
    ]);
    const parsed = BlockSchema.safeParse(raw);
    if (!parsed.success)
      throw new ProviderError(this.#options.http.service, 'invalid-response', 'eth_getBlockByNumber');
    return new Date(Number(BigInt(parsed.data.timestamp)) * 1000);
  }

  #url(chain: ChainId): string {
    const evm = findEvmChain(chain);
    const url = evm ? this.#options.url(evm) : undefined;
    if (!url) throw new ProviderError(this.#options.http.service, 'rejected', `${this.id}: chain not supported`);
    return url;
  }
}
