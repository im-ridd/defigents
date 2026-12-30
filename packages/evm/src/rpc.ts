import type { ChainId } from '@defigents/core';
import { jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from 'viem';
import { z } from 'zod';
import { findEvmChain, type EvmChain } from './chains.ts';

/** Where an RPC adapter sends the calls for a chain; `undefined` = chain not available there. */
export type RpcUrlResolver = (chain: EvmChain) => string | undefined;

export function alchemyRpcUrl(apiKey: string): RpcUrlResolver {
  return (chain) => (chain.alchemy ? `https://${chain.alchemy}.g.alchemy.com/v2/${apiKey}` : undefined);
}

export function drpcUrl(apiKey: string): RpcUrlResolver {
  return (chain) =>
    chain.drpc ? `https://lb.drpc.org/ogrpc?network=${encodeURIComponent(chain.drpc)}&dkey=${apiKey}` : undefined;
}

const MULTICALL_ABI = parseAbi([
  'struct Call3 { address target; bool allowFailure; bytes callData; }',
  'struct Result { bool success; bytes returnData; }',
  'function aggregate3(Call3[] calls) payable returns (Result[] returnData)',
]);

const ERC20_ABI = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
]);

const HexQuantity = z.string().regex(/^0x[0-9a-fA-F]+$/);
const HexData = z.string().regex(/^0x[0-9a-fA-F]*$/);

const LatestBlock = z.object({ baseFeePerGas: HexQuantity });
const TxHash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const Receipt = z.object({ status: HexQuantity }).nullable();
/** Networks that publish on Ethereum may ask for that apart (`l1Fee`); on Arbitrum it is inside the gas used. */
const ReceiptCost = z
  .object({ gasUsed: HexQuantity, effectiveGasPrice: HexQuantity, l1Fee: HexQuantity.nullish() })
  .nullable();

const toQuantity = (value: bigint): string => `0x${value.toString(16)}`;

function quantity(service: string, value: unknown): bigint {
  const parsed = HexQuantity.safeParse(value);
  if (!parsed.success) throw new ProviderError(service, 'invalid-response', 'quantità esadecimale non valida');
  return BigInt(parsed.data);
}

/** Minimal EVM JSON-RPC client over the gated HttpClient. */
export class EvmRpc {
  readonly #http: HttpClient;
  readonly #url: string;

  constructor(http: HttpClient, url: string) {
    this.#http = http;
    this.#url = url;
  }

