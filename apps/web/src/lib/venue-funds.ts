import type { PortfolioResponse, VenueAccountResponse, VenueClassTransferBody } from '@defigents/api-contract';
import { feeCoin } from './agents-send.ts';
import { formatUsd } from './format.ts';
import { feeCoinHeld, fundsProblem, unitsOf } from './funds.ts';
import type { PerpVenue } from './venues.ts';

/** Which way USDC moves inside a venue's account (Agents 3-7c). */
export type TransferDirection = VenueClassTransferBody['direction'];

/** A decimal cut (never rounded up) to `decimals` places, without trailing zeros: `19.98000000` → `19.98`. */
export function truncateDecimals(text: string, decimals: number): string {
  const [whole = '0', fraction = ''] = text.split('.');
  let kept = fraction.slice(0, decimals);
  while (kept.endsWith('0')) kept = kept.slice(0, -1);
  return kept === '' ? whole : `${whole}.${kept}`;
}

/**
 * The most that can move: the spot USDC towards perp, what perp can spare (withdrawable) towards
 * spot. Cut to the 6 decimals of USDC, so it can be typed back as it is.
 */
export function transferLimit(account: VenueAccountResponse, direction: TransferDirection): string {
  return truncateDecimals(direction === 'to-perp' ? account.spotUsdc : account.withdrawable, 6);
}

/** USDC waiting on spot: orders use perp only, so the card offers to move it. */
export function idleSpot(account: VenueAccountResponse): boolean {
  return Number(account.spotUsdc) >= 0.01;
}

/** What the wallet holds, as the portfolio of a managed wallet lists it. */
type Holdings = readonly Pick<PortfolioResponse['assets'][number], 'assetId' | 'chainId' | 'amount'>[];

const USDC_DECIMALS = 6;

/** The USDC the wallet holds where the venue takes its deposits from; null while it is not known. */
export function depositable(
  deposit: Pick<NonNullable<VenueAccountResponse['deposit']>, 'asset'>,
  holdings: Holdings | undefined,
): string | null {
  if (holdings === undefined) return null;
  const held = holdings.find((h) => h.assetId.toLowerCase() === deposit.asset.toLowerCase());
  return truncateDecimals(held?.amount ?? '0', USDC_DECIMALS);
}

/**
 * Why a deposit cannot leave the wallet (3-10g): the USDC on the venue's chain and the coin for the
 * fee, from the last scan; null when it can, or while the holdings are unknown.
 */
export function depositProblem(
  units: bigint,
  deposit: Pick<NonNullable<VenueAccountResponse['deposit']>, 'chain' | 'asset' | 'decimals'>,
  chainName: string,
  holdings: Holdings | undefined,
): string | null {
  if (holdings === undefined) return null;
  const coins = holdings.map((h) => ({ chain: h.chainId, asset: h.assetId, amount: h.amount }));
  return fundsProblem({
    units,
    asset: deposit.asset,
    symbol: 'USDC',
    decimals: deposit.decimals,
    held: depositable(deposit, holdings) ?? '0',
    chainName,
    fee: { symbol: feeCoin(deposit.chain).symbol, held: feeCoinHeld(deposit.chain, coins) },
  });
}

/** Why a withdrawal cannot be asked: only the free margin leaves the account, and the venue's fee comes off it. */
export function withdrawProblem(
  units: bigint,
  account: Pick<VenueAccountResponse, 'withdrawable'>,
  venue: Pick<PerpVenue, 'name' | 'withdrawalFee'>,
): string | null {
  if (units > unitsOf(account.withdrawable, USDC_DECIMALS)) {
    return `More than is free to withdraw: ${formatUsd(account.withdrawable)}`;
  }
  const fee = unitsOf(venue.withdrawalFee, USDC_DECIMALS);
  return fee > 0n && units <= fee
    ? `${venue.name} keeps ${venue.withdrawalFee} USDC of a withdrawal: nothing would reach the wallet`
    : null;
}
