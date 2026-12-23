import {
  amount,
  decimal,
  multiplyDecimals,
  parseUnits,
  roundDecimal,
  type Amount,
  type AssetId,
  type BalanceRequest,
  type ChainFailure,
  type ChainId,
  type DecimalString,
  type PositionReport,
} from '@defigents/core';
import { failureReason } from '@defigents/providers';
import { SOL, SOLANA_MAINNET, splToken } from '@defigents/solana';
import { z } from 'zod';

/** What the readers of DeFi positions on Solana share (ADR 0046). */

/** Wrapped SOL: deposited and borrowed SOL is SOL, with its price and symbol. */
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';

export const solanaAsset = (mint: string): AssetId => (mint === WRAPPED_SOL ? SOL : splToken(mint));

/** A decimal number written as text, as these APIs send amounts, prices and rates. */
export const DecimalText = z
  .string()
  .regex(/^-?\d+(?:\.\d+)?$/)
  .transform((text) => decimal(text));

/** Amounts already divided by the token's decimals carry more digits than any token has. */
const PLACES = 12;

export const tokenAmount = (value: DecimalString): Amount => parseUnits(roundDecimal(value, PLACES), PLACES);

/** USD of a health figure. */
export const usdAmount = (value: DecimalString): Amount => parseUnits(roundDecimal(value, 8), 8);

/** Digits of a health factor, as in Aave. */
export const FACTOR_PLACES = 18;

/** A rate given as a fraction (`0.0457`) in percent, two decimals. */
export const percentOf = (fraction: DecimalString): DecimalString =>
  roundDecimal(multiplyDecimals(fraction, decimal('100')), 2);

export const baseUnits = (raw: string, decimals: number): Amount => amount(BigInt(raw), decimals);

/**
 * The report of a reader of Solana only: other chains and wallets are refused, a failure of the
 * provider leaves the chain unread.
 */
export async function readSolana(
  id: string,
  request: BalanceRequest,
  read: (address: string) => Promise<Pick<PositionReport, 'positions' | 'assets'>>,
): Promise<PositionReport> {
  const supported = (chain: ChainId): boolean => chain === SOLANA_MAINNET && request.wallet.namespace === 'solana';
  const failed: ChainFailure[] = request.chains
    .filter((chainId) => !supported(chainId))
    .map((chainId) => ({ chainId, reason: `${id}: chain or wallet not supported` }));
  if (!request.chains.some(supported)) return { positions: [], covered: [], failed };
  try {
    return { ...(await read(request.wallet.address)), covered: [SOLANA_MAINNET], failed };
  } catch (error) {
    return {
      positions: [],
      covered: [],
      failed: [...failed, { chainId: SOLANA_MAINNET, reason: failureReason(error) }],
    };
  }
}