  async nativeBalance(owner: string): Promise<bigint> {
    return quantity(this.#http.service, await jsonRpc(this.#http, this.#url, 'eth_getBalance', [owner, 'latest']));
  }

  async transactionCount(owner: string): Promise<bigint> {
    return quantity(
      this.#http.service,
      await jsonRpc(this.#http, this.#url, 'eth_getTransactionCount', [owner, 'latest']),
    );
  }

  /** The next nonce, counting transactions still in the mempool. */
  async pendingNonce(owner: string): Promise<bigint> {
    return quantity(
      this.#http.service,
      await jsonRpc(this.#http, this.#url, 'eth_getTransactionCount', [owner, 'pending']),
    );
  }

  /** Runs the call against the latest block: an RPC error (a revert) is a `rejected` ProviderError. */
  async estimateGas(call: { from: string; to: string; value: bigint; data: Hex }): Promise<bigint> {
    const params = { from: call.from, to: call.to, value: toQuantity(call.value), data: call.data };
    return quantity(this.#http.service, await jsonRpc(this.#http, this.#url, 'eth_estimateGas', [params]));
  }

  /** Base fee per gas of the latest block (EIP-1559). */
  async baseFee(): Promise<bigint> {
    const block = LatestBlock.safeParse(
      await jsonRpc(this.#http, this.#url, 'eth_getBlockByNumber', ['latest', false]),
    );
    if (!block.success) throw new ProviderError(this.#http.service, 'invalid-response', 'block without base fee');
    return BigInt(block.data.baseFeePerGas);
  }

  /** The node's suggestion for the priority fee per gas. */
  async priorityFee(): Promise<bigint> {
    return quantity(this.#http.service, await jsonRpc(this.#http, this.#url, 'eth_maxPriorityFeePerGas', []));
  }

  async call(to: string, data: Hex): Promise<Hex> {
    const raw = HexData.safeParse(await jsonRpc(this.#http, this.#url, 'eth_call', [{ to, data }, 'latest']));
    if (!raw.success) throw new ProviderError(this.#http.service, 'invalid-response', 'eth_call without data');
    return raw.data as Hex;
  }

  /** Sends a signed transaction; returns the hash the node reports. */
  async sendRawTransaction(signed: Hex): Promise<string> {
    const hash = TxHash.safeParse(await jsonRpc(this.#http, this.#url, 'eth_sendRawTransaction', [signed]));
    if (!hash.success) throw new ProviderError(this.#http.service, 'invalid-response', 'no transaction hash');
    return hash.data.toLowerCase();
  }

  /** Whether the node knows the transaction at all (mined or in its mempool). */
  async knowsTransaction(hash: string): Promise<boolean> {
    return (await jsonRpc(this.#http, this.#url, 'eth_getTransactionByHash', [hash])) !== null;
  }

  /** `undefined` while not mined; otherwise whether it succeeded. */
  async receiptStatus(hash: string): Promise<'success' | 'reverted' | undefined> {
    const receipt = Receipt.safeParse(await jsonRpc(this.#http, this.#url, 'eth_getTransactionReceipt', [hash]));
    if (!receipt.success) throw new ProviderError(this.#http.service, 'invalid-response', 'malformed receipt');
    if (receipt.data === null) return undefined;
    return BigInt(receipt.data.status) === 1n ? 'success' : 'reverted';
  }

  /** What a mined transaction cost, in the network's coin; `undefined` while not mined. */
  async receiptCost(hash: string): Promise<bigint | undefined> {
    const receipt = ReceiptCost.safeParse(await jsonRpc(this.#http, this.#url, 'eth_getTransactionReceipt', [hash]));
    if (!receipt.success) throw new ProviderError(this.#http.service, 'invalid-response', 'malformed receipt');
    if (receipt.data === null) return undefined;
    const { gasUsed, effectiveGasPrice, l1Fee } = receipt.data;
    return BigInt(gasUsed) * BigInt(effectiveGasPrice) + BigInt(l1Fee ?? '0x0');
  }

  /** Many read-only calls in one eth_call through Multicall3; each call may fail on its own. */
  async aggregate3(
    multicall: Hex,
    calls: readonly { target: Hex; callData: Hex }[],
  ): Promise<readonly { success: boolean; returnData: Hex }[]> {
    if (calls.length === 0) return [];
    const data = encodeFunctionData({
      abi: MULTICALL_ABI,
      functionName: 'aggregate3',
      args: [calls.map((c) => ({ ...c, allowFailure: true }))],
    });
    const raw = HexData.safeParse(
      await jsonRpc(this.#http, this.#url, 'eth_call', [{ to: multicall, data }, 'latest']),
    );
    if (!raw.success) throw new ProviderError(this.#http.service, 'invalid-response', 'eth_call senza dati');
    try {
      return decodeFunctionResult({ abi: MULTICALL_ABI, functionName: 'aggregate3', data: raw.data as Hex });
    } catch (error) {
      throw new ProviderError(this.#http.service, 'invalid-response', 'risposta Multicall3 non decodificabile', {
        cause: error,
      });
    }
  }
}

export interface Erc20Reading {
  readonly balance: bigint | undefined;
  readonly decimals: number | undefined;
  readonly symbol: string | undefined;
}

export function erc20Calls(token: Hex, owner: Hex): { target: Hex; callData: Hex }[] {
  return [
    { target: token, callData: encodeFunctionData({ abi: ERC20_ABI, functionName: 'balanceOf', args: [owner] }) },
    { target: token, callData: encodeFunctionData({ abi: ERC20_ABI, functionName: 'decimals' }) },
    { target: token, callData: encodeFunctionData({ abi: ERC20_ABI, functionName: 'symbol' }) },
  ];
}

function decodeOrUndefined<T>(decode: () => T): T | undefined {
  try {
    return decode();
  } catch {
    // Non-standard tokens (e.g. bytes32 symbols) simply leave the field empty.
    return undefined;
  }
}

function usable(result: { success: boolean; returnData: Hex } | undefined): Hex | undefined {
  return result?.success === true && result.returnData !== '0x' ? result.returnData : undefined;
}

/** Decodes the three results produced by `erc20Calls` for one token. */
export function decodeErc20(results: readonly ({ success: boolean; returnData: Hex } | undefined)[]): Erc20Reading {
  const [balance, decimals, symbol] = results.map(usable);
  return {
    balance:
      balance &&
      decodeOrUndefined(() => decodeFunctionResult({ abi: ERC20_ABI, functionName: 'balanceOf', data: balance })),
    decimals:
      decimals &&
      decodeOrUndefined(() => decodeFunctionResult({ abi: ERC20_ABI, functionName: 'decimals', data: decimals })),
    symbol:
      symbol && decodeOrUndefined(() => decodeFunctionResult({ abi: ERC20_ABI, functionName: 'symbol', data: symbol })),
  };
}

/** What a unit of gas costs now, tip included, in base units of the network's coin. */
export function evmGasPrice(http: HttpClient, url: RpcUrlResolver): (chain: ChainId) => Promise<bigint> {
  return async (chain) => {
    const known = findEvmChain(chain);
    const endpoint = known && url(known);
    if (endpoint === undefined) throw new ProviderError(http.service, 'rejected', 'no node for this chain');
    const rpc = new EvmRpc(http, endpoint);
    const [base, tip] = await Promise.all([rpc.baseFee(), rpc.priorityFee()]);
    return base + tip;
  };
}
