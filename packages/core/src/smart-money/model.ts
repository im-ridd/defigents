import type { DecimalString } from '../decimal.ts';
import { InvalidIdentifierError } from '../errors.ts';
import { assetId, chainId, parseAssetId, type AssetId, type ChainId } from '../ids/caip.ts';
import type { Provenance } from '../portfolio/model.ts';

/**
 * Smart money (ADR 0032): traders followed or discovered by their public address. Hyperliquid is a
 * trading venue, not a chain: its perps live in the `venue` namespace (`venue:hyperliquid`), each
 * market is a `perp` asset named by the venue's coin (`venue:hyperliquid/perp:BTC`).
 */
export const VENUE_NAMESPACE = 'venue';
export const HYPERLIQUID: ChainId = chainId(VENUE_NAMESPACE, 'hyperliquid');

/** A trader's address: an EVM address in lower case (Hyperliquid accounts are EVM addresses). */
export type TraderAddress = string & { readonly __brand: 'TraderAddress' };

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function traderAddress(value: string): TraderAddress {
  const trimmed = value.trim();
  if (!EVM_ADDRESS.test(trimmed)) throw new InvalidIdentifierError(`invalid trader address: "${value}"`);
  return trimmed.toLowerCase() as TraderAddress;
}

/** HIP-3 markets are `dex:COIN`; CAIP-19 references allow no colon, so it becomes a dot. */
const HIP3_SEPARATOR = '.';

export function perpAssetId(venue: ChainId, coin: string): AssetId {
  return assetId(venue, 'perp', coin.replace(':', HIP3_SEPARATOR));
}

/** The venue's coin of a perp asset (`xyz.TSLA` → `xyz:TSLA`). */
export function perpCoin(asset: AssetId): string {
  const parts = parseAssetId(asset);
  if (parts.assetNamespace !== 'perp') throw new InvalidIdentifierError(`not a perp asset: "${asset}"`);
  return parts.assetReference.replace(HIP3_SEPARATOR, ':');
}

export type PerpSide = 'long' | 'short';

export interface PerpPosition {
  readonly asset: AssetId;
  readonly side: PerpSide;
  /** Size in coins, always positive (the side says the direction). */
  readonly size: DecimalString;
  readonly entryPrice: DecimalString | undefined;
  /** Notional value in USD. */
  readonly value: DecimalString;
  readonly unrealizedPnl: DecimalString;
  readonly leverage: number | undefined;
  readonly liquidationPrice: DecimalString | undefined;
}

export interface PerpAccount {
  readonly venue: ChainId;
  readonly address: TraderAddress;
  /** Margin account value in USD (main perp market). */
  readonly accountValue: DecimalString;
  readonly positions: readonly PerpPosition[];
  readonly provenance: Provenance;
}

/** One execution of the trader (partial fills of an order at the same time already merged). */
export interface PerpFill {
  readonly asset: AssetId;
  readonly time: Date;
  readonly side: 'buy' | 'sell';
  /** Coins, positive. */
  readonly size: DecimalString;
  readonly price: DecimalString;
  /** Signed position in this market before the fill (negative = short). */
  readonly startPosition: DecimalString;
  /** PnL realised by the fill, before fees. */
  readonly closedPnl: DecimalString;
  /** Fee in USD (negative for maker rebates). */
  readonly fee: DecimalString;
  readonly orderId: string;
  readonly hash: string;
  /** Took liquidity (market or crossing order). */
  readonly taker: boolean;
}

export interface PerpFillPage {
  readonly fills: readonly PerpFill[];
  /** The venue serves only the most recent fills: true when older ones in the period were cut. */
  readonly truncated: boolean;
}

export interface CurvePoint {
  readonly time: Date;
  readonly accountValue: DecimalString;
  /** Cumulative PnL since the start of the window. */
  readonly pnl: DecimalString;
}

export type CurveWindow = 'day' | 'week' | 'month' | 'allTime';
export const CURVE_WINDOWS: readonly CurveWindow[] = ['day', 'week', 'month', 'allTime'];

/** Account value and PnL over time, perps only (spot and transfers excluded from the PnL). */
export type PerpCurves = Readonly<Record<CurveWindow, readonly CurvePoint[]>>;

export interface WindowStats {
  readonly pnl: DecimalString;
  /** Return on the account in the window, as a fraction (0.05 = 5%). */
  readonly roi: DecimalString;
  readonly volume: DecimalString;
}

export interface LeaderboardEntry {
  readonly address: TraderAddress;
  readonly displayName: string | undefined;
  readonly accountValue: DecimalString;
  readonly windows: Readonly<Record<CurveWindow, WindowStats>>;
}

/**
 * A vault on a perp venue: an account its leader trades with the depositors' money. It is followed
 * like any trader, by its own address.
 */
export interface PerpVault {
  readonly address: TraderAddress;
  readonly name: string;
  readonly leader: TraderAddress;
  /** Deposits, USD. */
  readonly tvl: DecimalString;
  /** The venue's annual return of the vault, as a fraction (0.3 = 30%). */
  readonly apr: DecimalString;
}

/** Where a provider's smart money label applies: Hyperliquid perps or EVM chains. */
export type SmartTraderScope = 'hyperliquid' | 'evm';

/** A trader a provider labels as smart money, with the provider's own numbers (ADR 0032). */
export interface SmartTrader {
  readonly address: TraderAddress;
  readonly scope: SmartTraderScope;
  /** The provider's label, e.g. "Smart HL Perps Trader" or "Token Millionaire". */
  readonly label: string | undefined;
  /** PnL over the provider's window (30 days), USD. */
  readonly pnl: DecimalString;
  /** Return over the window as a fraction, when the provider gives one. */
  readonly roi: DecimalString | undefined;
  readonly trades: number | undefined;
}
