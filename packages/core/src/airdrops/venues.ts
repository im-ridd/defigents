import { divideDecimals } from '../decimal-math.ts';
import type { DecimalString } from '../decimal.ts';
import type { Provider } from '../portfolio/ports.ts';

/**
 * Trading venues farmed for an airdrop (Fase 2 A5, ADR 0037): what a wallet did on a perp DEX
 * (volume, fees, PnL), read from the venue's public API, and what each point cost.
 */

/** Venues with a public API read by address. */
export const AIRDROP_VENUES = ['pacifica'] as const;
export type AirdropVenue = (typeof AIRDROP_VENUES)[number];

/** The wallets a venue's accounts are: their CAIP-2 namespace (Pacifica runs on Solana). */
export const VENUE_WALLETS: Readonly<Record<AirdropVenue, string>> = { pacifica: 'solana' };

/** One fill of an order. */
export interface VenueFill {
  /** The venue's id of the fill, unique for the account. */
  readonly id: string;
  readonly at: Date;
  /** Size × execution price, in dollars. */
  readonly notionalUsd: DecimalString;
  readonly feeUsd: DecimalString;
  /** Realized PnL of the fill after its fee (an opening fill loses its fee). */
  readonly pnlUsd: DecimalString;
}

export interface VenueFillPage {
  /** Newest first. */
  readonly fills: readonly VenueFill[];
  /** Older fills are left. */
  readonly more: boolean;
}

export interface VenueAccount {
  readonly equityUsd: DecimalString;
  /** PnL since the account was opened, open positions included. */
  readonly pnlUsd: DecimalString;
}

/** A perp venue read by account address. Failures throw. */
export interface VenueActivityProvider extends Provider {
  readonly venue: AirdropVenue;
  /** One page of the account's fills at or before `through` (the newest without), newest first. */
  fills(account: string, through?: Date): Promise<VenueFillPage>;
  /** Null when the venue has no account at that address. */
  account(account: string): Promise<VenueAccount | null>;
}

const POINT_PLACES = 4;

/** What one point cost: everything spent over the points earned; null without points. */
export function costPerPoint(spentUsd: DecimalString, points: DecimalString | null): DecimalString | null {
  if (points === null || points.startsWith('-')) return null;
  return divideDecimals(spentUsd, points, POINT_PLACES) ?? null;
}
