import {
  DEFAULT_SWAP_KEEP_BPS,
  type AssetId,
  type DecimalString,
  type DepositSwapStage,
  type OwnSwapPurpose,
  type OwnTransactionStatus,
  type SwapCoin,
} from '@defigents/core';
import { desc, sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';
import { swapCoins, swapFeeAccounts, swapFeeChoices, swapProviderChoices } from './schema/index.ts';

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

/** The operator's wallets, where our fee goes: the last choice of each, undefined until there is one. */
export interface SwapFeeWallets {
  /** In lower case: on the EVM networks, and for the services. */
  readonly evm: string | undefined;
  readonly solana: string | undefined;
  /** Where THORChain pays it, in RUNE (ADR 0068). */
  readonly thorchain: string | undefined;
}

export async function swapFeeWallets(db: Executor): Promise<SwapFeeWallets> {
  const wallet = sql<keyof SwapFeeWallets>`CASE WHEN ${swapFeeAccounts.address} LIKE '0x%' THEN 'evm'
    WHEN ${swapFeeAccounts.address} ~ '^thor1[02-9ac-hj-np-z]{38}$' THEN 'thorchain' ELSE 'solana' END`;
  const rows = await db
    .selectDistinctOn([wallet], { wallet, address: swapFeeAccounts.address })
    .from(swapFeeAccounts)
    .orderBy(wallet, desc(swapFeeAccounts.id));
  const last = (which: keyof SwapFeeWallets): string | undefined => rows.find((row) => row.wallet === which)?.address;
  return { evm: last('evm'), solana: last('solana'), thorchain: last('thorchain') };
}

/** Inside `withUser`; false when the user is not the platform's own account. */
export async function chooseSwapFeeAccount(tx: Transaction, address: string): Promise<boolean> {
  const result = await tx.execute<{ chosen: boolean }>(sql`SELECT app.choose_swap_fee_account(${address}) AS chosen`);
  return result.rows[0]?.chosen ?? false;
}

/** What came back to us of one coin, in its base units. */
export interface SwapKeptTotal {
  readonly asset: string;
  readonly swaps: number;
  readonly gas: string;
  /** Our fee, when it went to the gas wallet with the gas. */
  readonly fee: string;
  /** Our fee, when it went straight to the operator's wallet. */
  readonly sent: string;
}

/** Inside `withUser`; empty when the user is not the platform's own account. */
export async function swapKeptTotals(tx: Transaction): Promise<SwapKeptTotal[]> {
  const result = await tx.execute<{ asset: string; swaps: number; gas: string; fee: string; sent: string }>(
    sql`SELECT asset, swaps, gas::text, fee::text, sent::text FROM app.swap_kept_totals()`,
  );
  return result.rows.map(({ asset, swaps, gas, fee, sent }) => ({ asset, swaps, gas, fee, sent }));
}

/** A transaction of a swap through an address of ours whose cost is still to be read. */
export interface OwnSwapCostRef {
  readonly tenantId: string;
  readonly transactionId: number;
}

/** Of every workspace, the newest first. */
export async function ownSwapCostsDue(db: Executor, limit: number): Promise<OwnSwapCostRef[]> {
  const result = await db.execute<{ tenant_id: string; transaction_id: string }>(
    sql`SELECT tenant_id, transaction_id::text FROM app.own_swap_costs_due(${limit})`,
  );
  return result.rows.map((row) => ({ tenantId: row.tenant_id, transactionId: Number(row.transaction_id) }));
}

/** A swap through an address of ours with all that was sent for it. Times are ISO, dollars decimals as text. */
export interface OwnSwapLedgerLine {
  readonly swapId: string;
  readonly createdAt: Date;
  readonly seenAt: Date | null;
  readonly stage: DepositSwapStage;
  readonly sellAsset: AssetId;
  readonly buyAsset: AssetId;
  readonly sellAmount: string;
  readonly fromGasWallet: boolean;
  /** Of the coin sent, what was agreed to come to us: the gas put forward, and our fee. */
  readonly gasKept: string;
  readonly feeKept: string;
  /** The fee went to the operator's wallet, in a transaction of its own. */
  readonly feeApart: boolean;
  readonly transactions: readonly {
    readonly purpose: OwnSwapPurpose;
    readonly provider: string | null;
    readonly status: OwnTransactionStatus;
    readonly hash: string;
    readonly sentAt: string;
    readonly endedAt: string | null;
    readonly paidUsd: DecimalString | null;
    readonly amountUsd: DecimalString | null;
  }[];
  readonly hitches: readonly {
    readonly step: string;
    readonly reason: string;
    readonly message: string;
    readonly times: number;
    readonly firstAt: string;
    readonly lastAt: string;
  }[];
}

interface LedgerRow extends Record<string, unknown> {
  swap_id: string;
  created_at: string;
  seen_at: string | null;
  stage: DepositSwapStage;
  sell_asset: AssetId;
  buy_asset: AssetId;
  sell_amount: string;
  from_gas_wallet: boolean;
  gas_kept: string;
  fee_kept: string;
  fee_apart: boolean;
  transactions: OwnSwapLedgerLine['transactions'];
  hitches: OwnSwapLedgerLine['hitches'];
}

/** Inside `withUser`, the newest first; empty when the user is not the platform's own account. */
export async function ownSwapLedger(tx: Transaction, limit: number): Promise<OwnSwapLedgerLine[]> {
  const { rows } = await tx.execute<LedgerRow>(sql`SELECT * FROM app.own_swap_ledger(${limit})`);
  return rows.map((row) => ({
    swapId: row.swap_id,
    createdAt: new Date(row.created_at),
    seenAt: row.seen_at === null ? null : new Date(row.seen_at),
    stage: row.stage,
    sellAsset: row.sell_asset,
    buyAsset: row.buy_asset,
    sellAmount: row.sell_amount,
    fromGasWallet: row.from_gas_wallet,
    gasKept: row.gas_kept,
    feeKept: row.fee_kept,
    feeApart: row.fee_apart,
    transactions: row.transactions,
    hitches: row.hitches,
  }));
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
