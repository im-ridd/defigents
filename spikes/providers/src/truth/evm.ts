import { decodeFunctionResult, encodeFunctionData, parseAbi, type Hex } from 'viem';
import { z } from 'zod';
import type { EvmChain } from '../chains.ts';
import { env } from '../env.ts';
import { errorText, jsonRpc } from '../http.ts';
import { NATIVE, newTruth, type ChainTruth } from '../types.ts';
import { chunk, safely, toBigInt } from '../util.ts';
import { aggregate3, usable, type Call, type CallResult, type RpcEndpoint } from './multicall.ts';

export type { RpcEndpoint } from './multicall.ts';

const TOKENS_PER_MULTICALL = 50;
const EVM_ADDRESS = /^0x[0-9a-f]{40}$/;

export const ERC20_ABI = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
]);

/** RPC endpoints for a chain in fallback order. */
export function endpoints(chain: EvmChain): RpcEndpoint[] {
  const out: RpcEndpoint[] = [];
  const alchemy = env('ALCHEMY_API_KEY');
  if (alchemy) out.push({ provider: 'alchemy-rpc', url: `https://${chain.alchemy}.g.alchemy.com/v2/${alchemy}` });
  const drpc = env('DRPC_API_KEY');
  if (drpc) out.push({ provider: 'drpc', url: `https://lb.drpc.org/ogrpc?network=${chain.drpc}&dkey=${drpc}` });
  return out;
}

/** Reads native + token balances straight from the chain, trying each RPC endpoint in order. */
export async function readEvmTruth(owner: string, chain: EvmChain, tokens: ReadonlySet<string>): Promise<ChainTruth> {
  const truth = newTruth(chain.id, 18);
  const tokenList = [...tokens].filter((t) => t !== NATIVE && EVM_ADDRESS.test(t));
  for (const endpoint of endpoints(chain)) {
    try {
      truth.tokens.clear();
      const native = z.string().parse(await jsonRpc(endpoint.provider, endpoint.url, 'eth_getBalance', [owner, 'latest']));
      truth.native = toBigInt(native);
      for (const group of chunk(tokenList, TOKENS_PER_MULTICALL)) {
        await readTokenGroup(truth, endpoint, owner, chain, group);
      }
      truth.rpc = endpoint.provider;
      return truth;
    } catch (error) {
      truth.errors.push(`${endpoint.provider}: ${errorText(error)}`);
    }
  }
  if (truth.errors.length === 0) truth.errors.push('nessun RPC configurato');
  return truth;
}

export function erc20Calls(token: Hex, owner: Hex): Call[] {
  return [
    { target: token, callData: encodeFunctionData({ abi: ERC20_ABI, functionName: 'balanceOf', args: [owner] }) },
    { target: token, callData: encodeFunctionData({ abi: ERC20_ABI, functionName: 'decimals' }) },
    { target: token, callData: encodeFunctionData({ abi: ERC20_ABI, functionName: 'symbol' }) },
  ];
}

async function readTokenGroup(
  truth: ChainTruth,
  endpoint: RpcEndpoint,
  owner: string,
  chain: EvmChain,
  group: string[],
): Promise<void> {
  const calls = group.flatMap((token) => erc20Calls(token as Hex, owner as Hex));
  const results = await aggregate3(endpoint, chain.multicall, calls);
  group.forEach((token, i) => {
    const balance = decodeBalance(results[3 * i]);
    if (balance === undefined) return;
    truth.tokens.set(token, { raw: balance, decimals: decodeDecimals(results[3 * i + 1]), symbol: decodeSymbol(results[3 * i + 2]) });
  });
}

export function decodeBalance(result: CallResult | undefined): bigint | undefined {
  const data = usable(result);
  return data ? safely(() => decodeFunctionResult({ abi: ERC20_ABI, functionName: 'balanceOf', data })) : undefined;
}

export function decodeDecimals(result: CallResult | undefined): number | undefined {
  const data = usable(result);
  return data ? safely(() => decodeFunctionResult({ abi: ERC20_ABI, functionName: 'decimals', data })) : undefined;
}

export function decodeSymbol(result: CallResult | undefined): string | undefined {
  const data = usable(result);
  return data ? safely(() => decodeFunctionResult({ abi: ERC20_ABI, functionName: 'symbol', data })) : undefined;
}
