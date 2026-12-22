import {
  assetId,
  decimal,
  evmChainId,
  nativeAssetId,
  traderAddress,
  type AssetId,
  type AssetInfo,
  type Balance,
  type ChainId,
  type HistoryRequest,
  type HistoryStep,
  type LedgerTransaction,
  type SmartTrader,
  type TraderAddress,
  type WalletAddress,
} from '@defigents/core';
import type { EvmMoveRecord, SmartMoneyListRecord, TrackedBalanceRecord } from '@defigents/db';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import type { FollowedEvmState, FollowedEvmStore, StoredAsset } from '../followed-evm-store.ts';
import {
  discoverFollowedChains,
  readFollowedBalances,
  readFollowedEvm,
  refreshSmartTraderLists,
  type FollowedEvmDependencies,
  type FollowedEvmServices,
} from './followed-evm-jobs.ts';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 5, 12);
const ETHEREUM = evmChainId(1);
const BASE = evmChainId(8453);
const ARBITRUM = evmChainId(42161);
const ETH = nativeAssetId(ETHEREUM, 60);
const BASE_ETH = nativeAssetId(BASE, 60);
const USDC = assetId(ETHEREUM, 'erc20', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48');
const SCAM = assetId(ETHEREUM, 'erc20', '0x000000000000000000000000000000000000dead');
const DUST = assetId(ETHEREUM, 'erc20', '0x1111111111111111111111111111111111111111');
const UNPRICED = assetId(ETHEREUM, 'erc20', '0x2222222222222222222222222222222222222222');
const A = traderAddress('0x' + 'a'.repeat(40));
const B = traderAddress('0x' + 'b'.repeat(40));
const PROVENANCE = { source: 'fake', fetchedAt: new Date(NOW) };
const PRICES = new Map<AssetId, string>([
  [ETH, '3000'],
  [BASE_ETH, '3000'],
  [USDC, '1'],
  [SCAM, '5'],
  [DUST, '0.001'],
]);

/** In-memory store recording what the jobs write. */
class MemoryStore implements FollowedEvmStore {
  states: FollowedEvmState[] = [];
  stored = new Map<AssetId, StoredAsset>();
  known = new Set<string>();
  chains: [TraderAddress, readonly ChainId[]][] = [];
  savedAssets: AssetInfo[] = [];
  moves: { address: TraderAddress; chain: ChainId; moves: readonly EvmMoveRecord[]; state: string }[] = [];
  savedBalances = new Map<TraderAddress, readonly TrackedBalanceRecord[]>();
  errors: [TraderAddress, ChainId | null, string][] = [];

  followed(): Promise<FollowedEvmState[]> {
    return Promise.resolve(this.states);
  }
  saveChains(address: TraderAddress, chains: readonly ChainId[]): Promise<void> {
    this.chains.push([address, chains]);
    return Promise.resolve();
  }
  knownHashes(_address: TraderAddress, _chain: ChainId, hashes: readonly string[]): Promise<ReadonlySet<string>> {
    return Promise.resolve(new Set(hashes.filter((h) => this.known.has(h))));
  }
  assets(ids: readonly AssetId[]): Promise<ReadonlyMap<AssetId, StoredAsset>> {
    return Promise.resolve(new Map([...this.stored].filter(([id]) => ids.includes(id))));
  }
  saveAssets(assets: readonly AssetInfo[]): Promise<void> {
    this.savedAssets.push(...assets);
    return Promise.resolve();
  }
  saveMoves(
    address: TraderAddress,
    chain: ChainId,
    moves: readonly EvmMoveRecord[],
    step: { readonly state: string },
  ): Promise<number> {
    this.moves.push({ address, chain, moves, state: step.state });
    return Promise.resolve(moves.length);
  }
  saveBalances(address: TraderAddress, balances: readonly TrackedBalanceRecord[]): Promise<number> {
    this.savedBalances.set(address, balances);
    return Promise.resolve(balances.length);
  }
  balances(address: TraderAddress): Promise<ReadonlyMap<ChainId, ReadonlyMap<AssetId, string>>> {
    const out = new Map<ChainId, Map<AssetId, string>>();
    for (const b of this.savedBalances.get(address) ?? []) {
      const chain = out.get(b.chainId as ChainId) ?? new Map<AssetId, string>();
      chain.set(b.asset as AssetId, b.quantity);
      out.set(b.chainId as ChainId, chain);
    }
    return Promise.resolve(out);
  }
  recordError(address: TraderAddress, chain: ChainId | null, error: string): Promise<void> {
    this.errors.push([address, chain, error]);
    return Promise.resolve();
  }
}

function state(address: TraderAddress, chains: readonly ChainId[] | null, checkedHoursAgo?: number): FollowedEvmState {
  return {
    address,
    since: new Date(NOW - 48 * HOUR),
    chains,
    chainsCheckedAt: checkedHoursAgo === undefined ? null : new Date(NOW - checkedHoursAgo * HOUR),
    sync: new Map([
      [ETHEREUM, { state: 'cursor-1', complete: false, syncedAt: undefined, updatedAt: new Date(NOW), failing: false }],
    ]),
  };
}

function tx(hash: string, hoursAgo: number, movements: LedgerTransaction['movements']): LedgerTransaction {
  return {
    chainId: ETHEREUM,
    hash,
    blockNumber: 1n,
    timestamp: new Date(NOW - hoursAgo * HOUR),
    status: 'success',
    movements,
    fee: null,
    feeAsset: ETH,
    counterparty: null,
    kind: movements.length > 1 ? 'swap' : 'receive',
    complete: true,
    source: 'fake',
  };
}

function balance(asset: AssetId, raw: bigint, decimals: number, chainId: ChainId = ETHEREUM): Balance {
  return { chainId, assetId: asset, amount: { raw, decimals }, provenance: PROVENANCE };
}

interface FakeOptions {
  readonly steps?: Partial<Record<ChainId, HistoryStep | Error>>;
  readonly balances?: readonly Balance[];
  readonly assets?: readonly AssetInfo[];
  readonly failedChains?: number;
}

function fakeServices(options: FakeOptions = {}) {
  const requests: Omit<HistoryRequest, 'known'>[] = [];
  const knownAnswers: ReadonlySet<string>[] = [];
  const activityAsked: WalletAddress[] = [];
  const services: FollowedEvmServices = {
    chains: [ETHEREUM, BASE, ARBITRUM],
    history: {
      id: 'fake-history',
      supportsChain: () => true,
      syncStep: async ({ known, ...request }) => {
        requests.push(request);
        knownAnswers.push(await known(['0x1', '0x2']));
        const step = options.steps?.[request.chain];
        if (step instanceof Error) throw step;
        return step ?? { transactions: [], assets: [], state: 'empty', complete: true };
      },
    },
    activity: {
      getActivity: (wallet) => {
        activityAsked.push(wallet);
        return Promise.resolve({ active: [ARBITRUM, ETHEREUM, evmChainId(10)] });
      },
    },
    balances: {
      getBalances: (_wallet, chains) =>
        Promise.resolve({
          balances: options.balances ?? [],
          assets: options.assets ?? [],
          covered: chains,
          failed: Array.from({ length: options.failedChains ?? 0 }, () => ({ chainId: BASE, reason: 'down' })),
          sources: {},
        }),
    },
  };
  return { services, requests, knownAnswers, activityAsked };
}

function deps(store: MemoryStore, services: FollowedEvmServices): FollowedEvmDependencies {
  const prices = {
    getPrices: (ids: readonly AssetId[]) =>
      Promise.resolve({
        prices: ids.flatMap((id) => {
          const usd = PRICES.get(id);
          return usd === undefined ? [] : [{ assetId: id, usd: decimal(usd), provenance: PROVENANCE }];
        }),
        assets: [],
      }),
  };
  return { store, services, prices, clock: new ManualClock(NOW) };
}

describe('followed EVM chains', () => {
  it('checks only the addresses never checked or checked a day ago, keeping the chains it reads', async () => {
    const store = new MemoryStore();
    const fresh = traderAddress('0x' + 'c'.repeat(40));
    store.states = [state(A, null), state(B, [ETHEREUM], 25), state(fresh, [ETHEREUM], 2)];
    const { services, activityAsked } = fakeServices();
    expect(await discoverFollowedChains(deps(store, services))).toBe(2);
    expect(activityAsked.map((w) => w.address)).toEqual([A, B]);
    expect(store.chains).toEqual([
      [A, [ETHEREUM, ARBITRUM]],
      [B, [ETHEREUM, ARBITRUM]],
    ]);
  });
});

describe('followed EVM moves', () => {
  it('reads one step per chain from the day first followed and stores the moves worth showing', async () => {
    const store = new MemoryStore();
    store.known.add('0x2');
    store.states = [state(A, [ETHEREUM, BASE])];
    const swap = tx('0xswap', 2, [
      { assetId: USDC, delta: -2_000_000_000n },
      { assetId: ETH, delta: 10n ** 18n },
    ]);
    const fresh = tx('0xfresh', 0.5, [{ assetId: ETH, delta: 10n ** 17n }]);
    const scam = tx('0xscam', 1, [{ assetId: SCAM, delta: 10n ** 24n }]);
    const { services, requests, knownAnswers } = fakeServices({
      steps: {
        [ETHEREUM]: {
          transactions: [swap, fresh, scam],
          assets: [
            { assetId: USDC, decimals: 6, symbol: 'USDC', provenance: PROVENANCE },
            { assetId: SCAM, decimals: 18, symbol: 'Visit claim-reward.xyz', provenance: PROVENANCE },
          ],
          state: 'cursor-2',
          complete: true,
        },
      },
    });
    expect(await readFollowedEvm(deps(store, services))).toBe(3);
    expect(requests.map((r) => [r.chain, r.state, r.notBefore?.getTime()])).toEqual([
      [ETHEREUM, 'cursor-1', NOW - 48 * HOUR],
      [BASE, undefined, NOW - 48 * HOUR],
    ]);
    expect(knownAnswers[0]).toEqual(new Set(['0x2']));
    const [ethereum, base] = store.moves;
    expect(ethereum?.state).toBe('cursor-2');
    expect(ethereum?.moves.map((m) => [m.ref, m.kind, m.quantity, m.valueUsd, m.approximate])).toEqual([
      [`0xswap:${USDC}`, 'swap', '-2000', '2000', true],
      [`0xswap:${ETH}`, 'swap', '1', '3000', true],
      [`0xfresh:${ETH}`, 'receive', '0.1', '300', false],
    ]);
    expect(base).toEqual({ address: A, chain: BASE, moves: [], state: 'empty' });
    expect(store.savedAssets.find((a) => a.assetId === SCAM)?.spam).toBe(true);
  });

  it('records a failing chain and goes on with the others, failing the job at the end', async () => {
    const store = new MemoryStore();
    store.states = [state(A, [ETHEREUM, BASE]), state(B, [BASE])];
    const { services, requests } = fakeServices({ steps: { [ETHEREUM]: new Error('rpc down') } });
    await expect(readFollowedEvm(deps(store, services))).rejects.toThrow('rpc down');
    expect(requests).toHaveLength(3);
    expect(store.errors).toEqual([[A, ETHEREUM, 'Error: rpc down']]);
    expect(store.moves.map((m) => [m.address, m.chain])).toEqual([
      [A, BASE],
      [B, BASE],
    ]);
  });

  it('leaves a complete chain to the balances until the daily pass, and a failing one for an hour', async () => {
    const store = new MemoryStore();
    const read = (hoursAgo: number, failing = false) => ({
      state: 'c',
      complete: true,
      syncedAt: new Date(NOW - hoursAgo * HOUR),
      updatedAt: new Date(NOW - (failing ? 0.5 : hoursAgo) * HOUR),
      failing,
    });
    store.states = [
      {
        ...state(A, [ETHEREUM, BASE, ARBITRUM]),
        sync: new Map([
          [ETHEREUM, read(1)],
          [BASE, read(25)],
          [ARBITRUM, read(30, true)],
        ]),
      },
    ];
    const { services, requests } = fakeServices();
    await readFollowedEvm(deps(store, services));
    expect(requests.map((r) => r.chain)).toEqual([BASE]);
  });

  it('leaves out a chain the history does not cover, still among those stored', async () => {
    const store = new MemoryStore();
    const sonic = evmChainId(146);
    store.states = [state(A, [sonic, BASE])];
    const { services, requests } = fakeServices({ steps: { [sonic]: new Error('not enabled') } });
    await readFollowedEvm(deps(store, services));
    expect(requests.map((r) => r.chain)).toEqual([BASE]);
    expect(store.errors).toEqual([]);
  });

  it('does not read an address before its chains are known', async () => {
    const store = new MemoryStore();
    store.states = [state(A, null)];
    const { services, requests } = fakeServices();
    expect(await readFollowedEvm(deps(store, services))).toBe(0);
    expect(requests).toEqual([]);
  });
});

describe('followed EVM balances', () => {
  it('keeps the priced balances worth at least $1, without spam', async () => {
    const store = new MemoryStore();
    store.states = [state(A, [ETHEREUM, BASE]), state(B, [])];
    const { services } = fakeServices({
      balances: [
        balance(ETH, 2n * 10n ** 18n, 18),
        balance(BASE_ETH, 10n ** 15n, 18, BASE),
        balance(SCAM, 10n ** 24n, 18),
        balance(DUST, 10n ** 20n, 18),
        balance(UNPRICED, 10n ** 24n, 18),
      ],
      assets: [{ assetId: SCAM, spam: true, provenance: PROVENANCE }],
    });
    expect(await readFollowedBalances(deps(store, services))).toBe(1);
    expect(store.savedBalances.get(A)).toEqual([
      { chainId: ETHEREUM, asset: ETH, quantity: '2', priceUsd: '3000', valueUsd: '6000' },
      { chainId: BASE, asset: BASE_ETH, quantity: '0.001', priceUsd: '3000', valueUsd: '3' },
    ]);
    expect(store.savedBalances.has(B)).toBe(false);
  });

  it('reads the moves right away on the chains whose quantities moved, and nowhere else', async () => {
    const store = new MemoryStore();
    store.states = [state(A, [ETHEREUM, BASE])];
    const read = async (ethOnEthereum: bigint) => {
      const { services, requests } = fakeServices({
        balances: [balance(ETH, ethOnEthereum, 18), balance(BASE_ETH, 10n ** 15n, 18, BASE)],
      });
      await readFollowedBalances(deps(store, services));
      return requests.map((r) => r.chain);
    };
    // First reading: nothing stored yet, both chains moved.
    expect(await read(2n * 10n ** 18n)).toEqual([ETHEREUM, BASE]);
    expect(await read(2n * 10n ** 18n)).toEqual([]);
    expect(await read(3n * 10n ** 18n)).toEqual([ETHEREUM]);
  });

  it('records the address when no chain could be read', async () => {
    const store = new MemoryStore();
    store.states = [state(A, [BASE])];
    const { services } = fakeServices({ failedChains: 1 });
    await expect(readFollowedBalances(deps(store, services))).rejects.toThrow('balances not read on 1 chains');
    expect(store.errors).toEqual([[A, null, 'Error: balances not read on 1 chains']]);
  });
});

describe('smart trader lists', () => {
  function trader(address: TraderAddress, scope: SmartTrader['scope'], pnl: string): SmartTrader {
    return {
      address,
      scope,
      pnl: decimal(pnl),
      label: scope === 'hyperliquid' ? 'Smart HL Perps Trader' : undefined,
      roi: undefined,
      trades: undefined,
    };
  }

  it('ranks each scope from zero and keeps the previous list when a source answers nothing', async () => {
    const saved: [string, readonly SmartMoneyListRecord[]][] = [];
    const nansen = {
      id: 'nansen',
      smartTraders: () =>
        Promise.resolve([trader(A, 'hyperliquid', '900'), trader(A, 'evm', '50'), trader(B, 'hyperliquid', '800')]),
    };
    const silent = { id: 'silent', smartTraders: () => Promise.resolve([]) };
    const save = (source: string, rows: readonly SmartMoneyListRecord[]) => {
      saved.push([source, rows]);
      return Promise.resolve(rows.length);
    };
    expect(await refreshSmartTraderLists({ providers: [nansen, silent], save })).toBe(3);
    expect(saved.map(([source]) => source)).toEqual(['nansen']);
    expect(saved[0]?.[1].map((r) => [r.scope, r.address, r.rank, r.label, r.roi])).toEqual([
      ['hyperliquid', A, 0, 'Smart HL Perps Trader', null],
      ['evm', A, 0, null, null],
      ['hyperliquid', B, 1, 'Smart HL Perps Trader', null],
    ]);
  });
});
