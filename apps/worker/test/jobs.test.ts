import {
  amount,
  assetId,
  decimal,
  evmChainId,
  walletAddress,
  XMR,
  EUR_REFERENCE,
  BTC_REFERENCE,
  cexAssetId,
  type AssetId,
  type AssetInfo,
  type ChainId,
  type CoinDescriber,
  type DecimalString,
  type Price,
} from '@defigents/core';
import type { RoutedBalanceReport } from '@defigents/providers';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import {
  describeAssets,
  holdingsChange,
  refreshPrices,
  snapshotWallet,
  spreadDelays,
  type PortfolioServices,
} from '../src/jobs/portfolio-jobs.ts';
import { mergeAssetInfo } from '../src/postgres-store.ts';
import type { ChainHoldings, Discovery, PortfolioStore, Snapshot, WalletRecord, WalletRef } from '../src/store.ts';

const ETHEREUM = evmChainId(1);
const ARBITRUM = evmChainId(42161);
const BASE = evmChainId(8453);
const DAY = 24 * 3_600_000;
const REF: WalletRef = {
  tenantId: '00000000-0000-4000-8000-000000000001',
  walletId: '00000000-0000-4000-8000-000000000002',
};
const WALLET = walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045');
const USDC_BASE = assetId(BASE, 'erc20', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');

class MemoryStore implements PortfolioStore {
  record: WalletRecord | undefined;
  /** Like wallet_chains: every chain found once, dormant or not. */
  chains = new Map<ChainId, { source: string; dormant: boolean }>();
  spam = new Set<AssetId>();
  snapshots: Snapshot[] = [];
  assets: AssetInfo[] = [];
  prices: Price[] = [];
  toPrice: AssetId[] = [];

  constructor(checkedAt: Date | undefined) {
    this.record = {
      ref: REF,
      wallet: WALLET,
      chainsCheckedAt: checkedAt,
      managed: false,
      managedWalletId: undefined,
      everHeld: false,
    };
  }

  get active(): { chainId: ChainId; source: string }[] {
    return [...this.chains].filter(([, c]) => !c.dormant).map(([chainId, c]) => ({ chainId, source: c.source }));
  }

  listWalletRefs = (): Promise<WalletRef[]> => Promise.resolve([REF]);
  loadWallet = (): Promise<WalletRecord | undefined> =>
    Promise.resolve(this.record && { ...this.record, everHeld: this.chains.size > 0 });
  activeChains = (): Promise<ChainId[]> => Promise.resolve(this.active.map((a) => a.chainId));
  saveDiscovery = (_ref: WalletRef, discovery: Discovery, checkedAt: Date) => {
    const held = new Set(discovery.active.map((a) => a.chainId));
    for (const a of discovery.active) {
      this.chains.set(a.chainId, { source: this.chains.get(a.chainId)?.source ?? a.source, dormant: false });
    }
    for (const chain of discovery.read) {
      const known = this.chains.get(chain);
      if (known && !held.has(chain)) known.dormant = true;
    }
    if (this.record) this.record = { ...this.record, chainsCheckedAt: checkedAt };
    return Promise.resolve();
  };
  knownSpam = (assets: readonly AssetId[]): Promise<Set<AssetId>> =>
    Promise.resolve(new Set(assets.filter((a) => this.spam.has(a))));
  /** Like Postgres: per chain, the latest snapshot that read it. */
  latestHoldings = (): Promise<ChainHoldings> => {
    const holdings = new Map<ChainId, Map<AssetId, bigint>>();
    for (const snapshot of this.snapshots) {
      for (const chain of snapshot.covered) {
        const held = snapshot.balances.filter((b) => b.chainId === chain && b.amount.raw !== 0n);
        holdings.set(chain, new Map(held.map((b) => [b.assetId, b.amount.raw])));
      }
    }
    return Promise.resolve(holdings);
  };
  saveSnapshot = (_ref: WalletRef, snapshot: Snapshot) => {
    this.snapshots.push(snapshot);
    return Promise.resolve();
  };
  saveAssets = (assets: readonly AssetInfo[]) => {
    this.assets.push(...assets);
    return Promise.resolve();
  };
  unjudgedAssets = (): Promise<AssetInfo[]> => Promise.resolve([]);
  assetsToPrice = (): Promise<AssetId[]> => Promise.resolve(this.toPrice);
  knownTokens = (): Promise<AssetId[]> => Promise.resolve([]);
  undescribed: { assetId: AssetId; symbol: string; usd: DecimalString }[] = [];
  exchangeCoinsToDescribe = () => Promise.resolve(this.undescribed);
  savePrices = (prices: readonly Price[]) => {
    this.prices.push(...prices);
    return Promise.resolve();
  };
  savePositions = () => Promise.resolve();
}

function fakeServices(clock: ManualClock) {
  const balanceCalls: ChainId[][] = [];
  const provenance = { source: 'zerion', fetchedAt: new Date(clock.now()) };
  const services: PortfolioServices = {
    familyChains: () => [ETHEREUM, ARBITRUM, BASE],
    activity: { getActivity: () => Promise.resolve({ active: [ARBITRUM] }) },
    balances: {
      getBalances: (_wallet, chains): Promise<RoutedBalanceReport> => {
        balanceCalls.push([...chains]);
        // Base holds an airdropped token although the wallet never sent a transaction there.
        const balances = chains.includes(BASE)
          ? [{ chainId: BASE, assetId: USDC_BASE, amount: amount(5_000_000n, 6), provenance }]
          : [];
        return Promise.resolve({
          balances,
          assets: balances.map((b) => ({ assetId: b.assetId, decimals: 6, symbol: 'USDC', provenance })),
          covered: chains.filter((c) => c !== ETHEREUM),
          failed: chains.filter((c) => c === ETHEREUM).map((chainId) => ({ chainId, reason: 'zerion: HTTP 503' })),
          sources: Object.fromEntries(chains.filter((c) => c !== ETHEREUM).map((c) => [c, 'zerion'])),
        });
      },
    },
    prices: {
      getPrices: (assets) =>
        Promise.resolve({
          prices: assets.map((a) => ({ assetId: a, usd: decimal('0.9998'), provenance })),
          assets: assets.map((a) => ({ assetId: a, logoUrl: 'https://example.test/logo.png', provenance })),
        }),
    },
  };
  return { services, balanceCalls };
}

describe('snapshotWallet', () => {
  it('discovers the chains holding something on first run, and reuses the scan as snapshot', async () => {
    const clock = new ManualClock();
    const store = new MemoryStore(undefined);
    const { services, balanceCalls } = fakeServices(clock);
    const summary = await snapshotWallet(REF, { store, services, clock, discoveryIntervalMs: DAY });
    expect(summary).toMatchObject({ status: 'done', discovered: true, balances: 1, failed: 1 });
    // Arbitrum was read and holds nothing: a transaction sent there once is not a reason to read it hourly.
    expect(store.active).toEqual([{ chainId: BASE, source: 'zerion' }]);
    expect(balanceCalls).toEqual([[ETHEREUM, ARBITRUM, BASE]]);
    expect(store.snapshots[0]).toMatchObject({
      covered: [ARBITRUM, BASE],
      failed: [{ chainId: ETHEREUM, reason: 'zerion: HTTP 503' }],
      sources: { [ARBITRUM]: 'zerion', [BASE]: 'zerion' },
    });
    expect(store.assets.map((a) => a.assetId)).toEqual([USDC_BASE]);
  });

  it('tells which chains changed since the previous snapshot: only those have a history to read', async () => {
    const clock = new ManualClock();
    const store = new MemoryStore(undefined);
    const { services } = fakeServices(clock);
    const deps = { store, services, clock, discoveryIntervalMs: DAY };
    // First snapshot: USDC appears on Base; Arbitrum is read and holds nothing (no change).
    expect(await snapshotWallet(REF, deps)).toMatchObject({ changed: [BASE], newAssets: true });
    clock.advance(3_600_000);
    expect(await snapshotWallet(REF, deps)).toMatchObject({ changed: [], newAssets: false });
  });

  it('compares holdings chain by chain, exactly, and leaves out chains not read', () => {
    const provenance = { source: 'test', fetchedAt: new Date(0) };
    const eth = assetId(ETHEREUM, 'slip44', '60');
    const previous = new Map([
      [ETHEREUM, new Map([[eth, 10n ** 30n]])],
      [BASE, new Map([[USDC_BASE, 5n]])],
    ]);
    const balance = (chainId: ChainId, id: AssetId, raw: bigint) => ({
      chainId,
      assetId: id,
      amount: amount(raw, 18),
      provenance,
    });
    // One unit more on Ethereum; Base read with the same USDC and a zero entry; Arbitrum not read.
    expect(
      holdingsChange(
        previous,
        [ETHEREUM, BASE],
        [balance(ETHEREUM, eth, 10n ** 30n + 1n), balance(BASE, USDC_BASE, 5n), balance(BASE, eth, 0n)],
      ),
    ).toEqual({ changed: [ETHEREUM], newAssets: false });
    // Everything sent away from Base: a change, nothing new.
    expect(holdingsChange(previous, [BASE], [])).toEqual({ changed: [BASE], newAssets: false });
    // A chain never read before, now holding a token.
    expect(holdingsChange(new Map(), [ARBITRUM], [balance(ARBITRUM, USDC_BASE, 1n)])).toEqual({
      changed: [ARBITRUM],
      newAssets: true,
    });
  });

  it('afterwards reads only the active chains until discovery is due again', async () => {
    const clock = new ManualClock();
    const store = new MemoryStore(undefined);
    const { services, balanceCalls } = fakeServices(clock);
    const deps = { store, services, clock, discoveryIntervalMs: DAY };
    await snapshotWallet(REF, deps);
    clock.advance(3_600_000);
    expect((await snapshotWallet(REF, deps)).discovered).toBe(false);
    expect(balanceCalls[1]).toEqual([BASE]);
    clock.advance(DAY);
    expect((await snapshotWallet(REF, deps)).discovered).toBe(true);
  });

  it('looks for the networks when asked (the refresh button), even if the search is not due', async () => {
    const clock = new ManualClock();
    const store = new MemoryStore(undefined);
    const { services } = fakeServices(clock);
    const deps = { store, services, clock, discoveryIntervalMs: DAY };
    await snapshotWallet(REF, deps);
    clock.advance(60_000);
    expect((await snapshotWallet(REF, deps)).discovered).toBe(false);
    expect((await snapshotWallet(REF, deps, { discover: true })).discovered).toBe(true);
  });

  it('looks for the networks again at every snapshot while none was found (a new, empty wallet)', async () => {
    const clock = new ManualClock();
    const store = new MemoryStore(undefined);
    const { services } = fakeServices(clock);
    let funded = false;
    const empty = {
      ...services,
      activity: { getActivity: () => Promise.resolve({ active: funded ? [ARBITRUM] : [] }) },
      balances: {
        getBalances: (wallet: typeof WALLET, chains: readonly ChainId[]) =>
          services.balances.getBalances(wallet, funded ? chains : []),
      },
    };
    const deps = { store, services: empty, clock, discoveryIntervalMs: DAY };
    expect((await snapshotWallet(REF, deps)).discovered).toBe(true);
    expect(store.active).toEqual([]);
    // Funds arrive on Base an hour later: the next snapshot finds them, not the next day's.
    funded = true;
    clock.advance(3_600_000);
    expect((await snapshotWallet(REF, deps)).discovered).toBe(true);
    expect(store.active.map((a) => a.chainId)).toContain(BASE);
    clock.advance(3_600_000);
    expect((await snapshotWallet(REF, deps)).discovered).toBe(false);
  });

  it('looks for the networks of a wallet of Agents at every snapshot (funds move between networks)', async () => {
    const clock = new ManualClock();
    const store = new MemoryStore(undefined);
    const { services } = fakeServices(clock);
    const deps = { store, services, clock, discoveryIntervalMs: DAY };
    await snapshotWallet(REF, deps);
    expect(store.active.length).toBeGreaterThan(0);
    clock.advance(3_600_000);
    expect((await snapshotWallet(REF, deps)).discovered).toBe(false);
    store.record = {
      ref: REF,
      wallet: WALLET,
      chainsCheckedAt: new Date(clock.now()),
      managed: true,
      managedWalletId: 'mw-1',
      everHeld: true,
    };
    clock.advance(60_000);
    expect((await snapshotWallet(REF, deps)).discovered).toBe(true);
  });

  it('values the venue account of a wallet of Agents at each snapshot, and a failure there fails nothing', async () => {
    const clock = new ManualClock();
    const store = new MemoryStore(undefined);
    const { services } = fakeServices(clock);
    const asked: string[] = [];
    let fail = false;
    const venueValues = {
      record: (wallet: { managedWalletId: string; namespace: string; address: string }) => {
        asked.push(`${wallet.managedWalletId} ${wallet.namespace} ${wallet.address}`);
        return fail ? Promise.reject(new Error('venue down')) : Promise.resolve('recorded');
      },
    };
    const deps = { store, services: { ...services, venueValues }, clock, discoveryIntervalMs: DAY };
    await snapshotWallet(REF, deps);
    expect(asked).toEqual([]);
    store.record = {
      ref: REF,
      wallet: WALLET,
      chainsCheckedAt: undefined,
      managed: true,
      managedWalletId: 'mw-1',
      everHeld: true,
    };
    await snapshotWallet(REF, deps);
    expect(asked).toEqual([`mw-1 eip155 ${WALLET.address}`]);
    fail = true;
    const before = store.snapshots.length;
    expect((await snapshotWallet(REF, deps)).status).toBe('done');
    expect(store.snapshots).toHaveLength(before + 1);
  });

  it('a chain reached only by scam airdrops is not active; an emptied one turns dormant until funds return', async () => {
    const clock = new ManualClock();
    const store = new MemoryStore(undefined);
    const { services, balanceCalls } = fakeServices(clock);
    const provenance = { source: 'drpc', fetchedAt: new Date(clock.now()) };
    const scam = assetId(ARBITRUM, 'erc20', '0x00000000000000000000000000000000000000ee');
    const judged = assetId(ARBITRUM, 'erc20', '0x00000000000000000000000000000000000000ef');
    store.spam.add(judged);
    let baseHeld = true;
    const scanned = {
      ...services,
      balances: {
        getBalances: async (wallet: typeof WALLET, chains: readonly ChainId[]) => {
          const report = await services.balances.getBalances(wallet, chains);
          const airdrops = chains.includes(ARBITRUM)
            ? [
                { chainId: ARBITRUM, assetId: scam, amount: amount(1n, 0), provenance },
                { chainId: ARBITRUM, assetId: judged, amount: amount(1n, 0), provenance },
              ]
            : [];
          const kept = baseHeld ? report.balances : [];
          return {
            ...report,
            balances: [...kept, ...airdrops],
            assets: [...report.assets, { assetId: scam, symbol: 'VISIT claim-arb.com', provenance }],
          };
        },
      },
    };
    const deps = { store, services: scanned, clock, discoveryIntervalMs: DAY };
    await snapshotWallet(REF, deps);
    // Arbitrum holds a token whose name advertises a site and one judged spam before: not active.
    expect(store.active.map((a) => a.chainId)).toEqual([BASE]);
    // Everything leaves Base: the next discovery makes it dormant, and no snapshot reads it.
    baseHeld = false;
    clock.advance(DAY);
    await snapshotWallet(REF, deps);
    expect(store.active).toEqual([]);
    expect(store.chains.get(BASE)?.dormant).toBe(true);
    // An emptied wallet is not scanned at every snapshot like a brand new one.
    clock.advance(3_600_000);
    const calls = balanceCalls.length;
    expect((await snapshotWallet(REF, deps)).discovered).toBe(false);
    expect(balanceCalls).toHaveLength(calls + 1);
    expect(balanceCalls.at(-1)).toEqual([]);
    // Funds back on Base: the daily discovery makes it active again.
    baseHeld = true;
    clock.advance(DAY);
    await snapshotWallet(REF, deps);
    expect(store.active.map((a) => a.chainId)).toEqual([BASE]);
  });

  it('skips wallets deleted in the meantime', async () => {
    const clock = new ManualClock();
    const store = new MemoryStore(undefined);
    store.record = undefined;
    const summary = await snapshotWallet(REF, {
      store,
      services: fakeServices(clock).services,
      clock,
      discoveryIntervalMs: DAY,
    });
    expect(summary.status).toBe('missing-wallet');
    expect(store.snapshots).toEqual([]);
  });
});

describe('refreshPrices', () => {
  it('stores prices and the metadata found with them', async () => {
    const clock = new ManualClock();
    const store = new MemoryStore(undefined);
    store.toPrice = [USDC_BASE];
    // The coins entered by hand (Monero) are priced too, whatever moved lately (ADR 0022), and the
    // euro and bitcoin references of the totals.
    expect(await refreshPrices({ store, services: fakeServices(clock).services, clock })).toBe(4);
    expect(store.prices.map((p) => p.assetId)).toEqual([USDC_BASE, XMR, EUR_REFERENCE, BTC_REFERENCE]);
    expect(store.prices[0]?.usd).toBe('0.9998');
    expect(store.assets[0]?.logoUrl).toBe('https://example.test/logo.png');
  });

  it('names the coins held on an exchange and gives them a logo; a failure there keeps the prices', async () => {
    const clock = new ManualClock();
    const store = new MemoryStore(undefined);
    const near = cexAssetId('htx', 'NEAR');
    store.undescribed = [
      { assetId: near, symbol: 'NEAR', usd: decimal('3.2') },
      { assetId: cexAssetId('htx', 'NOPE'), symbol: 'NOPE', usd: decimal('1') },
    ];
    const asked: string[][] = [];
    const coins: CoinDescriber = {
      id: 'fake-tickers',
      describe: (wanted) => {
        asked.push(wanted.map((c) => c.symbol));
        return Promise.resolve([{ symbol: 'NEAR', name: 'NEAR Protocol', logoUrl: 'https://example.test/near.png' }]);
      },
    };
    const services = { ...fakeServices(clock).services, coins };
    await refreshPrices({ store, services, clock });
    expect(asked).toEqual([['NEAR', 'NOPE']]);
    expect(store.assets.find((a) => a.assetId === near)).toMatchObject({
      name: 'NEAR Protocol',
      logoUrl: 'https://example.test/near.png',
    });
    const failing: CoinDescriber = { id: 'down', describe: () => Promise.reject(new Error('down')) };
    expect(await refreshPrices({ store, services: { ...services, coins: failing }, clock })).toBe(3);
  });
});

describe('helpers', () => {
  it('spreads jobs evenly over the interval', () => {
    expect(spreadDelays(4, 60_000)).toEqual([0, 15_000, 30_000, 45_000]);
    expect(spreadDelays(0, 60_000)).toEqual([]);
  });

  it('merges asset metadata from several providers without losing fields', () => {
    const provenance = { source: 'a', fetchedAt: new Date(0) };
    const merged = mergeAssetInfo([
      { assetId: USDC_BASE, decimals: 6, symbol: 'USDC', provenance },
      { assetId: USDC_BASE, symbol: 'USD Coin?', logoUrl: 'https://example.test/usdc.png', spam: false, provenance },
    ]);
    expect(merged).toEqual([
      {
        assetId: USDC_BASE,
        decimals: 6,
        symbol: 'USDC',
        name: undefined,
        logoUrl: 'https://example.test/usdc.png',
        spam: false,
        provenance,
      },
    ]);
  });

  it('adds a row for held assets nobody described and flags scam-looking tokens', () => {
    const provenance = { source: 'alchemy', fetchedAt: new Date(0) };
    const eth = assetId(ETHEREUM, 'slip44', '60');
    const scam = assetId(ETHEREUM, 'erc20', '0x00000000000000000000000000000000000000aa');
    const judged = assetId(ETHEREUM, 'erc20', '0x00000000000000000000000000000000000000bb');
    const described = describeAssets(
      [
        { assetId: USDC_BASE, symbol: 'USDC', provenance },
        { assetId: scam, symbol: 'Claim rewards at https://scam.example', provenance },
        { assetId: judged, symbol: 'visit.io', spam: false, provenance },
      ],
      [
        { chainId: ETHEREUM, assetId: eth, amount: amount(10n ** 18n, 18), provenance },
        { chainId: BASE, assetId: USDC_BASE, amount: amount(1n, 6), provenance },
      ],
    );
    expect(described).toEqual([
      { assetId: USDC_BASE, symbol: 'USDC', provenance },
      { assetId: scam, symbol: 'Claim rewards at https://scam.example', spam: true, provenance },
      { assetId: judged, symbol: 'visit.io', spam: false, provenance },
      { assetId: eth, decimals: 18, provenance },
    ]);
  });
});
