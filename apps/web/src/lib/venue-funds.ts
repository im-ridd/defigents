import type { VenueAccountResponse, VenueClassTransferBody } from '@defigents/api-contract';

/** Which way USDC moves inside a Hyperliquid account (Agents 3-7c). */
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
