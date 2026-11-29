import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from 'viem';
import { z } from 'zod';
import { jsonRpc } from '../http.ts';

const MULTICALL_ABI = parseAbi([
  'struct Call3 { address target; bool allowFailure; bytes callData; }',
  'struct Result { bool success; bytes returnData; }',
  'function aggregate3(Call3[] calls) payable returns (Result[] returnData)',
]);

export interface RpcEndpoint {
  provider: string;
  url: string;
}

export interface Call {
  target: Hex;
  callData: Hex;
}

export interface CallResult {
  success: boolean;
  returnData: Hex;
}

/** Runs many read-only calls in one eth_call through Multicall3; individual calls may fail. */
export async function aggregate3(endpoint: RpcEndpoint, multicall: Hex, calls: readonly Call[]): Promise<readonly CallResult[]> {
  if (calls.length === 0) return [];
  const data = encodeFunctionData({
    abi: MULTICALL_ABI,
    functionName: 'aggregate3',
    args: [calls.map((c) => ({ ...c, allowFailure: true }))],
  });
  const raw = z.string().parse(await jsonRpc(endpoint.provider, endpoint.url, 'eth_call', [{ to: multicall, data }, 'latest']));
  return decodeFunctionResult({ abi: MULTICALL_ABI, functionName: 'aggregate3', data: raw as Hex });
}

/** Return data of a successful, non-empty call. */
export function usable(result: CallResult | undefined): Hex | undefined {
  return result?.success && result.returnData !== '0x' ? result.returnData : undefined;
}
