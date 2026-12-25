import {
  CEX_NAMESPACE,
  looksLikeSpam,
  MANUAL_COINS,
  MANUAL_NAMESPACE,
  REFERENCE_ASSETS,
  type AssetId,
  type AssetInfo,
  type Balance,
  type ChainId,
  type CoinDescriber,
  type Position,
  type PositionReport,
  type Price,
  type WalletAddress,
} from '@defigents/core';
import type { Clock, RoutedBalanceReport } from '@defigents/providers';
import { errorText, log } from '../log.ts';
import type { ChainHoldings, PortfolioStore, WalletRecord, WalletRef } from '../store.ts';
import type { VenueValueWallet } from './venue-values.ts';

/** The capability routers the jobs use (built in services.ts). */
export interface PortfolioServices {
  /** Every chain of the wallet's family the app can read, e.g. the EVM catalog for an `eip155` address. */
  familyChains(wallet: WalletAddress): readonly ChainId[];
  balances: { getBalances(wallet: WalletAddress, chains: readonly ChainId[]): Promise<RoutedBalanceReport> };
  activity: {
    getActivity(wallet: WalletAddress, chains: readonly ChainId[]): Promise<{ active: readonly ChainId[] }>;
  };
  prices: {
    getPrices(assets: readonly AssetId[]): Promise<{ prices: readonly Price[]; assets: readonly AssetInfo[] }>;
  };
  /** Staking and other positions (Fase 3); chains without a provider are simply not read. */
  positions?: { getPositions(wallet: WalletAddress, chains: readonly ChainId[]): Promise<PositionReport> };
  /** Names and logos of the coins held on exchanges, known only by their ticker (Fase 8a). */
  coins?: CoinDescriber;
  /** Exchange accounts (Fase 8a): read with the account's own key, not through the routers. */
  exchanges?: { read(ref: WalletRef): Promise<{ report: RoutedBalanceReport; positions: Position[] }> };
  /** The venue account of a managed wallet (Agents 3-10f): its value counts in the wallet's. */
  venueValues?: { record(wallet: VenueValueWallet): Promise<unknown> };
}

export interface JobDependencies {
  readonly store: PortfolioStore;
  readonly services: PortfolioServices;
  readonly clock: Clock;
  readonly discoveryIntervalMs: number;
}

export interface SnapshotSummary {
  /**
   * `manual`: a wallet of entries made by hand (ADR 0022), whose snapshot the API writes;
   * `exchange-off`: an exchange account while this worker cannot read exchanges.
   */
  readonly status: 'done' | 'missing-wallet' | 'manual' | 'exchange-off';
  readonly discovered: boolean;
  /** Chains whose holdings differ from the previous snapshot: their history has something new. */
  readonly changed: readonly ChainId[];
  /** A coin or token the previous snapshot did not hold: to be priced now. */
  readonly newAssets: boolean;
  readonly covered: number;
  readonly failed: number;
  readonly balances: number;
}

const PRICE_LOOKBACK_MS = 30 * 24 * 3_600_000;

const NOTHING = { discovered: false, changed: [], newAssets: false, covered: 0, failed: 0, balances: 0 } as const;

/**
 * Networks are looked for on the first snapshot, then once per interval. At every snapshot (the
 * hourly round and the refresh button) for a wallet of Agents, whose funds move to new networks
 * (sends, bridges, cross-chain swaps), and for a wallet that never held anything, since there is
 * nothing else to read: a new wallet gets its first funds after it was added. An emptied wallet
 * (every chain dormant) waits for the interval like the others.
 */
function isDiscoveryDue(record: WalletRecord, active: readonly ChainId[], now: number, intervalMs: number): boolean {
  if (record.managed || record.chainsCheckedAt === undefined) return true;
  if (active.length === 0 && !record.everHeld) return true;
  return now - record.chainsCheckedAt.getTime() >= intervalMs;
}

/**
 * Finds the chains where the wallet holds something real: its native coin or a token nobody judged
 * spam. A chain used once and emptied, or reached only by scam airdrops, is not worth reading every
 * hour: it turns dormant until a later discovery finds holdings there again. The broad balance scan
 * is returned so that the snapshot can reuse it instead of calling providers twice.
 */
async function discover(
  record: WalletRecord,
  deps: JobDependencies,
  chains: readonly ChainId[] = deps.services.familyChains(record.wallet),
): Promise<RoutedBalanceReport> {
  const scan = await deps.services.balances.getBalances(record.wallet, chains);
  const judged = new Map(describeAssets(scan.assets, scan.balances).map((a) => [a.assetId, a.spam === true]));
  const spam = await deps.store.knownSpam(scan.balances.map((b) => b.assetId));
  const found = new Map<ChainId, string>();
  for (const balance of scan.balances) {
    if (balance.amount.raw === 0n || found.has(balance.chainId)) continue;
    if (judged.get(balance.assetId) === true || spam.has(balance.assetId)) continue;
    found.set(balance.chainId, balance.provenance.source);
  }
  const active = [...found].map(([chainId, source]) => ({ chainId, source }));
  await deps.store.saveDiscovery(record.ref, { active, read: scan.covered }, new Date(deps.clock.now()));
  return scan;
}

