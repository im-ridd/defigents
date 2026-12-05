import type { ChainId } from '../ids/caip.ts';
import type { Provider } from '../portfolio/ports.ts';
import type { LeaderboardEntry, PerpAccount, PerpCurves, PerpFillPage, TraderAddress } from './model.ts';

/**
 * Capability ports of the smart money section (ADR 0032). Adapters read public data by address:
 * no keys, no signing.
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
