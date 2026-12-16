import {
  InvalidIdentifierError,
  parseAssetId,
  parseChainId,
  SwapRefusedError,
  type AssetId,
  type ChainId,
  type SwapRequest,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import type { z } from 'zod';

/** The address EVM aggregators use for the chain's own coin. */
export const NATIVE_PLACEHOLDER = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
/** Wrapped SOL: Jupiter sells and buys SOL through it, wrapping and unwrapping in the same transaction. */
export const WRAPPED_SOL_MINT = 'So11111111111111111111111111111111111111112';
/** A quote is good for this long: the engine quotes again for anything older. */
export const QUOTE_LIFETIME_MS = 30_000;
/** Slippage a swap may allow, in basis points: at least 0.01%, at most 10%. */
export const MIN_SLIPPAGE_BPS = 1;
export const MAX_SLIPPAGE_BPS = 1000;

const BPS = 10_000n;
const USD_SCALE = 18;
const PLAIN_DECIMAL = /^(\d+)(?:\.(\d+))?$/u;

/** The EVM chain id of a CAIP-2 `eip155:<id>` chain; undefined for any other family. */
export function evmChainNumber(chain: ChainId): number | undefined {
  const { namespace, reference } = parseChainId(chain);
  return namespace === 'eip155' ? Number(reference) : undefined;
}

function assetParts(chain: ChainId, asset: AssetId): { namespace: string; reference: string } {
  try {
    const parts = parseAssetId(asset);
    if (parts.chainId !== chain) throw new SwapRefusedError('unsupported', 'The asset is not on the chain of the swap');
    return { namespace: parts.assetNamespace, reference: parts.assetReference };
  } catch (error) {
    if (error instanceof InvalidIdentifierError) throw new SwapRefusedError('unsupported', 'Not an asset id');
    throw error;
  }
}

/** The address an EVM aggregator knows the asset by: the token contract, or the placeholder of the coin. */
export function evmToken(chain: ChainId, asset: AssetId): string {
  const { namespace, reference } = assetParts(chain, asset);
  if (namespace === 'slip44') return NATIVE_PLACEHOLDER;
  if (namespace === 'erc20') return reference.toLowerCase();
  throw new SwapRefusedError('unsupported', 'Only the coin of the chain or an ERC-20 token can be swapped');
}

/** The mint Jupiter knows the asset by: SOL is wrapped SOL. */
export function solanaMint(chain: ChainId, asset: AssetId): string {
  const { namespace, reference } = assetParts(chain, asset);
  if (namespace === 'slip44' && reference === '501') return WRAPPED_SOL_MINT;
  if (namespace === 'token') return reference;
  throw new SwapRefusedError('unsupported', 'Only SOL or an SPL token can be swapped');
}

/** What every route refuses before calling anyone: nothing to sell, the same asset, an odd slippage. */
export function checkRequest(request: SwapRequest): void {
  if (request.amount <= 0n) throw new SwapRefusedError('rejected', 'Nothing to swap');
  if (request.sell === request.buy) throw new SwapRefusedError('rejected', 'The two assets are the same');
  const { slippageBps } = request;
  if (!Number.isInteger(slippageBps) || slippageBps < MIN_SLIPPAGE_BPS || slippageBps > MAX_SLIPPAGE_BPS) {
    throw new SwapRefusedError('rejected', 'Slippage must be between 0.01% and 10%');
  }
}

/** The least a route gives for its expected output and the slippage, rounded down as the routers do. */
export function minimumOf(expected: bigint, slippageBps: number): bigint {
  return (expected * (BPS - BigInt(slippageBps))) / BPS;
}

/** A plain non-negative decimal as units of 10^-18 (extra places dropped); undefined when it is not one. */
function usdUnits(text: string | undefined): bigint | undefined {
  const match = text === undefined ? null : PLAIN_DECIMAL.exec(text);
  if (!match) return undefined;
  const [, whole = '0', fraction = ''] = match;
  return BigInt(whole + fraction.slice(0, USD_SCALE).padEnd(USD_SCALE, '0'));
}

/**
 * The network cost in units of the asset bought, from the aggregator's own USD figures: only to rank
 * routes, never to decide what the wallet receives. Null when either figure is missing.
 */
export function feeInBuy(expectedBuy: bigint, buyUsd: string | undefined, gasUsd: string | undefined): bigint | null {
  const out = usdUnits(buyUsd);
  const gas = usdUnits(gasUsd);
  if (out === undefined || gas === undefined || out === 0n) return null;
  return (expectedBuy * gas) / out;
}

/** The provider's answer read with its schema: anything else is an invalid response, never a refusal. */
export function readAnswer<S extends z.ZodType>(service: string, schema: S, body: unknown, what: string): z.infer<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ProviderError(service, 'invalid-response', what);
  return parsed.data;
}