/**
 * Asset rows to store: the descriptions providers gave, a minimal row for every held asset they
 * did not describe (native coins, so that the price job sees them) and the spam heuristic where no
 * provider gave a verdict (ADR 0012).
 */
export function describeAssets(assets: readonly AssetInfo[], balances: readonly Balance[] = []): AssetInfo[] {
  const described = new Set(assets.map((a) => a.assetId));
  const stubs = balances
    .filter((b) => !described.has(b.assetId) && described.add(b.assetId))
    .map((b): AssetInfo => ({ assetId: b.assetId, decimals: b.amount.decimals, provenance: b.provenance }));
  return [...assets, ...stubs].map((asset) =>
    asset.spam === undefined && looksLikeSpam(asset) ? { ...asset, spam: true } : asset,
  );
}

/**
 * The wallet's positions on the chains just read (Fase 3). A failure is logged and leaves the
 * previous positions: it never fails the balance snapshot.
 */
async function snapshotPositions(
  record: WalletRecord,
  chains: readonly ChainId[],
  deps: JobDependencies,
): Promise<void> {
  if (!deps.services.positions || chains.length === 0) return;
  try {
    const report = await deps.services.positions.getPositions(record.wallet, chains);
    for (const { chainId, reason } of report.failed) {
      log.warn('positions of a chain not read', { walletId: record.ref.walletId, chainId, reason });
    }
    // Before the positions: their tokens get a symbol and, from the price job, a price.
    if (report.assets && report.assets.length > 0) await deps.store.saveAssets(describeAssets(report.assets));
    await deps.store.savePositions(record.ref, report.covered, report.positions, 'positions', report.unread);
  } catch (error) {
    log.warn('positions not read', { walletId: record.ref.walletId, error: errorText(error) });
  }
}

/**
 * The value of a managed wallet's venue accounts (Agents 3-10f): the ones at the address just read. A
 * failure is logged: it never fails the balance snapshot.
 */
async function snapshotVenueValue(record: WalletRecord, deps: JobDependencies): Promise<void> {
  const venueValues = deps.services.venueValues;
  if (!venueValues || record.managedWalletId === undefined) return;
  try {
    await venueValues.record({
      tenantId: record.ref.tenantId,
      managedWalletId: record.managedWalletId,
      namespace: record.wallet.namespace,
      address: record.wallet.address,
    });
  } catch (error) {
    log.warn('venue account value not read', { walletId: record.ref.walletId, error: errorText(error) });
  }
}

/** An exchange account's wallet (Fase 8a): its holdings as one snapshot, its Earn as positions. */
async function snapshotExchange(record: WalletRecord, deps: JobDependencies): Promise<SnapshotSummary> {
  const exchanges = deps.services.exchanges;
  if (!exchanges) return { ...NOTHING, status: 'exchange-off' };
  const { report, positions } = await exchanges.read(record.ref);
  await deps.store.saveAssets(report.assets);
  await deps.store.saveSnapshot(record.ref, {
    ts: new Date(deps.clock.now()),
    balances: report.balances,
    covered: report.covered,
    failed: report.failed,
    sources: report.sources,
  });
  await deps.store.savePositions(record.ref, report.covered, positions, 'exchange');
  // Exchanges have no history to read: nothing is compared.
  return {
    ...NOTHING,
    status: 'done',
    covered: report.covered.length,
    failed: report.failed.length,
    balances: report.balances.length,
  };
}

function sameHoldings(a: ReadonlyMap<AssetId, bigint> | undefined, b: ReadonlyMap<AssetId, bigint>): boolean {
  const before = a ?? new Map<AssetId, bigint>();
  return before.size === b.size && [...b].every(([asset, raw]) => before.get(asset) === raw);
}

/**
 * What changed since the previous snapshot, on the chains read this time (a chain that failed
 * keeps its previous values, so it did not change): the chains whose holdings differ, and
 * whether a coin or token appeared.
 */
export function holdingsChange(
  previous: ChainHoldings,
  covered: readonly ChainId[],
  balances: readonly Balance[],
): { changed: ChainId[]; newAssets: boolean } {
  const now = new Map<ChainId, Map<AssetId, bigint>>(covered.map((chain) => [chain, new Map()]));
  for (const b of balances) if (b.amount.raw !== 0n) now.get(b.chainId)?.set(b.assetId, b.amount.raw);
  const changed = [...now].filter(([chain, held]) => !sameHoldings(previous.get(chain), held)).map(([c]) => c);
  const newAssets = [...now].some(([chain, held]) =>
    [...held.keys()].some((a) => previous.get(chain)?.has(a) !== true),
  );
  return { changed, newAssets };
}

async function saveReport(ref: WalletRef, report: RoutedBalanceReport, ts: Date, deps: JobDependencies): Promise<void> {
  await deps.store.saveAssets(describeAssets(report.assets, report.balances));
  await deps.store.saveSnapshot(ref, {
    ts,
    balances: report.balances,
    covered: report.covered,
    failed: report.failed,
    sources: report.sources,
  });
}

