import {
  amount,
  assetId,
  decimal,
  evmChainId,
  walletAddress,
  type AssetId,
  type BalanceProvider,
  type BalanceReport,
  type ChainId,
  type PriceProvider,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { ProviderConfigError, ProviderError } from './errors.ts';
import { MemoryRecallStore } from './recall.ts';
import { ProviderRegistry } from './registry.ts';
import { BalanceRouter, PriceRouter } from './routers.ts';
import { ManualClock } from './testing/fixtures.ts';

const ETHEREUM = evmChainId(1);
const ARBITRUM = evmChainId(42161);
const BASE = evmChainId(8453);
const WALLET = walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045');
const fetchedAt = new Date('2026-11-30T12:00:00Z');

function usdc(chain: ChainId): AssetId {
  return assetId(chain, 'erc20', '0xaf88d065e77c8cc2239327c5edb3a432268e5831');
}

type Behaviour = 'ok' | 'fail-chain' | 'throw';

/** Fake adapter: reads 1 USDC per chain, fails some chains or throws, and records what it was asked. */
function fakeBalances(id: string, supported: ChainId[], behaviour: Partial<Record<ChainId, Behaviour>> = {}) {
  const asked: ChainId[][] = [];
  const provider: BalanceProvider = {
    id,
    supportsChain: (chain) => supported.includes(chain),
    getBalances: ({ chains }) => {
      asked.push([...chains]);
      if (chains.some((c) => behaviour[c] === 'throw')) {
        return Promise.reject(new ProviderError(id, 'transient', 'down'));
      }
      const covered = chains.filter((c) => behaviour[c] !== 'fail-chain');
      const report: BalanceReport = {
        covered,
        failed: chains.filter((c) => behaviour[c] === 'fail-chain').map((c) => ({ chainId: c, reason: 'partial' })),
        balances: covered.map((c) => ({
          chainId: c,
          assetId: usdc(c),
          amount: amount(1_000_000n, 6),
          provenance: { source: id, fetchedAt },
        })),
        assets: [],
      };
      return Promise.resolve(report);
    },
  };
  return { provider, asked };
}

describe('ProviderRegistry', () => {
  it('orders candidates by configuration, per chain overrides first, skipping unsupported chains', () => {
    const a = fakeBalances('a', [ETHEREUM, ARBITRUM]).provider;
    const b = fakeBalances('b', [ETHEREUM, ARBITRUM, BASE]).provider;
    const registry = new ProviderRegistry('balances', [a, b], {
      order: ['a', 'b'],
      byChain: { [ARBITRUM]: ['b', 'a'] },
    });
    expect(registry.candidates(ETHEREUM).map((p) => p.id)).toEqual(['a', 'b']);
    expect(registry.candidates(ARBITRUM).map((p) => p.id)).toEqual(['b', 'a']);
    expect(registry.candidates(BASE).map((p) => p.id)).toEqual(['b']);
  });

  it('refuses unknown adapters in the configuration', () => {
    const a = fakeBalances('a', [ETHEREUM]).provider;
    expect(() => new ProviderRegistry('balances', [a], { order: ['a', 'zerion'] })).toThrow(ProviderConfigError);
  });
});

describe('BalanceRouter', () => {
  it('batches chains per adapter and falls back chain by chain', async () => {
    const primary = fakeBalances('primary', [ETHEREUM, ARBITRUM], { [ARBITRUM]: 'fail-chain' });
    const backup = fakeBalances('backup', [ETHEREUM, ARBITRUM, BASE]);
    const router = new BalanceRouter(
      new ProviderRegistry('balances', [primary.provider, backup.provider], { order: ['primary', 'backup'] }),
    );
    const report = await router.getBalances(WALLET, [ETHEREUM, ARBITRUM, BASE]);
    expect(primary.asked).toEqual([[ETHEREUM, ARBITRUM]]);
    expect(backup.asked).toEqual([[BASE], [ARBITRUM]]);
    expect(report.covered).toHaveLength(3);
    expect(report.covered).toEqual(expect.arrayContaining([ARBITRUM, BASE, ETHEREUM]));
    expect(report.failed).toEqual([]);
    const sources = Object.fromEntries(report.balances.map((b) => [b.chainId, b.provenance.source]));
    expect(sources).toEqual({ [ETHEREUM]: 'primary', [ARBITRUM]: 'backup', [BASE]: 'backup' });
    expect(report.sources).toEqual(sources);
  });

  it('survives an adapter that throws and reports chains nobody could read', async () => {
    const primary = fakeBalances('primary', [ETHEREUM, ARBITRUM], { [ETHEREUM]: 'throw' });
    const backup = fakeBalances('backup', [ETHEREUM]);
    const router = new BalanceRouter(
      new ProviderRegistry('balances', [primary.provider, backup.provider], { order: ['primary', 'backup'] }),
    );
    const report = await router.getBalances(WALLET, [ETHEREUM, ARBITRUM]);
    expect(report.covered).toEqual([ETHEREUM]);
    expect(report.failed).toEqual([{ chainId: ARBITRUM, reason: 'primary: down' }]);
  });
});

describe('PriceRouter', () => {
  const ETH = assetId(ETHEREUM, 'slip44', '60');
  const RARE = usdc(BASE);

  function fakePrices(id: string, known: Record<string, string>) {
    let calls = 0;
    const provider: PriceProvider = {
      id,
      supportsChain: () => true,
      getPrices: ({ assets }) => {
        calls += 1;
        const prices = assets
          .filter((a) => known[a] !== undefined)
          .map((a) => ({ assetId: a, usd: decimal(known[a] ?? '0'), provenance: { source: id, fetchedAt } }));
        return Promise.resolve({ prices, assets: [] });
      },
    };
    return { provider, calls: () => calls };
  }

  it('asks the next adapter only for unpriced assets and caches results', async () => {
    const clock = new ManualClock();
    const llama = fakePrices('llama', { [ETH]: '3000.5' });
    const gecko = fakePrices('gecko', { [RARE]: '0.9998' });
    const router = new PriceRouter(
      new ProviderRegistry('prices', [llama.provider, gecko.provider], { order: ['llama', 'gecko'] }),
      { ttlMs: 60_000, missTtlMs: 600_000, clock },
    );
    const first = await router.getPrices([ETH, RARE, ETH]);
    expect(first.prices.map((p) => [p.assetId, p.usd, p.provenance.source])).toEqual([
      [ETH, '3000.5', 'llama'],
      [RARE, '0.9998', 'gecko'],
    ]);
    expect(first.missing).toEqual([]);
    await router.getPrices([ETH]);
    expect(llama.calls()).toBe(1);
    clock.advance(60_000);
    await router.getPrices([ETH]);
    expect(llama.calls()).toBe(2);
  });

  it('does not ask again for assets nobody could price until the miss expires', async () => {
    const clock = new ManualClock();
    const llama = fakePrices('llama', {});
    const router = new PriceRouter(new ProviderRegistry('prices', [llama.provider], { order: ['llama'] }), {
      ttlMs: 60_000,
      missTtlMs: 600_000,
      clock,
    });
    expect((await router.getPrices([RARE])).missing).toEqual([RARE]);
    expect((await router.getPrices([RARE])).missing).toEqual([RARE]);
    expect(llama.calls()).toBe(1);
    clock.advance(600_000);
    await router.getPrices([RARE]);
    expect(llama.calls()).toBe(2);
  });

  it('asks again at the next call when every provider failed (outage, not a missing price)', async () => {
    let calls = 0;
    const down: PriceProvider = {
      id: 'down',
      supportsChain: () => true,
      getPrices: () => {
        calls += 1;
        return Promise.reject(new Error('unreachable'));
      },
    };
    const router = new PriceRouter(new ProviderRegistry('prices', [down], { order: ['down'] }), {
      ttlMs: 60_000,
      missTtlMs: 600_000,
      clock: new ManualClock(),
    });
    expect((await router.getPrices([RARE])).missing).toEqual([RARE]);
    await router.getPrices([RARE]);
    expect(calls).toBe(2);
  });
});

describe('MemoryRecallStore', () => {
  it('remembers a key until its moment', async () => {
    const clock = new ManualClock();
    const recall = new MemoryRecallStore(clock);
    await recall.hold('a', clock.now() + 1000);
    expect(await recall.held(['a', 'b'])).toEqual(new Set(['a']));
    clock.advance(1000);
    expect(await recall.held(['a', 'b'])).toEqual(new Set());
  });
});
