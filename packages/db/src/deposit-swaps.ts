import { DEFAULT_SWAP_KEEP_BPS, type AssetId, type SwapCoin } from '@defigents/core';
import { desc, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { swapCoins, swapFeeChoices, swapFeeWallets, swapProviderChoices } from './schema/index.ts';

/** Swaps with a deposit address (ADR 0056): which ones to ask about, and what we keep of each. */
type Executor = Database | Transaction;

export interface DepositSwapRef {
  readonly tenantId: string;
  readonly swapId: string;
}

/** The swaps of every workspace whose service is to be asked now, the longest waiting first. */
export async function depositSwapsDue(db: Executor, limit: number): Promise<DepositSwapRef[]> {
  const result = await db.execute<{ tenant_id: string; swap_id: string }>(
    sql`SELECT tenant_id, swap_id FROM app.deposit_swaps_due(${limit})`,
  );
  return result.rows.map((row) => ({ tenantId: row.tenant_id, swapId: row.swap_id }));
}

/**
 * The swaps through addresses of ours to be moved on now (ADR 0063), the longest waiting first. Whoever gets one has
 * it for `leaseSeconds`: nobody else is given it meanwhile, and if they stop halfway it comes back by itself.
 */
export async function claimOwnSwaps(db: Executor, limit: number, leaseSeconds: number): Promise<DepositSwapRef[]> {
  const result = await db.execute<{ tenant_id: string; swap_id: string }>(
    sql`SELECT tenant_id, swap_id FROM app.claim_own_swaps(${limit}, ${leaseSeconds})`,
  );
  return result.rows.map((row) => ({ tenantId: row.tenant_id, swapId: row.swap_id }));
}

/** What stays with us, in basis points: the operator's last choice. */
export async function swapKeepBps(db: Executor): Promise<number> {
  const [last] = await db
    .select({ keepBps: swapFeeChoices.keepBps })
    .from(swapFeeChoices)
    .orderBy(desc(swapFeeChoices.id))
    .limit(1);
  return last?.keepBps ?? DEFAULT_SWAP_KEEP_BPS;
}

/** Inside `withUser`; false when the user is not the platform's own account. */
export async function chooseSwapFee(tx: Transaction, keepBps: number): Promise<boolean> {
  const result = await tx.execute<{ chosen: boolean }>(sql`SELECT app.choose_swap_fee(${keepBps}) AS chosen`);
  return result.rows[0]?.chosen ?? false;
}

/** Where what stays with us arrives, by family of networks; none until the operator writes one. */
export interface SwapFeeWallets {
  readonly evm: string | null;
  readonly solana: string | null;
}

const FEE_WALLET_FAMILIES = { evm: 'eip155', solana: 'solana' } as const;

export async function readSwapFeeWallets(db: Executor): Promise<SwapFeeWallets> {
  const w = swapFeeWallets;
  const newest = await db
    .selectDistinctOn([w.family], { family: w.family, address: w.address })
    .from(w)
    .orderBy(w.family, desc(w.id));
  const of = (family: string): string | null => newest.find((wallet) => wallet.family === family)?.address ?? null;
  return { evm: of(FEE_WALLET_FAMILIES.evm), solana: of(FEE_WALLET_FAMILIES.solana) };
}

/** Inside `withUser`; false when the user is not the platform's own account. */
export async function chooseSwapFeeWallet(
  tx: Transaction,
  family: keyof SwapFeeWallets,
  address: string,
): Promise<boolean> {
  const result = await tx.execute<{ chosen: boolean }>(
    sql`SELECT app.choose_swap_fee_wallet(${FEE_WALLET_FAMILIES[family]}, ${address}) AS chosen`,
  );
  return result.rows[0]?.chosen ?? false;
}

/** What reached those addresses of one coin, in its base units. */
export interface SwapKeptTotal {
  readonly asset: string;
  readonly swaps: number;
  readonly gas: string;
  readonly fee: string;
}

/** Inside `withUser`; empty when the user is not the platform's own account. */
export async function swapKeptTotals(tx: Transaction): Promise<SwapKeptTotal[]> {
  const result = await tx.execute<{ asset: string; swaps: number; gas: string; fee: string }>(
    sql`SELECT asset, swaps, gas::text, fee::text FROM app.swap_kept_totals()`,
  );
  return result.rows.map(({ asset, swaps, gas, fee }) => ({ asset, swaps, gas, fee }));
}

/** The services and routes the operator turned off: their newest choice says so. */
export async function swapProvidersOff(db: Executor): Promise<string[]> {
  const c = swapProviderChoices;
  const newest = await db
    .selectDistinctOn([c.provider], { provider: c.provider, enabled: c.enabled })
    .from(c)
    .orderBy(c.provider, desc(c.id));
  return newest.filter((choice) => !choice.enabled).map((choice) => choice.provider);
}

/** Inside `withUser`; false when the user is not the platform's own account. */
export async function chooseSwapProvider(tx: Transaction, provider: string, enabled: boolean): Promise<boolean> {
  const result = await tx.execute<{ chosen: boolean }>(
    sql`SELECT app.choose_swap_provider(${provider}, ${enabled}) AS chosen`,
  );
  return result.rows[0]?.chosen ?? false;
}

/** Every coin of the services' lists, as last saved. */
export async function savedSwapCoins(db: Executor): Promise<SwapCoin[]> {
  const { asset, symbol, decimals, network, logoUrl, names, offeredBy, takenBy, verified } = swapCoins;
  const columns = { asset, symbol, decimals, network, logoUrl, names, offeredBy, takenBy, verified };
  const rows = await db.select(columns).from(swapCoins);
  return rows.map((row) => ({ ...row, asset: row.asset as AssetId }));
}

/** Saves the coins of the lists; the decimals of one already there never change. Returns the rows written. */
export async function saveSwapCoins(db: Executor, coins: readonly SwapCoin[]): Promise<number> {
  const payload = coins.map((c) => ({
    asset: c.asset,
    symbol: c.symbol,
    decimals: c.decimals,
    network: c.network,
    logo_url: c.logoUrl,
    names: c.names,
    offered_by: c.offeredBy,
    taken_by: c.takenBy,
    verified: c.verified,
  }));
  const result = await db.execute<{ written: number }>(
    sql`SELECT app.save_swap_coins(${JSON.stringify(payload)}::jsonb) AS written`,
  );
  return result.rows[0]?.written ?? 0;
}
