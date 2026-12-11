import type { DecimalString } from '../decimal.ts';
import type { Provider } from '../portfolio/ports.ts';

/**
 * Points programs read by address (Fase 2 A10, ADR 0038): where a project publishes each wallet's
 * points without a login, the worker reads them instead of the user typing them. One source per
 * program; the cards name theirs. Programs that need a login or a signature are not read.
 */

/** Programs whose points are public by address. */
export const AIRDROP_POINT_SOURCES = ['imperial'] as const;
export type AirdropPointSource = (typeof AIRDROP_POINT_SOURCES)[number];

/** The wallets a program's accounts are: their CAIP-2 namespace (Imperial runs on Solana). */
export const POINT_SOURCE_WALLETS: Readonly<Record<AirdropPointSource, string>> = { imperial: 'solana' };

/** A wallet's points in a program now. */
export interface PointsReading {
  /** The points of the current season, exact. */
  readonly points: DecimalString;
}

/** A points program read by address. Failures throw. */
export interface AirdropPointsProvider extends Provider {
  readonly source: AirdropPointSource;
  /** Null when the program has no points for the address (never used, or hidden by its owner). */
  points(address: string): Promise<PointsReading | null>;
}

export function isPointSource(value: string): value is AirdropPointSource {
  return (AIRDROP_POINT_SOURCES as readonly string[]).includes(value);
}
