import type { RiskLimits, VenueAdapter } from '@defigents/core';
import type { InstrumentBook, PriceBoard } from './market.ts';
import type { EngineSigner, VenueWallet } from './signer-client.ts';
import type { EngineStore, VenueScope, WalletRef } from './store.ts';

/** What the engine's work on one wallet needs: one venue, its markets, the signer and the store. */
export interface TraderDeps {
  readonly store: EngineStore;
  readonly venue: VenueAdapter;
  /** The venue's name in alerts. */
  readonly venueName: string;
  readonly signer: EngineSigner;
  readonly instruments: InstrumentBook;
  readonly prices: PriceBoard;
  readonly limits: RiskLimits;
  readonly now: () => Date;
}

export function scopeOf(deps: TraderDeps): VenueScope {
  return { venue: deps.venue.venue, network: deps.venue.network };
}

export function venueWallet(deps: TraderDeps, ref: WalletRef): VenueWallet {
  return { tenantId: ref.tenantId, walletId: ref.walletId, venue: deps.venue.venue, network: deps.venue.network };
}
