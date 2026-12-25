import { createHash } from 'node:crypto';
import { SWAP_CHAINS, type AssetId, type ChainId, type LiveHoldingsReader, type WalletAddress } from '@defigents/core';
import { lookAtWalletData, type LookAtWalletResult } from '@defigents/jobs';
import { errorText, log } from '../log.ts';
import type { ChainHoldings, WalletRecord, WalletRef } from '../store.ts';
import { describeAssets, holdingsChange, snapshotChains, type JobDependencies } from './portfolio-jobs.ts';

/**
 * The live look at the managed wallets in view (ADR 0052). While a wallet's page is open, its networks
 * are read from their latest state every few seconds with one light call each, and compared with the
 * stored balances: the networks that differ get a real snapshot at once, with prices and history. The
 * hourly rounds stay the ones that find everything else.
 */

/** The networks a wallet does not use take turns: all of them are looked at every this many looks. */
const DORMANT_TURNS = 3;
/** Failed looks in a row after which a network rests (Blast is not on dRPC's free plan). */
const FAILURES_BEFORE_REST = 3;
const REST_MS = 30 * 60_000;
/** Snapshots that may miss what the node saw (an indexer some seconds behind) before it is let go. */
const SNAPSHOT_TRIES = 4;
/** The coins of a wallet in view are priced again after this long. */
const PRICES_EVERY_MS = 60_000;
/** How long the list of a network's well-known tokens is reused. */
const TOKENS_MS = 10 * 60_000;
/** A wallet nobody looked at for this long is forgotten. */
const IDLE_MS = 30 * 60_000;
/**
 * A difference under a hundred-thousandth of the balance is no movement: tokens that pay interest by
 * growing (Aave's) change at every block.
 */
const DRIFT = 100_000n;

type Held = ReadonlyMap<AssetId, bigint>;
const NOTHING: Held = new Map();

const WELL_KNOWN: ReadonlyMap<ChainId, readonly AssetId[]> = new Map(
  SWAP_CHAINS.map((c) => [c.chain, c.tokens.map((t) => t.asset)]),
);

/** A capability router's face: only the prices are needed. */
type Prices = JobDependencies['services']['prices'];

export interface LiveWalletDeps {
  /** In order of preference for each network. */
  readonly readers: readonly LiveHoldingsReader[];
  readonly portfolio: JobDependencies;
  /** Prices that are at most a minute old. */
  readonly prices: Prices;
  /** Non-spam tokens known on a network: what a wallet may have received. */
  readonly knownTokens: (chain: ChainId) => Promise<readonly AssetId[]>;
  /** A whole snapshot of the wallet, as soon as the queue can. */
  readonly snapshotNow: (ref: WalletRef) => Promise<void>;
  /** A history step on the networks whose balances changed. */
  readonly catchUpHistory: (ref: WalletRef, chains: readonly ChainId[]) => Promise<unknown>;
}

/** What the looks at one network of a wallet remember. */
interface Watched {
  /** What the node says where the stored balances never match it (staked SOL, which only they count). */
  accepted: Held | undefined;
  tries: number;
  failures: number;
  restUntil: number;
}

interface WatchedWallet {
  readonly chains: Map<ChainId, Watched>;
  turn: number;
  pricedAt: number | undefined;
  seenAt: number;
}

interface Reading {
  readonly chain: ChainId;
  readonly held: Held;
}

interface WalletLook {
  readonly holdings: ChainHoldings;
  readonly pricedAt: number | undefined;
  readonly changed: boolean;
  readonly read: number;
}

/** Whether an amount moved, drift aside. */
export function moved(before: bigint, now: bigint): boolean {
  const [less, more] = before < now ? [before, now] : [now, before];
  return (more - less) * DRIFT > more;
}

/** Whether what a node says differs from what is known, on the assets the node could read. */
export function differs(known: Held, held: Held): boolean {
  return [...held].some(([asset, raw]) => moved(known.get(asset) ?? 0n, raw));
}

/** One value for the stored balances of some wallets, whatever the order they come in. */
export function holdingsKey(wallets: readonly ChainHoldings[]): string {
  const lines = wallets.flatMap((chains) =>
    [...chains.values()].flatMap((held) => [...held].map(([asset, raw]) => `${asset}=${String(raw)}`)),
  );
  return createHash('sha256')
    .update(lines.toSorted((a, b) => a.localeCompare(b)).join('\n'))
    .digest('hex')
    .slice(0, 16);
}

