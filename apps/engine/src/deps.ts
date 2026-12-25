import { venueAccount, type RiskLimits, type TradingVenue, type VenueAdapter } from '@defigents/core';
import type { InstrumentBook, PriceBoard } from './market.ts';
import type { EngineSigner, VenueWallet } from './signer-client.ts';
import type { EngineStore, VenueScope, WalletRef } from './store.ts';

/** What the engine's work on one wallet needs: one venue, its markets, the signer and the store. */
export interface TraderDeps {
  readonly store: EngineStore;
  readonly venue: VenueAdapter;
  /** What tells the venue from the others: its name in alerts, which of the wallet's addresses it uses. */
  readonly info: TradingVenue;
  readonly signer: EngineSigner;
  readonly instruments: InstrumentBook;
  readonly prices: PriceBoard;
  readonly limits: RiskLimits;
  readonly now: () => Date;
}

/** A wallet as the venue knows it: its account there. */
export interface TradingAccount {
  readonly account: string;
  readonly paused: boolean;
}

export function scopeOf(deps: TraderDeps): VenueScope {
  return { venue: deps.venue.venue, network: deps.venue.network };
}

export function venueWallet(deps: TraderDeps, ref: WalletRef): VenueWallet {
  return { tenantId: ref.tenantId, walletId: ref.walletId, venue: deps.venue.venue, network: deps.venue.network };
}

/** The wallet's account on the venue; undefined when it is gone, not active, or has no address of that kind. */
export async function tradingAccount(deps: TraderDeps, ref: WalletRef): Promise<TradingAccount | undefined> {
  const wallet = await deps.store.wallet(ref);
  if (!wallet) return undefined;
  const account = venueAccount(deps.info, wallet);
  return account === null ? undefined : { account, paused: wallet.paused };
}
