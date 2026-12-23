import {
  compareDecimals,
  parseAssetId,
  type AssetId,
  type Candle,
  type CandleProvider,
  type CandleRequest,
  type ChartAsset,
  type DecimalString,
  type IncentiveProvider,
  type ProtocolInfoProvider,
  type YieldPool,
  type YieldPoolProvider,
  type BalanceProvider,
  type ChainActivityProvider,
  type ChainId,
  type PriceProvider,
  type WalletAddress,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { Clock } from '../clock.ts';
import { ProviderError, type ProviderFailureKind } from '../errors.ts';
import type { FetchFn } from '../http.ts';
import { constantFetch, ManualClock, replayFetch, type RecordedExchange } from './fixtures.ts';

/**
 * Capability contract tests (ADR 0002): one suite per capability that EVERY adapter must pass,
 * on recorded fixtures. A new provider is a drop-in replacement when it passes the same suite.
 */

/** Builds the adapter under test with an injected fetch and clock (no live calls, no waiting). */
export type AdapterFactory<P> = (fetch: FetchFn, clock: Clock) => P;

export interface FailureScenario {
  readonly name: string;
  readonly fetch: FetchFn;
  readonly kinds: readonly ProviderFailureKind[];
}

export function failureScenarios(rateLimitBody: unknown): FailureScenario[] {
  const scenarios: FailureScenario[] = [
    { name: 'HTTP 429', fetch: constantFetch(429, { error: 'too many requests' }), kinds: ['rate-limited'] },
    { name: 'HTTP 503', fetch: constantFetch(503, { error: 'unavailable' }), kinds: ['transient'] },
    { name: 'HTTP 401', fetch: constantFetch(401, { error: 'unauthorized' }), kinds: ['auth'] },
    {
      name: 'malformed body',
      fetch: constantFetch(200, { unexpected: true }),
      kinds: ['invalid-response', 'rejected'],
    },
  ];
  if (rateLimitBody !== undefined) {
    scenarios.push({
      name: 'rate limit in HTTP 200',
      fetch: constantFetch(200, rateLimitBody),
      kinds: ['rate-limited'],
    });
  }
  return scenarios;
}

/**
 * A failing provider must either reject with a classified ProviderError or report every requested
 * item as failed: both let the router move on to the next adapter.
 */
export async function expectCleanFailure(
  run: () => Promise<{ failedCount: number; requested: number }>,
  kinds: readonly ProviderFailureKind[],
): Promise<void> {
  try {
    const { failedCount, requested } = await run();
    expect(failedCount, 'ogni elemento richiesto deve risultare fallito').toBe(requested);
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderError);
    expect(kinds).toContain((error as ProviderError).kind);
  }
}

export interface BalanceCase {
  readonly name: string;
  readonly wallet: WalletAddress;
  readonly chains: readonly ChainId[];
  readonly fixtures: readonly RecordedExchange[];
  /** Balances that must be present, as recorded. */
  readonly expected?: readonly { chainId: ChainId; assetId: AssetId; raw: bigint }[];
}

export interface BalanceContract {
  readonly create: AdapterFactory<BalanceProvider>;
  readonly cases: readonly BalanceCase[];
  readonly unsupportedChain: ChainId;
  /** The provider's "rate limited" answer delivered with HTTP 200, when it has one. */
  readonly rateLimitBody?: unknown;
}

function sorted(list: readonly string[]): string[] {
  return [...list].sort((a, b) => a.localeCompare(b));
}

function expectPartition(requested: readonly ChainId[], covered: readonly ChainId[], failed: readonly ChainId[]): void {
  expect(sorted([...covered, ...failed]), 'ogni chain richiesta è coperta o fallita, una volta sola').toEqual(
    sorted(requested),
  );
}

