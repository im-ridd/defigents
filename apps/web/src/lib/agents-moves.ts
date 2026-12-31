import type { AgentOperationView, ManagedWalletView, WithdrawalAddressView } from '@defigents/api-contract';
import { destinationLabel, fromBaseUnits } from './agents-send.ts';
import { shortAddress } from './format.ts';
import { venueOfOperation } from './venues.ts';

/** What a managed wallet sent, in words: how much of what, from whom to whom. */

/** Symbol and decimals of an asset, from the portfolio of Agents; unknown once the wallet holds none. */
export type AssetInfo = ReadonlyMap<string, { symbol: string | null; decimals: number | null }>;

/** Deposits to and withdrawals from a venue move USDC (6 decimals), wherever the wallet holds it. */
const VENUE_USDC = { symbol: 'USDC', decimals: 6 };

export function operationAmount(operation: AgentOperationView, assets: AssetInfo): string {
  const info = assets.get(operation.asset) ?? (operation.kind === 'transfer' ? undefined : VENUE_USDC);
  const symbol = info?.symbol ?? shortAddress(operation.asset.split(/[/:]/).at(-1) ?? operation.asset);
  if (operation.amount === null) return symbol;
  if (info?.decimals === null || info?.decimals === undefined) return `${operation.amount} base units of ${symbol}`;
  return `${fromBaseUnits(operation.amount, info.decimals)} ${symbol}`;
}

/** Who sent and who received: a deposit goes to a venue, a withdrawal comes from it. */
export function operationEnds(
  operation: AgentOperationView,
  wallets: readonly ManagedWalletView[],
  book: readonly WithdrawalAddressView[],
): { from: string; to: string | undefined } {
  const wallet = wallets.find((w) => w.id === operation.walletId)?.name ?? 'Deleted wallet';
  const venue = venueOfOperation(operation)?.name ?? 'Venue';
  if (operation.kind === 'venue-deposit') return { from: wallet, to: venue };
  const receiver = destinationLabel(operation.destination, wallets, book);
  // A withdrawal goes back to its wallet; Arch can also pay another address (ADR 0060).
  if (operation.kind === 'venue-withdraw') return { from: venue, to: receiver ?? wallet };
  return { from: wallet, to: receiver };
}