/**
 * A snapshot of some networks of a wallet of Agents, the ones a live look saw change (ADR 0052): the
 * others keep the values they had, and a dormant one that holds something again becomes active.
 */
export async function snapshotChains(
  record: WalletRecord,
  chains: readonly ChainId[],
  deps: JobDependencies,
): Promise<RoutedBalanceReport> {
  const ts = new Date(deps.clock.now());
  const report = await discover(record, deps, chains);
  await saveReport(record.ref, report, ts, deps);
  return report;
}

/** What a snapshot was asked for beyond its routine. */
export interface SnapshotOptions {
  /** Search all the family's networks now, dormant ones included (the refresh button). */
  readonly discover?: boolean | undefined;
}

/**
 * One balance snapshot of one wallet, discovering its chains first when due or asked (ADR 0008).
 */
export async function snapshotWallet(
  ref: WalletRef,
  deps: JobDependencies,
  options: SnapshotOptions = {},
): Promise<SnapshotSummary> {
  const record = await deps.store.loadWallet(ref);
  if (!record) return { ...NOTHING, status: 'missing-wallet' };
  // No network to read: an empty snapshot would hide the entries.
  if (record.wallet.namespace === MANUAL_NAMESPACE) {
    return { ...NOTHING, status: 'manual' };
  }
  if (record.wallet.namespace === CEX_NAMESPACE) return snapshotExchange(record, deps);
  const now = deps.clock.now();
  const chains = await deps.store.activeChains(ref);
  const discovered = options.discover === true || isDiscoveryDue(record, chains, now, deps.discoveryIntervalMs);
  const report = discovered
    ? await discover(record, deps)
    : await deps.services.balances.getBalances(record.wallet, chains);
  const change = holdingsChange(await deps.store.latestHoldings(ref), report.covered, report.balances);
  await saveReport(ref, report, new Date(now), deps);
  await snapshotPositions(record, report.covered, deps);
  await snapshotVenueValue(record, deps);
  return {
    status: 'done',
    discovered,
    ...change,
    covered: report.covered.length,
    failed: report.failed.length,
    balances: report.balances.length,
  };
}

/** Prices every non-spam asset seen recently and stores names and logos found on the way. */
/** Assets judged by the heuristic per price round: bounded, the sweep catches up over a few rounds. */
const SPAM_SWEEP_LIMIT = 2000;

/**
 * Applies the spam heuristic to assets nobody judged yet: rules improve over time (lookalike
 * tickers, ADR 0017), and tokens no longer held are otherwise never described again.
 */
export async function sweepSpam(store: Pick<PortfolioStore, 'unjudgedAssets' | 'saveAssets'>): Promise<number> {
  const flagged = describeAssets(await store.unjudgedAssets(SPAM_SWEEP_LIMIT)).filter((a) => a.spam === true);
  if (flagged.length > 0) await store.saveAssets(flagged);
  return flagged.length;
}

export async function refreshPrices(deps: Pick<JobDependencies, 'store' | 'services' | 'clock'>): Promise<number> {
  await sweepSpam(deps.store);
  const since = new Date(deps.clock.now() - PRICE_LOOKBACK_MS);
  // Coins entered by hand are priced whether or not a wallet moved them lately (ADR 0022), and so
  // are the euro and bitcoin references the totals can be shown in.
  const assets = [
    ...new Set([
      ...(await deps.store.assetsToPrice(since)),
      ...MANUAL_COINS.map((c) => c.assetId),
      ...REFERENCE_ASSETS,
    ]),
  ];
  const routed = await deps.services.prices.getPrices(assets);
  await deps.store.saveAssets(describeAssets(routed.assets));
  await deps.store.savePrices(routed.prices);
  await describeExchangeCoins(deps);
  return routed.prices.length;
}

/**
 * Coins held on an exchange have only a ticker: their name and logo are looked up once they have a
 * price (to tell apart two coins of the same ticker). Never fails the price round.
 */
async function describeExchangeCoins(deps: Pick<JobDependencies, 'store' | 'services' | 'clock'>): Promise<void> {
  const describer = deps.services.coins;
  if (!describer) return;
  try {
    const coins = await deps.store.exchangeCoinsToDescribe();
    if (coins.length === 0) return;
    const found = new Map((await describer.describe(coins)).map((c) => [c.symbol, c]));
    const provenance = { source: describer.id, fetchedAt: new Date(deps.clock.now()) };
    await deps.store.saveAssets(
      coins.flatMap((c) => {
        const info = found.get(c.symbol);
        return info ? [{ assetId: c.assetId, name: info.name, logoUrl: info.logoUrl, provenance }] : [];
      }),
    );
  } catch (error) {
    log.warn('exchange coins not described', { error: errorText(error) });
  }
}

/**
 * Delays that spread `count` jobs evenly over `windowMs`, so that snapshots never hit providers
 * in a burst (Alchemy throughput warnings in the spikes).
 */
export function spreadDelays(count: number, windowMs: number): number[] {
  if (count <= 0) return [];
  const step = Math.floor(windowMs / count);
  return Array.from({ length: count }, (_, i) => i * step);
}