export function describeBalanceProviderContract(name: string, contract: BalanceContract): void {
  describe(`BalanceProvider contract: ${name}`, () => {
    it.each(contract.cases.map((c) => [c.name, c] as const))('%s', async (_label, testCase) => {
      const provider = contract.create(replayFetch(testCase.fixtures), new ManualClock());
      const report = await provider.getBalances({ wallet: testCase.wallet, chains: testCase.chains });
      expectPartition(
        testCase.chains,
        report.covered,
        report.failed.map((f) => f.chainId),
      );
      const covered = new Set(report.covered);
      for (const balance of report.balances) {
        expect(covered.has(balance.chainId), `saldo su chain non coperta: ${balance.chainId}`).toBe(true);
        expect(parseAssetId(balance.assetId).chainId).toBe(balance.chainId);
        expect(balance.amount.raw >= 0n).toBe(true);
        expect(balance.provenance.source).toBe(provider.id);
      }
      for (const asset of report.assets) {
        if (asset.decimals !== undefined) expect(Number.isInteger(asset.decimals)).toBe(true);
        expect(covered.has(parseAssetId(asset.assetId).chainId), `asset su chain non coperta: ${asset.assetId}`).toBe(
          true,
        );
      }
      for (const want of testCase.expected ?? []) {
        const found = report.balances.find((b) => b.chainId === want.chainId && b.assetId === want.assetId);
        expect(found?.amount.raw, want.assetId).toBe(want.raw);
      }
    });

    it('does not claim chains it cannot read', () => {
      const provider = contract.create(constantFetch(500, {}), new ManualClock());
      expect(provider.supportsChain(contract.unsupportedChain)).toBe(false);
    });

    const sample = contract.cases[0];
    if (!sample) return;
    it.each(failureScenarios(contract.rateLimitBody).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          const report = await provider.getBalances({ wallet: sample.wallet, chains: sample.chains });
          expect(report.balances).toEqual([]);
          return { failedCount: report.failed.length, requested: sample.chains.length };
        }, scenario.kinds);
      },
    );
  });
}

export interface ActivityCase {
  readonly name: string;
  readonly wallet: WalletAddress;
  readonly chains: readonly ChainId[];
  readonly fixtures: readonly RecordedExchange[];
  readonly expectedActive?: readonly ChainId[];
}

export interface ActivityContract {
  readonly create: AdapterFactory<ChainActivityProvider>;
  readonly cases: readonly ActivityCase[];
  readonly unsupportedChain: ChainId;
  readonly rateLimitBody?: unknown;
}

export function describeActivityProviderContract(name: string, contract: ActivityContract): void {
  describe(`ChainActivityProvider contract: ${name}`, () => {
    it.each(contract.cases.map((c) => [c.name, c] as const))('%s', async (_label, testCase) => {
      const provider = contract.create(replayFetch(testCase.fixtures), new ManualClock());
      const report = await provider.getActivity({ wallet: testCase.wallet, chains: testCase.chains });
      expectPartition(
        testCase.chains,
        report.checked,
        report.failed.map((f) => f.chainId),
      );
      const checked = new Set(report.checked);
      for (const chain of report.active) expect(checked.has(chain)).toBe(true);
      if (testCase.expectedActive) expect(sorted(report.active)).toEqual(sorted(testCase.expectedActive));
    });

    it('does not claim chains it cannot read', () => {
      const provider = contract.create(constantFetch(500, {}), new ManualClock());
      expect(provider.supportsChain(contract.unsupportedChain)).toBe(false);
    });

    const sample = contract.cases[0];
    if (!sample) return;
    it.each(failureScenarios(contract.rateLimitBody).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          const report = await provider.getActivity({ wallet: sample.wallet, chains: sample.chains });
          expect(report.active).toEqual([]);
          return { failedCount: report.failed.length, requested: sample.chains.length };
        }, scenario.kinds);
      },
    );
  });
}

export interface PriceCase {
  readonly name: string;
  readonly assets: readonly AssetId[];
  readonly fixtures: readonly RecordedExchange[];
  /** Assets that must be priced in this recording. */
  readonly expectPriced?: readonly AssetId[];
}

export interface PriceContract {
  readonly create: AdapterFactory<PriceProvider>;
  readonly cases: readonly PriceCase[];
  readonly unsupportedChain: ChainId;
  readonly rateLimitBody?: unknown;
}

export function describePriceProviderContract(name: string, contract: PriceContract): void {
  describe(`PriceProvider contract: ${name}`, () => {
    it.each(contract.cases.map((c) => [c.name, c] as const))('%s', async (_label, testCase) => {
      const provider = contract.create(replayFetch(testCase.fixtures), new ManualClock());
      const report = await provider.getPrices({ assets: testCase.assets });
      const requested = new Set(testCase.assets);
      for (const price of report.prices) {
        expect(requested.has(price.assetId), `prezzo non richiesto: ${price.assetId}`).toBe(true);
        expect(price.usd).toMatch(/^\d+(?:\.\d+)?$/);
        expect(price.provenance.source).toBe(provider.id);
      }
      expect(new Set(report.prices.map((p) => p.assetId)).size, 'un prezzo per asset').toBe(report.prices.length);
      const priced = new Set(report.prices.map((p) => p.assetId));
      for (const asset of testCase.expectPriced ?? []) expect(priced.has(asset), asset).toBe(true);
    });

    it('does not claim chains it cannot price', () => {
      const provider = contract.create(constantFetch(500, {}), new ManualClock());
      expect(provider.supportsChain(contract.unsupportedChain)).toBe(false);
    });

    const sample = contract.cases[0];
    if (!sample) return;
    it.each(failureScenarios(contract.rateLimitBody).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          const report = await provider.getPrices({ assets: sample.assets });
          // For prices, "every item failed" means no price at all.
          return { failedCount: sample.assets.length - report.prices.length, requested: sample.assets.length };
        }, scenario.kinds);
      },
    );
  });
}