/** The networks in use at every look, the others in turns. */
export function chainsOfTurn(family: readonly ChainId[], active: readonly ChainId[], turn: number): ChainId[] {
  const used = new Set(active);
  const others = family.filter((c) => !used.has(c)).filter((_, i) => i % DORMANT_TURNS === turn % DORMANT_TURNS);
  return [...family.filter((c) => used.has(c)), ...others];
}

export class LiveWallets {
  readonly #deps: LiveWalletDeps;
  readonly #wallets = new Map<string, WatchedWallet>();
  readonly #running = new Map<string, Promise<WalletLook | undefined>>();
  readonly #tokens = new Map<ChainId, { readonly at: number; readonly list: Promise<readonly AssetId[]> }>();

  constructor(deps: LiveWalletDeps) {
    this.#deps = deps;
  }

  async look(data: unknown): Promise<LookAtWalletResult> {
    const { tenantId, walletIds, full } = lookAtWalletData.parse(data);
    const refs = walletIds.map((walletId): WalletRef => ({ tenantId, walletId }));
    this.#forgetIdle();
    if (full) for (const ref of refs) await this.#deps.snapshotNow(ref);
    const looks = (await Promise.all(refs.map((ref) => this.#once(ref)))).filter((l) => l !== undefined);
    const priced = looks.flatMap((l) => l.pricedAt ?? []);
    return {
      holdings: holdingsKey(looks.map((l) => l.holdings)),
      pricedAt: priced.length === 0 ? null : Math.max(...priced),
      changed: looks.some((l) => l.changed),
      read: looks.reduce((sum, l) => sum + l.read, 0),
    };
  }

  /** Two looks at the same wallet at once are one. */
  #once(ref: WalletRef): Promise<WalletLook | undefined> {
    const running = this.#running.get(ref.walletId);
    if (running) return running;
    const look = this.#wallet(ref).finally(() => {
      this.#running.delete(ref.walletId);
    });
    this.#running.set(ref.walletId, look);
    return look;
  }

