import {
  assetId,
  parseAssetId,
  type AssetId,
  type ChainId,
  type LiveHoldingsReader,
  type LiveHoldingsRequest,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from 'viem';
import { findEvmChain, type EvmChain } from './chains.ts';
import { EvmRpc, type RpcUrlResolver } from './rpc.ts';

const BALANCES_ABI = parseAbi([
  'function getEthBalance(address owner) view returns (uint256)',
  'function balanceOf(address owner) view returns (uint256)',
]);

export interface EvmLiveHoldingsOptions {
  /** Adapter id, e.g. `drpc-live`: one adapter per RPC service. */
  readonly id: string;
  readonly http: HttpClient;
  readonly url: RpcUrlResolver;
}

/** One balance asked in the call, and the asset it is of. */
interface Question {
  readonly asset: AssetId;
  readonly target: Hex;
  readonly callData: Hex;
}

type Answer = { success: boolean; returnData: Hex } | undefined;

function balanceIn(answer: Answer): bigint | undefined {
  if (answer?.success !== true || answer.returnData === '0x') return undefined;
  try {
    return decodeFunctionResult({ abi: BALANCES_ABI, functionName: 'balanceOf', data: answer.returnData });
  } catch {
    // Not a token's answer: the asset stays unread.
    return undefined;
  }
}

function questions(evm: EvmChain, owner: Hex, tokens: readonly AssetId[]): Question[] {
  const native: Question = {
    asset: evm.nativeAsset,
    // Multicall3 tells the native balance itself: the whole wallet is one call to the node.
    target: evm.multicall3,
    callData: encodeFunctionData({ abi: BALANCES_ABI, functionName: 'getEthBalance', args: [owner] }),
  };
  const callData = encodeFunctionData({ abi: BALANCES_ABI, functionName: 'balanceOf', args: [owner] });
  const contracts = tokens
    .map((token) => parseAssetId(token))
    .filter((parts) => parts.chainId === evm.chainId && parts.assetNamespace === 'erc20')
    .map((parts) => parts.assetReference.toLowerCase() as Hex);
  return [
    native,
    ...[...new Set(contracts)].map((target) => ({
      asset: assetId(evm.chainId, 'erc20', target),
      target,
      callData,
    })),
  ];
}

/**
 * The native coin and some tokens of a wallet in a single call to an EVM node (ADR 0052), through
 * Multicall3. A node cannot list a wallet's tokens: only those asked are looked at.
 */
export class EvmLiveHoldings implements LiveHoldingsReader {
  readonly id: string;
  readonly #options: EvmLiveHoldingsOptions;

  constructor(options: EvmLiveHoldingsOptions) {
    this.id = options.id;
    this.#options = options;
  }

  supportsChain(chain: ChainId): boolean {
    const evm = findEvmChain(chain);
    return evm !== undefined && this.#options.url(evm) !== undefined;
  }

  async liveHoldings(request: LiveHoldingsRequest): Promise<ReadonlyMap<AssetId, bigint>> {
    const { http, url } = this.#options;
    const evm = findEvmChain(request.chain);
    const endpoint = evm && url(evm);
    if (!evm || !endpoint || request.wallet.namespace !== 'eip155') {
      throw new ProviderError(http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const asked = questions(evm, request.wallet.address as Hex, request.tokens);
    const answers = await new EvmRpc(http, endpoint).aggregate3(evm.multicall3, asked);
    const held = new Map<AssetId, bigint>();
    asked.forEach(({ asset }, i) => {
      const balance = balanceIn(answers[i]);
      if (balance !== undefined) held.set(asset, balance);
    });
    // Without the native coin the answer is not the one of a Multicall3.
    if (!held.has(evm.nativeAsset)) {
      throw new ProviderError(http.service, 'invalid-response', 'no native balance in the answer');
    }
    return held;
  }
}