export interface YieldPoolContract {
  readonly create: AdapterFactory<YieldPoolProvider>;
  readonly fixtures: readonly RecordedExchange[];
  /** Minimum TVL asked in the recorded case. */
  readonly minTvlUsd: DecimalString;
  /** Chains the adapter must not return pools for (it cannot read them). */
  readonly unsupportedChain: ChainId;
}

/** One pool: exact decimals, tokens of its chain with symbols and prices alongside, a safe link. */
function expectValidPool(pool: YieldPool, contract: YieldPoolContract): void {
  expect(compareDecimals(pool.tvlUsd, contract.minTvlUsd)).toBeGreaterThanOrEqual(0);
  expect(pool.chainId).not.toBe(contract.unsupportedChain);
  for (const value of [pool.apy, pool.apyBase, pool.apyReward, pool.apyBorrow, pool.apyMean30d]) {
    if (value !== null) expect(value).toMatch(/^-?\d+(?:\.\d+)?$/);
  }
  for (const asset of pool.underlying) expect(parseAssetId(asset).chainId).toBe(pool.chainId);
  expect(pool.underlyingSymbols).toHaveLength(pool.underlying.length);
  expect(pool.underlyingPrices).toHaveLength(pool.underlying.length);
  for (const price of pool.underlyingPrices) if (price !== null) expect(price).toMatch(/^\d+(?:\.\d+)?$/);
  if (pool.apyDays !== null) expect(Number.isInteger(pool.apyDays) && pool.apyDays >= 0).toBe(true);
  for (const symbol of pool.rewardSymbols) expect(symbol).toBe(symbol.toUpperCase());
  // A link the page can open safely: https only.
  if (pool.url !== null) expect(pool.url).toMatch(/^https:\/\//);
}

/** Yield pools (Fase 3, block 3d): only supported chains, above the minimum TVL, one entry per pool. */
export function describeYieldPoolProviderContract(name: string, contract: YieldPoolContract): void {
  describe(`YieldPoolProvider contract: ${name}`, () => {
    it('returns valid pools above the minimum TVL, once each', async () => {
      const provider = contract.create(replayFetch(contract.fixtures), new ManualClock());
      const pools = await provider.getPools(contract.minTvlUsd);
      expect(pools.length).toBeGreaterThan(0);
      expect(new Set(pools.map((p) => p.poolId)).size, 'un pool una volta sola').toBe(pools.length);
      for (const pool of pools) expectValidPool(pool, contract);
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          const pools = await provider.getPools(contract.minTvlUsd);
          return { failedCount: pools.length === 0 ? 1 : 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface ProtocolInfoContract {
  readonly create: AdapterFactory<ProtocolInfoProvider>;
  readonly fixtures: readonly RecordedExchange[];
  /** Minimum TVL asked in the recorded case. */
  readonly minTvlUsd: DecimalString;
}

/** Protocol facts (ADR 0020): above the minimum TVL, one entry per slug, sane values. */
export function describeProtocolInfoProviderContract(name: string, contract: ProtocolInfoContract): void {
  describe(`ProtocolInfoProvider contract: ${name}`, () => {
    it('returns valid protocols above the minimum TVL, once each', async () => {
      const provider = contract.create(replayFetch(contract.fixtures), new ManualClock());
      const protocols = await provider.getProtocols(contract.minTvlUsd);
      expect(protocols.length).toBeGreaterThan(0);
      expect(new Set(protocols.map((p) => p.slug)).size, 'un protocollo una volta sola').toBe(protocols.length);
      for (const protocol of protocols) {
        expect(protocol.slug).not.toBe('');
        expect(protocol.name).not.toBe('');
        expect(protocol.tvlUsd).not.toBeNull();
        if (protocol.tvlUsd !== null)
          expect(compareDecimals(protocol.tvlUsd, contract.minTvlUsd)).toBeGreaterThanOrEqual(0);
        if (protocol.audits !== null) expect(protocol.audits).toBeGreaterThanOrEqual(0);
        if (protocol.lastHack) expect(protocol.lastHack.at.getTime()).not.toBeNaN();
      }
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          const protocols = await provider.getProtocols(contract.minTvlUsd);
          return { failedCount: protocols.length === 0 ? 1 : 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface CandleContract {
  readonly create: AdapterFactory<CandleProvider>;
  readonly fixtures: readonly RecordedExchange[];
  /** The recorded request. */
  readonly request: CandleRequest;
  /** An asset the provider cannot read: it is never in the answer. */
  readonly unsupported: ChartAsset;
}

const INTERVAL_MS = { '1h': 3_600_000, '1d': 86_400_000 } as const;

/** One asset's candles: in order, one per interval, from the start asked, prices that make sense. */
function expectValidCandles(candles: readonly Candle[], request: CandleRequest, max: number): void {
  expect(candles.length).toBeGreaterThan(0);
  expect(candles.length).toBeLessThanOrEqual(max);
  const step = INTERVAL_MS[request.interval];
  for (const [i, candle] of candles.entries()) {
    expect(candle.start.getTime() % step, 'start aligned to the interval').toBe(0);
    expect(candle.start.getTime()).toBeGreaterThanOrEqual(request.from.getTime() - step);
    if (i > 0) expect(candle.start.getTime()).toBeGreaterThan(candles[i - 1]?.start.getTime() ?? 0);
    for (const value of [candle.open, candle.high, candle.low, candle.close]) expect(value).toMatch(/^\d+(?:\.\d+)?$/);
    expect(compareDecimals(candle.low, candle.high)).toBeLessThanOrEqual(0);
    for (const value of [candle.open, candle.close]) {
      expect(compareDecimals(candle.low, value)).toBeLessThanOrEqual(0);
      expect(compareDecimals(value, candle.high)).toBeLessThanOrEqual(0);
    }
  }
}

/** Price candles (ADR 0021): only assets asked for and supported, valid candles, clean failures. */
export function describeCandleProviderContract(name: string, contract: CandleContract): void {
  describe(`CandleProvider contract: ${name}`, () => {
    it('answers valid candles for the supported assets asked for, and nothing else', async () => {
      const provider = contract.create(replayFetch(contract.fixtures), new ManualClock());
      expect(provider.supports(contract.unsupported)).toBe(false);
      const request = { ...contract.request, assets: [...contract.request.assets, contract.unsupported] };
      const answer = await provider.getCandles(request);
      expect(answer.size).toBeGreaterThan(0);
      const asked = new Set(contract.request.assets.map((a) => a.asset));
      for (const [asset, candles] of answer) {
        expect(asked.has(asset), asset).toBe(true);
        expectValidCandles(candles, contract.request, provider.maxCandles);
      }
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          const answer = await provider.getCandles(contract.request);
          return { failedCount: answer.size === 0 ? 1 : 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

export interface IncentiveContract {
  readonly create: AdapterFactory<IncentiveProvider>;
  readonly fixtures: readonly RecordedExchange[];
  readonly minTvlUsd: DecimalString;
  /** Chains the adapter may answer for. */
  readonly chains: readonly ChainId[];
}

/** Incentive campaigns (block 3h): our chains only, above the minimum TVL, token rewards, not over. */
export function describeIncentiveProviderContract(name: string, contract: IncentiveContract): void {
  describe(`IncentiveProvider contract: ${name}`, () => {
    it('returns live campaigns on our chains, paid in tokens, above the minimum TVL', async () => {
      const clock = new ManualClock();
      const campaigns = await contract.create(replayFetch(contract.fixtures), clock).getCampaigns(contract.minTvlUsd);
      expect(campaigns.length).toBeGreaterThan(0);
      for (const campaign of campaigns) {
        expect(contract.chains).toContain(campaign.chainId);
        expect(compareDecimals(campaign.tvlUsd, contract.minTvlUsd)).toBeGreaterThanOrEqual(0);
        expect(campaign.apr).toMatch(/^-?\d+(?:\.\d+)?$/);
        expect(campaign.rewardSymbols.length).toBeGreaterThan(0);
        expect(campaign.depositSymbols).toHaveLength(campaign.depositPrices.length);
        if (campaign.endsAt) expect(campaign.endsAt.getTime()).toBeGreaterThan(clock.now());
      }
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const provider = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          const campaigns = await provider.getCampaigns(contract.minTvlUsd);
          return { failedCount: campaigns.length === 0 ? 1 : 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}
