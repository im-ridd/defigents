import type { ChainId } from '../ids/caip.ts';
import type { Provider } from '../portfolio/ports.ts';
import type {
  LeaderboardEntry,
  PerpAccount,
  PerpCurves,
  PerpFillPage,
  PerpVault,
  SmartTrader,
  TraderAddress,
} from './model.ts';

/**
 * Capability ports of the smart money section (ADR 0032). Adapters read public data by address
 * and never sign.
 */

/** A trader's account on a perp venue: positions, fills and the account curves. */
export interface PerpAccountReader extends Provider {
  readonly venue: ChainId;
  account(address: TraderAddress): Promise<PerpAccount>;
  /** Fills from `since` to now, oldest first. */
  fills(address: TraderAddress, since: Date): Promise<PerpFillPage>;
  curves(address: TraderAddress): Promise<PerpCurves>;
}

/** The venue's public ranking of traders (for discovery). */
export interface TraderLeaderboardProvider extends Provider {
  readonly venue: ChainId;
  leaderboard(): Promise<readonly LeaderboardEntry[]>;
}

/** The venue's open vaults that anyone can deposit in (for discovery). */
export interface VaultListProvider extends Provider {
  readonly venue: ChainId;
  vaults(): Promise<readonly PerpVault[]>;
}

/**
 * A provider's list of traders it labels as smart money (Nansen), for the discovery. One call
 * reads the whole list: providers with paid credits keep it to a few calls a day.
 */
export interface SmartTraderListProvider extends Provider {
  smartTraders(): Promise<readonly SmartTrader[]>;
}
