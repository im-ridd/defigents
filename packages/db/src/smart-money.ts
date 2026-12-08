import { sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.ts';

/**
 * Typed wrappers around the smart money definer functions of migrations 0060, 0062 and 0064 (ADR 0032, 0033): the app
 * role reads the global tables, and writes them only through these functions. Numbers are exact
 * decimal strings (ADR 0003).
 */
type Executor = Database | Transaction;

export interface PerpPositionRecord {
  readonly asset: string;
  readonly side: 'long' | 'short';
  readonly size: string;
  readonly entryPrice: string | null;
  readonly value: string;
  readonly unrealizedPnl: string;
  readonly leverage: string | null;
  readonly liquidationPrice: string | null;
}

export interface PerpMoveRecord {
  readonly ts: Date;
  /** The order id. */
  readonly ref: string;
  readonly kind: 'open' | 'increase' | 'reduce' | 'close' | 'flip';
  readonly asset: string;
  readonly side: 'long' | 'short';
  readonly quantity: string;
  readonly price: string;
  readonly valueUsd: string;
  readonly positionAfter: string;
  readonly realizedPnl: string;
  readonly fee: string;
  readonly hash: string;
}

export interface TraderCandidateRecord {
  readonly address: string;
  readonly displayName: string | null;
  readonly accountValue: string;
  readonly pnlDay: string;
  readonly roiDay: string;
  readonly pnlWeek: string;
  readonly roiWeek: string;
  readonly pnlMonth: string;
  readonly roiMonth: string;
  readonly volumeMonth: string;
  readonly pnlAllTime: string;
  readonly roiAllTime: string;
  readonly volumeAllTime: string;
  /** Position in the analysis order; null when it is not analysed. */
  readonly analysisRank: number | null;
  /** Set when the address is a vault of the venue. */
  readonly vault: CandidateVaultRecord | null;
}

export interface CandidateVaultRecord {
  readonly name: string;
  readonly leader: string;
  readonly tvl: string;
  readonly apr: string;
}

export interface CandidateAnalysisRecord {
  readonly positiveFortnights: number;
  readonly fortnights: number;
  readonly return30d: string | null;
  readonly return90d: string | null;
  readonly maxDrawdown: string | null;
  readonly direction: 'long' | 'short' | 'neutral' | 'flat';
  readonly leverage: string | null;
  readonly openPositions: number;
  readonly style: string;
  readonly fillsPerDay: string;
  readonly medianHoldHours: string | null;
  readonly makerShare: string | null;
}

async function written(db: Executor, query: ReturnType<typeof sql>): Promise<number> {
  const result = await db.execute<{ written: number }>(query);
  return result.rows[0]?.written ?? 0;
}

/** Addresses at least one workspace follows (never who follows them). */
export async function trackedFollowed(db: Executor): Promise<string[]> {
  const result = await db.execute<{ address: string }>(sql`select address from app.tracked_followed()`);
  return result.rows.map((r) => r.address);
}

/** The Hyperliquid account as read now; its positions replace the stored ones. Returns positions written. */
export function savePerpAccount(
  db: Executor,
  address: string,
  accountValue: string,
  positions: readonly PerpPositionRecord[],
): Promise<number> {
  const payload = positions.map((p) => ({
    asset: p.asset,
    side: p.side,
    size: p.size,
    entry_price: p.entryPrice,
    value: p.value,
    unrealized_pnl: p.unrealizedPnl,
    leverage: p.leverage,
    liquidation_price: p.liquidationPrice,
  }));
  return written(
    db,
    sql`select app.save_perp_account(${address}, ${accountValue}::numeric, ${JSON.stringify(payload)}::jsonb) as written`,
  );
}

/**
 * New moves, and the time to read fills from next time (null keeps the stored one). A move already
 * stored is kept. Returns the moves written.
 */
export function recordPerpMoves(
  db: Executor,
  address: string,
  moves: readonly PerpMoveRecord[],
  cursor: Date | null,
): Promise<number> {
  const payload = moves.map((m) => ({
    ts: m.ts.toISOString(),
    ref: m.ref,
    kind: m.kind,
    asset: m.asset,
    side: m.side,
    quantity: m.quantity,
    price: m.price,
    value_usd: m.valueUsd,
    position_after: m.positionAfter,
    realized_pnl: m.realizedPnl,
    fee: m.fee,
    hash: m.hash,
  }));
  return written(
    db,
    sql`select app.record_perp_moves(${address}, ${JSON.stringify(payload)}::jsonb,
      ${cursor?.toISOString() ?? null}::timestamptz) as written`,
  );
}

/** Curves per window as `[[ms, accountValue, pnl], ...]`, and the PnL of the last 7 and 30 days. */
export async function savePerpCurves(
  db: Executor,
  address: string,
  curves: Readonly<Record<string, readonly (readonly [number, string, string])[]>>,
  pnlWeek: string | null,
  pnlMonth: string | null,
): Promise<void> {
  await db.execute(
    sql`select app.save_perp_curves(${address}, ${JSON.stringify(curves)}::jsonb, ${pnlWeek}::numeric,
      ${pnlMonth}::numeric)`,
  );
}

export async function recordTrackerError(db: Executor, address: string, error: string): Promise<void> {
  await db.execute(sql`select app.record_tracker_error(${address}, ${error})`);
}

/** Today's candidates: the others are removed, the analysis of those kept stays. Returns rows written. */
export function replaceTraderCandidates(db: Executor, candidates: readonly TraderCandidateRecord[]): Promise<number> {
  const payload = candidates.map((c) => ({
    address: c.address,
    display_name: c.displayName,
    account_value: c.accountValue,
    pnl_day: c.pnlDay,
    roi_day: c.roiDay,
    pnl_week: c.pnlWeek,
    roi_week: c.roiWeek,
    pnl_month: c.pnlMonth,
    roi_month: c.roiMonth,
    volume_month: c.volumeMonth,
    pnl_all_time: c.pnlAllTime,
    roi_all_time: c.roiAllTime,
    volume_all_time: c.volumeAllTime,
    analysis_rank: c.analysisRank,
    vault_name: c.vault?.name ?? null,
    vault_leader: c.vault?.leader ?? null,
    vault_tvl: c.vault?.tvl ?? null,
    vault_apr: c.vault?.apr ?? null,
  }));
  return written(db, sql`select app.replace_trader_candidates(${JSON.stringify(payload)}::jsonb) as written`);
}

export async function saveCandidateAnalysis(
  db: Executor,
  address: string,
  analysis: CandidateAnalysisRecord,
): Promise<void> {
  const payload = {
    positive_fortnights: analysis.positiveFortnights,
    fortnights: analysis.fortnights,
    return_30d: analysis.return30d,
    return_90d: analysis.return90d,
    max_drawdown: analysis.maxDrawdown,
    direction: analysis.direction,
    leverage: analysis.leverage,
    open_positions: analysis.openPositions,
    style: analysis.style,
    fills_per_day: analysis.fillsPerDay,
    median_hold_hours: analysis.medianHoldHours,
    maker_share: analysis.makerShare,
  };
  await db.execute(sql`select app.save_candidate_analysis(${address}, ${JSON.stringify(payload)}::jsonb)`);
}

export async function recordCandidateError(db: Executor, address: string, error: string): Promise<void> {
  await db.execute(sql`select app.record_candidate_error(${address}, ${error})`);
}

export interface TrackedBalanceRecord {
  readonly chainId: string;
  readonly asset: string;
  readonly quantity: string;
  readonly priceUsd: string | null;
  readonly valueUsd: string | null;
}

export interface EvmMoveRecord {
  readonly ts: Date;
  /** Unique within the address and chain: the transaction hash and the asset. */
  readonly ref: string;
  readonly kind: 'swap' | 'send' | 'receive';
  readonly asset: string;
  /** Signed: negative left the wallet. */
  readonly quantity: string;
  readonly price: string | null;
  readonly valueUsd: string | null;
  readonly hash: string;
  /** The USD value uses a later price than the moment of the move. */
  readonly approximate: boolean;
}

export interface SmartMoneyListRecord {
  readonly scope: 'hyperliquid' | 'evm';
  readonly address: string;
  readonly label: string | null;
  readonly pnlUsd: string;
  readonly roi: string | null;
  readonly trades: number | null;
  readonly rank: number;
}

export async function saveTrackedChains(db: Executor, address: string, chains: readonly string[]): Promise<void> {
  const literal = '{' + chains.join(',') + '}';
  await db.execute(sql`select app.save_tracked_chains(${address}, ${literal}::text[])`);
}

/** The EVM balances as read now; they replace the stored ones. Returns the balances written. */
export function saveTrackedBalances(
  db: Executor,
  address: string,
  balances: readonly TrackedBalanceRecord[],
): Promise<number> {
  const payload = balances.map((b) => ({
    chain_id: b.chainId,
    asset: b.asset,
    quantity: b.quantity,
    price_usd: b.priceUsd,
    value_usd: b.valueUsd,
  }));
  return written(db, sql`select app.save_tracked_balances(${address}, ${JSON.stringify(payload)}::jsonb) as written`);
}

/** One history step on a chain: its moves (a move already stored is kept) and the adapter's state. */
export function recordEvmMoves(
  db: Executor,
  address: string,
  chain: string,
  moves: readonly EvmMoveRecord[],
  step: { readonly state: string; readonly complete: boolean },
): Promise<number> {
  const payload = moves.map((m) => ({
    ts: m.ts.toISOString(),
    ref: m.ref,
    kind: m.kind,
    asset: m.asset,
    quantity: m.quantity,
    price: m.price,
    value_usd: m.valueUsd,
    hash: m.hash,
    approximate: m.approximate,
  }));
  return written(
    db,
    sql`select app.record_evm_moves(${address}, ${chain}, ${JSON.stringify(payload)}::jsonb, ${step.state},
      ${step.complete}) as written`,
  );
}

/** A failed EVM reading: a chain's history step, or (chain null) the chains or the balances. */
export async function recordEvmError(
  db: Executor,
  address: string,
  chain: string | null,
  error: string,
): Promise<void> {
  await db.execute(sql`select app.record_evm_error(${address}, ${chain}, ${error})`);
}

/** Today's list of a source (Nansen); an empty list keeps the previous one. Returns rows written. */
export function replaceSmartMoneyList(
  db: Executor,
  source: string,
  traders: readonly SmartMoneyListRecord[],
): Promise<number> {
  const payload = traders.map((t) => ({
    scope: t.scope,
    address: t.address,
    label: t.label,
    pnl_usd: t.pnlUsd,
    roi: t.roi,
    trades: t.trades,
    rank: t.rank,
  }));
  return written(db, sql`select app.replace_smart_money_list(${source}, ${JSON.stringify(payload)}::jsonb) as written`);
}

/** A position of one of the best analysed candidates, with the account it weighs on (SM-2b). */
export interface CandidatePositionRecord {
  readonly address: string;
  readonly asset: string;
  readonly side: 'long' | 'short';
  readonly size: string;
  readonly entryPrice: string | null;
  readonly value: string;
  readonly unrealizedPnl: string;
  readonly leverage: string | null;
  readonly accountValue: string;
}

/** The cohort's positions as read now, replacing every stored one. Returns positions written. */
export function replaceCandidatePositions(
  db: Executor,
  positions: readonly CandidatePositionRecord[],
): Promise<number> {
  const payload = positions.map((p) => ({
    address: p.address,
    asset: p.asset,
    side: p.side,
    size: p.size,
    entry_price: p.entryPrice,
    value: p.value,
    unrealized_pnl: p.unrealizedPnl,
    leverage: p.leverage,
    account_value: p.accountValue,
  }));
  return written(db, sql`select app.replace_candidate_positions(${JSON.stringify(payload)}::jsonb) as written`);
}

/** How a cohort is positioned on one coin. */
export interface PositioningRecord {
  readonly asset: string;
  readonly longs: number;
  readonly shorts: number;
  readonly longUsd: string;
  readonly shortUsd: string;
}

/**
 * How a cohort of `traders` is positioned in the hour of `at`: replaces that hour's rows (the last
 * reading of the hour wins). Returns rows written.
 */
export function recordPositioning(
  db: Executor,
  at: Date,
  cohort: 'top',
  traders: number,
  coins: readonly PositioningRecord[],
): Promise<number> {
  const payload = coins.map((c) => ({
    asset: c.asset,
    longs: c.longs,
    shorts: c.shorts,
    long_usd: c.longUsd,
    short_usd: c.shortUsd,
  }));
  return written(
    db,
    sql`select app.record_positioning(${at.toISOString()}::timestamptz, ${cohort}, ${traders}::integer,
      ${JSON.stringify(payload)}::jsonb) as written`,
  );
}