  async #wallet(ref: WalletRef): Promise<WalletLook | undefined> {
    const { store, services } = this.#deps.portfolio;
    const record = await store.loadWallet(ref);
    // Only wallets of Agents; a brand new one is having its first snapshot, which looks everywhere.
    if (!record?.managed || record.chainsCheckedAt === undefined) return undefined;
    const [stored, active] = await Promise.all([store.latestHoldings(ref), store.activeChains(ref)]);
    const wallet = this.#watched(ref.walletId);
    const chains = chainsOfTurn(services.familyChains(record.wallet), active, wallet.turn);
    wallet.turn += 1;
    const readings = await this.#read(record.wallet, chains, stored, wallet);
    const changed = readings.filter(({ chain, held }) =>
      differs(wallet.chains.get(chain)?.accepted ?? stored.get(chain) ?? NOTHING, held),
    );
    const after =
      changed.length === 0
        ? { holdings: stored, newAssets: false, changed: false }
        : await this.#store(record, changed, stored, wallet);
    await this.#price(after.holdings, wallet, after.newAssets);
    return { holdings: after.holdings, pricedAt: wallet.pricedAt, changed: after.changed, read: readings.length };
  }

  /** The networks that answered; one that keeps failing rests for a while. */
  async #read(
    address: WalletAddress,
    chains: readonly ChainId[],
    stored: ChainHoldings,
    wallet: WatchedWallet,
  ): Promise<Reading[]> {
    const now = this.#now();
    const looks = chains.map(async (chain): Promise<Reading | undefined> => {
      const watched = watchedChain(wallet, chain);
      if (watched.restUntil > now) return undefined;
      try {
        const held = await this.#readChain(address, chain, stored.get(chain) ?? NOTHING);
        watched.failures = 0;
        return { chain, held };
      } catch (error) {
        this.#failed(watched, chain, error);
        return undefined;
      }
    });
    return (await Promise.all(looks)).filter((r) => r !== undefined);
  }

  #failed(watched: Watched, chain: ChainId, error: unknown): void {
    watched.failures += 1;
    if (watched.failures < FAILURES_BEFORE_REST) return;
    watched.failures = 0;
    watched.restUntil = this.#now() + REST_MS;
    log.warn('live look: a network does not answer and rests', { chain, error: errorText(error) });
  }

  /** From the first reader that answers; the last one's failure when none does. */
  async #readChain(wallet: WalletAddress, chain: ChainId, stored: Held): Promise<Held> {
    const tokens = [...new Set([...stored.keys(), ...(await this.#tokensOf(chain))])];
    let failure: unknown = new Error(`no live reader for ${chain}`);
    for (const reader of this.#deps.readers.filter((r) => r.supportsChain(chain))) {
      try {
        return await reader.liveHoldings({ wallet, chain, tokens });
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  }

  /** The tokens a wallet may have received on a network: the best known ones, then those held by others. */
  #tokensOf(chain: ChainId): Promise<readonly AssetId[]> {
    const now = this.#now();
    const kept = this.#tokens.get(chain);
    if (kept && now - kept.at < TOKENS_MS) return kept.list;
    const known = WELL_KNOWN.get(chain) ?? [];
    const list = this.#deps.knownTokens(chain).then(
      (tokens) => [...known, ...tokens],
      () => known,
    );
    this.#tokens.set(chain, { at: now, list });
    return list;
  }

  /**
   * Snapshots the networks that changed and gives the balances as stored now. A snapshot that still
   * does not show what the node saw is tried again at the next looks, a few times.
   */
  async #store(
    record: WalletRecord,
    changed: readonly Reading[],
    stored: ChainHoldings,
    wallet: WatchedWallet,
  ): Promise<{ holdings: ChainHoldings; newAssets: boolean; changed: boolean }> {
    const report = await snapshotChains(
      record,
      changed.map((c) => c.chain),
      this.#deps.portfolio,
    );
    const holdings = new Map(stored);
    for (const chain of report.covered) {
      const balances = report.balances.filter((b) => b.chainId === chain && b.amount.raw !== 0n);
      holdings.set(chain, new Map(balances.map((b) => [b.assetId, b.amount.raw])));
    }
    for (const { chain, held } of changed) settle(watchedChain(wallet, chain), holdings.get(chain) ?? NOTHING, held);
    const change = holdingsChange(stored, report.covered, report.balances);
    log.info('live look: balances changed', { walletId: record.ref.walletId, chains: change.changed });
    // Best effort: the daily pass of the history reads it anyway.
    if (change.changed.length > 0) await this.#deps.catchUpHistory(record.ref, change.changed).catch(() => 0);
    return { holdings, newAssets: change.newAssets, changed: change.changed.length > 0 };
  }

  /** Prices of what the wallet holds, once a minute and as soon as it holds something new. */
  async #price(holdings: ChainHoldings, wallet: WatchedWallet, newAssets: boolean): Promise<void> {
    const now = this.#now();
    if (!newAssets && wallet.pricedAt !== undefined && now - wallet.pricedAt < PRICES_EVERY_MS) return;
    const { store } = this.#deps.portfolio;
    try {
      const held = [...holdings.values()].flatMap((chain) => [...chain.keys()]);
      const spam = await store.knownSpam(held);
      const assets = held.filter((asset) => !spam.has(asset));
      if (assets.length > 0) {
        const routed = await this.#deps.prices.getPrices(assets);
        await store.saveAssets(describeAssets(routed.assets));
        await store.savePrices(routed.prices);
      }
      wallet.pricedAt = now;
    } catch (error) {
      log.warn('live look: prices not read', { error: errorText(error) });
    }
  }

  #watched(walletId: string): WatchedWallet {
    const wallet = this.#wallets.get(walletId) ?? { chains: new Map(), turn: 0, pricedAt: undefined, seenAt: 0 };
    wallet.seenAt = this.#now();
    this.#wallets.set(walletId, wallet);
    return wallet;
  }

  #forgetIdle(): void {
    const oldest = this.#now() - IDLE_MS;
    for (const [id, wallet] of this.#wallets) if (wallet.seenAt < oldest) this.#wallets.delete(id);
  }

  #now(): number {
    return this.#deps.portfolio.clock.now();
  }
}

function watchedChain(wallet: WatchedWallet, chain: ChainId): Watched {
  const watched = wallet.chains.get(chain) ?? { accepted: undefined, tries: 0, failures: 0, restUntil: 0 };
  wallet.chains.set(chain, watched);
  return watched;
}

/** After a snapshot: the balances match the node, or are tried again, or the difference is accepted. */
function settle(watched: Watched, stored: Held, held: Held): void {
  const matches = !differs(stored, held);
  watched.tries = matches ? 0 : watched.tries + 1;
  if (matches) watched.accepted = undefined;
  if (watched.tries >= SNAPSHOT_TRIES) {
    watched.accepted = held;
    watched.tries = 0;
  }
}
