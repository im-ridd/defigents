import {
  addDecimals,
  compareDecimals,
  decimal,
  TRADING_VENUES,
  type ChainId,
  type VenueAccounts,
  type VenueNetwork,
  type VenueValuePoint,
} from '@defigents/core';
import type { Clock } from '@defigents/providers';

/**
 * The value of a managed wallet's venue account, hour by hour (Agents 3-10f): the wallet's total and
 * its chart include it. Read at each snapshot of the wallet; at the first reading that finds the
 * account funded, the venue's own history fills the month before.
 */

/** One managed wallet's account on one venue. */
export interface VenueValueTarget {
  readonly tenantId: string;
  readonly managedWalletId: string;
  readonly venue: ChainId;
  readonly network: VenueNetwork;
}

export interface VenueValueStore {
  /** Whether the account has any reading yet. */
  hasVenueValues(target: VenueValueTarget): Promise<boolean>;
  /** Adds the past points it does not have yet and sets the current hour's reading (replacing an earlier one). */
  saveVenueValues(target: VenueValueTarget, past: readonly VenueValuePoint[], current: VenueValuePoint): Promise<void>;
}

/** A managed wallet's address on one family of chains, as the snapshots read it. */
export interface VenueValueWallet {
  readonly tenantId: string;
  readonly managedWalletId: string;
  /** `eip155`, `solana`… */
  readonly namespace: string;
  readonly address: string;
}

export interface VenueValueDependencies {
  readonly accounts: VenueAccounts;
  readonly store: VenueValueStore;
  readonly clock: Clock;
}

export type VenueValueOutcome = 'recorded' | 'backfilled' | 'empty';

const HOUR_MS = 3_600_000;

const ZERO = decimal('0');

/**
 * Reads the account now and stores the reading under the current hour. An account never funded is
 * not stored: most managed wallets never trade.
 */
export async function recordVenueValue(
  target: VenueValueTarget,
  address: string,
  deps: VenueValueDependencies,
): Promise<VenueValueOutcome> {
  const overview = await deps.accounts.overview(address);
  const value = addDecimals(overview.equity, overview.spotQuote);
  const known = await deps.store.hasVenueValues(target);
  if (!known && compareDecimals(value, ZERO) === 0) return 'empty';
  const hour = Math.floor(deps.clock.now() / HOUR_MS) * HOUR_MS;
  const current: VenueValuePoint = { at: new Date(hour), value: compareDecimals(value, ZERO) < 0 ? ZERO : value };
  const past = known ? [] : await deps.accounts.valueHistory(address);
  const before = past.filter((p) => p.at.getTime() < hour && compareDecimals(p.value, ZERO) >= 0);
  await deps.store.saveVenueValues(target, before, current);
  return known ? 'recorded' : 'backfilled';
}

/** Whether the venue keeps its accounts at addresses of this family. */
function keepsAccountsOn(venue: ChainId, namespace: string): boolean {
  return TRADING_VENUES.some((v) => v.venue === venue && v.accountFamily === namespace);
}

/** Records every venue account the wallet has at this address, on the network in use. */
export async function recordVenueValues(
  wallet: VenueValueWallet,
  accounts: readonly VenueAccounts[],
  deps: Omit<VenueValueDependencies, 'accounts'>,
): Promise<void> {
  const { tenantId, managedWalletId, namespace, address } = wallet;
  for (const account of accounts.filter((a) => keepsAccountsOn(a.venue, namespace))) {
    const target = { tenantId, managedWalletId, venue: account.venue, network: account.network };
    await recordVenueValue(target, address, { ...deps, accounts: account });
  }
}
