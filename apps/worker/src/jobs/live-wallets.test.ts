import {
  amount,
  assetId,
  decimal,
  evmChainId,
  nativeAssetId,
  walletAddress,
  type AssetId,
  type ChainId,
  type LiveHoldingsReader,
  type Price,
} from '@defigents/core';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import type { Discovery, Snapshot, WalletRecord, WalletRef } from '../store.ts';
import { chainsOfTurn, differs, holdingsKey, LiveWallets, moved } from './live-wallets.ts';
import type { JobDependencies } from './portfolio-jobs.ts';

const ETHEREUM = evmChainId(1);
const ARBITRUM = evmChainId(42161);
const BASE = evmChainId(8453);
const BLAST = evmChainId(81457);
const ETH = nativeAssetId(ETHEREUM, 60);
const USDC_BASE = assetId(BASE, 'erc20', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
const REF: WalletRef = {
  tenantId: '00000000-0000-4000-8000-000000000001',
  walletId: '00000000-0000-4000-8000-000000000002',
};
const LOOK = { tenantId: REF.tenantId, walletIds: [REF.walletId], full: false };

type Amounts = Map<AssetId, bigint>;

const chainOf = (asset: AssetId): ChainId => asset.slice(0, asset.indexOf('/')) as ChainId;

/**
 * A wallet of Agents that uses Ethereum, on a family of four networks. `node` is what the nodes say,
 * `indexed` what the snapshot's provider says: the same unless a test makes it late.
 */
class World {
  readonly clock = new ManualClock();
  readonly node: Amounts = new Map([[ETH, 1000n]]);
  indexed: Amounts | undefined;
  /** Networks whose node does not answer. */
  readonly down = new Set<ChainId>();
  readonly asked: ChainId[] = [];
  readonly tokensAsked = new Map<ChainId, readonly AssetId[]>();
  readonly snapshots: Snapshot[] = [];
  readonly discoveries: Discovery[] = [];
  readonly priced: (readonly AssetId[])[] = [];
  readonly saved: Price[] = [];
  readonly history: (readonly ChainId[])[] = [];
  readonly full: string[] = [];
  readonly spam = new Set<AssetId>();
  record: WalletRecord | undefined = {
    ref: REF,
    wallet: walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'),
    chainsCheckedAt: new Date(0),
    managed: true,
    managedWalletId: '00000000-0000-4000-8000-000000000003',
    everHeld: true,
  };
  readonly #stored: Map<ChainId, Amounts>;
  readonly live: LiveWallets;

  constructor(storedEth = 1000n) {
    this.#stored = new Map([[ETHEREUM, new Map([[ETH, storedEth]])]]);
    const reader: LiveHoldingsReader = {
      id: 'node',
      supportsChain: () => true,
      liveHoldings: ({ chain, tokens }) => {
        this.asked.push(chain);
        this.tokensAsked.set(chain, tokens);
        if (this.down.has(chain)) return Promise.reject(new Error('no answer'));
        const assets = [nativeAssetId(chain, 60), ...tokens];
        return Promise.resolve(new Map(assets.map((a) => [a, this.node.get(a) ?? 0n])));
      },
    };
    this.live = new LiveWallets({
      readers: [reader],
      portfolio: this.#portfolio(),
      prices: {
        getPrices: (assets) => {
          this.priced.push(assets);
          const provenance = { source: 'test', fetchedAt: new Date(this.clock.now()) };
          const prices = assets.map((assetId) => ({ assetId, usd: decimal('1'), provenance }));
          return Promise.resolve({ prices, assets: [] });
        },
      },
      knownTokens: () => Promise.resolve([]),
      snapshotNow: (ref) => {
        this.full.push(ref.walletId);
        return Promise.resolve();
      },
      catchUpHistory: (_ref, chains) => {
        this.history.push(chains);
        return Promise.resolve(chains.length);
      },
    });
  }

  #portfolio(): JobDependencies {
    const deps = {
      store: {
        loadWallet: () => Promise.resolve(this.record),
        activeChains: () => Promise.resolve([ETHEREUM]),
        latestHoldings: () => Promise.resolve(new Map(this.#stored)),
        knownSpam: (assets: readonly AssetId[]) => Promise.resolve(new Set(assets.filter((a) => this.spam.has(a)))),
        saveDiscovery: (_ref: WalletRef, discovery: Discovery) => {
          this.discoveries.push(discovery);
          return Promise.resolve();
        },
        saveAssets: () => Promise.resolve(),
        savePrices: (prices: readonly Price[]) => {
          this.saved.push(...prices);
          return Promise.resolve();
        },
        saveSnapshot: (_ref: WalletRef, snapshot: Snapshot) => {
          this.snapshots.push(snapshot);
          for (const chain of snapshot.covered) {
            const held = snapshot.balances.filter((b) => b.chainId === chain);
            this.#stored.set(chain, new Map(held.map((b) => [b.assetId, b.amount.raw])));
          }
          return Promise.resolve();
        },
      },
      services: {
        familyChains: () => [ETHEREUM, ARBITRUM, BASE, BLAST],
        balances: {
          getBalances: (_wallet: unknown, chains: readonly ChainId[]) => {
            const provenance = { source: 'indexer', fetchedAt: new Date(this.clock.now()) };
            const held = [...(this.indexed ?? this.node)].filter(([a, raw]) => raw > 0n && chains.includes(chainOf(a)));
            const balances = held.map(([assetId, raw]) => ({
              chainId: chainOf(assetId),
              assetId,
              amount: amount(raw, 18),
              provenance,
            }));
            return Promise.resolve({ balances, assets: [], covered: chains, failed: [], sources: {} });
          },
        },
      },
      clock: this.clock,
      discoveryIntervalMs: 86_400_000,
    };
    return deps as unknown as JobDependencies;
  }

  /** Some looks, ten seconds apart. */
  async looks(count: number): Promise<string[]> {
    const keys: string[] = [];
    for (let i = 0; i < count; i += 1) {
      keys.push((await this.live.look(LOOK)).holdings);
      this.clock.advance(10_000);
    }
    return keys;
  }
}

describe('what counts as a movement', () => {
  it('sees any arrival, and not the interest of a token that grows by itself', () => {
    expect(moved(0n, 1n)).toBe(true);
    expect(moved(100n, 100n)).toBe(false);
    // A dollar on a thousand moves; five per cent a year for an hour does not.
    expect(moved(1_000_000_000n, 1_001_000_000n)).toBe(true);
    expect(moved(1_000_000_000n, 1_000_005_700n)).toBe(false);
    expect(moved(1_001_000_000n, 1_000_000_000n)).toBe(true);
  });

  it('compares only what the node could read', () => {
    expect(differs(new Map([[ETH, 5n]]), new Map([[USDC_BASE, 0n]]))).toBe(false);
    expect(differs(new Map([[ETH, 5n]]), new Map([[ETH, 0n]]))).toBe(true);
  });

  it('gives the balances one key, whatever their order', () => {
    const a = new Map([[ETHEREUM, new Map([[ETH, 1n]])]]);
    const b = new Map([[BASE, new Map([[USDC_BASE, 2n]])]]);
    expect(holdingsKey([a, b])).toBe(holdingsKey([b, a]));
    expect(holdingsKey([a])).not.toBe(holdingsKey([a, b]));
  });

  it('looks at the networks in use every time, at the others in turns', () => {
    const family = [ETHEREUM, ARBITRUM, BASE, BLAST];
    const turns = [0, 1, 2].map((turn) => chainsOfTurn(family, [ETHEREUM], turn));
    expect(turns.every((t) => t[0] === ETHEREUM)).toBe(true);
    expect(new Set(turns.flat())).toEqual(new Set(family));
    expect(turns.map((t) => t.length)).toEqual([2, 2, 2]);
  });
});

describe('the live look at a wallet', () => {
  it('stores nothing while nothing moves, and prices once a minute', async () => {
    const world = new World();
    const keys = await world.looks(7);
    expect(new Set(keys).size).toBe(1);
    expect(world.snapshots).toEqual([]);
    expect(world.history).toEqual([]);
    expect(world.priced).toEqual([[ETH], [ETH]]);
  });

  it('shows a deposit on a network never used within three looks: balance, price and history', async () => {
    const world = new World();
    const [before] = await world.looks(3);
    world.node.set(USDC_BASE, 25_000_000n);
    const after = await world.looks(3);
    expect(after.at(-1)).not.toBe(before);
    // Only that network is read again, and it becomes one in use.
    expect(world.snapshots.map((s) => s.covered)).toEqual([[BASE]]);
    expect(world.discoveries.map((d) => d.active.map((a) => a.chainId))).toEqual([[BASE]]);
    expect(world.history).toEqual([[BASE]]);
    // The new coin is priced at once, not at the next minute.
    expect(world.priced.at(-1)).toEqual([ETH, USDC_BASE]);
    expect(world.saved.some((p) => p.assetId === USDC_BASE)).toBe(true);
  });

  it('says which look found new balances, for the page to follow their transactions', async () => {
    const world = new World();
    expect((await world.live.look(LOOK)).changed).toBe(false);
    world.node.set(ETH, 5000n);
    expect((await world.live.look(LOOK)).changed).toBe(true);
    expect((await world.live.look(LOOK)).changed).toBe(false);
  });

  it('tries again while the indexer has not seen the deposit yet', async () => {
    const world = new World();
    await world.looks(1);
    world.indexed = new Map(world.node);
    world.node.set(ETH, 2000n);
    const [late, later] = await world.looks(2);
    expect(late).toBe(later);
    world.indexed = undefined;
    const [shown] = await world.looks(1);
    expect(shown).not.toBe(late);
    expect(world.snapshots).toHaveLength(3);
    await world.looks(3);
    expect(world.snapshots).toHaveLength(3);
  });

  it('lets a difference go that no snapshot settles (staked SOL), and still sees the next deposit', async () => {
    const world = new World(9000n);
    world.indexed = new Map([[ETH, 9000n]]);
    await world.looks(8);
    expect(world.snapshots).toHaveLength(4);
    world.node.set(ETH, 1500n);
    world.indexed.set(ETH, 9500n);
    await world.looks(1);
    expect(world.snapshots).toHaveLength(5);
  });

  it('lets a network that never answers rest, and reads the others', async () => {
    const world = new World();
    world.down.add(BLAST);
    world.down.add(ARBITRUM);
    await world.looks(20);
    expect(world.asked.filter((c) => c === BLAST)).toHaveLength(3);
    expect(world.asked.filter((c) => c === ETHEREUM)).toHaveLength(20);
    world.clock.advance(30 * 60_000);
    await world.looks(3);
    expect(world.asked.filter((c) => c === BLAST)).toHaveLength(4);
  });

  it('says how many networks answered: none when the nodes are down', async () => {
    const world = new World();
    expect((await world.live.look(LOOK)).read).toBe(2);
    for (const chain of [ETHEREUM, ARBITRUM, BASE, BLAST]) world.down.add(chain);
    expect((await world.live.look(LOOK)).read).toBe(0);
  });

  it('looks for the best known tokens of a network and for those held', async () => {
    const world = new World();
    await world.looks(3);
    expect(world.tokensAsked.get(BASE)).toContain(USDC_BASE);
    expect(world.tokensAsked.get(ETHEREUM)).toContain(ETH);
  });

  it('never prices spam', async () => {
    const world = new World();
    world.spam.add(ETH);
    await world.looks(1);
    expect(world.priced).toEqual([]);
  });

  it('asks for a whole snapshot when told', async () => {
    const world = new World();
    await world.live.look({ ...LOOK, full: true });
    expect(world.full).toEqual([REF.walletId]);
  });

  it('leaves alone a wallet that is not of Agents, or not read for the first time yet', async () => {
    const world = new World();
    const { record } = world;
    if (!record) throw new Error('no record');
    world.record = { ...record, managed: false };
    expect((await world.live.look(LOOK)).read).toBe(0);
    world.record = { ...record, chainsCheckedAt: undefined };
    expect((await world.live.look(LOOK)).read).toBe(0);
    world.record = undefined;
    expect((await world.live.look(LOOK)).read).toBe(0);
    expect(world.asked).toEqual([]);
  });

  it('is one look when two are asked together', async () => {
    const world = new World();
    await Promise.all([world.live.look(LOOK), world.live.look(LOOK)]);
    expect(world.asked).toHaveLength(2);
  });
});
