import {
  DepositSwapRefusedError,
  type AssetId,
  type DepositSwapQuoter,
  type DepositSwapRefusal,
  type DepositSwapRequest,
  type HeldSwapFee,
  type SwapFeeHolder,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { FetchFn } from '../http.ts';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock } from './fixtures.ts';

/** Capability contract suite of the swaps with a deposit address (ADR 0056): the quotes. */

export interface DepositSwapQuoteContract {
  readonly create: AdapterFactory<DepositSwapQuoter>;
  readonly recordedAt: Date;
  /** Answers every request below. */
  readonly fetch: FetchFn;
  /** Asked without a fee of ours. */
  readonly request: DepositSwapRequest;
  /** The same swap with our fee: a service that cannot take it must refuse without being called. */
  readonly withFee: DepositSwapRequest;
  readonly tooSmall: DepositSwapRequest;
  readonly tooLarge: DepositSwapRequest;
  /** A coin the service does not have. */
  readonly unknownCoin: AssetId;
  /** Whether the service says the least it delivers. */
  readonly promisesMinimum: boolean;
}

const silentFetch: FetchFn = () => Promise.reject(new Error('no call expected'));

async function refusalOf(run: () => Promise<unknown>): Promise<DepositSwapRefusal> {
  const outcome = await run().then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(outcome).toBeInstanceOf(DepositSwapRefusedError);
  return (outcome as DepositSwapRefusedError).reason;
}

/**
 * A quote for exactly what was asked, our fee inside it or refused, refusals told apart, and an outage
 * never mistaken for "this service does not do it".
 */
export function describeDepositSwapQuoteContract(name: string, contract: DepositSwapQuoteContract): void {
  describe(`DepositSwapQuoter contract: ${name}`, () => {
    const quoter = (fetch: FetchFn) => contract.create(fetch, new ManualClock(contract.recordedAt.getTime()));
    const { request, withFee } = contract;

    it('quotes what was asked', async () => {
      const service = quoter(contract.fetch);
      expect(service.supports(request.sell, request.buy)).toBe(true);
      const quote = await service.quote(request);
      expect(quote).toMatchObject({
        provider: service.id,
        sell: request.sell,
        buy: request.buy,
        sellAmount: request.amount,
        appFeeBps: 0,
      });
      expect(quote.expectedBuy).toBeGreaterThan(0n);
      expect(quote.expiresAt.getTime()).toBeGreaterThan(contract.recordedAt.getTime());
      if (contract.promisesMinimum) {
        expect(quote.minBuy).toBeGreaterThan(0n);
        expect(quote.minBuy).toBeLessThanOrEqual(quote.expectedBuy);
        expect(quote.seconds).toBeGreaterThan(0);
      } else {
        expect(quote.minBuy).toBeNull();
      }
    });

    it('takes our fee inside the quote, or refuses it without calling anyone', async () => {
      const service = quoter(contract.fetch);
      if (service.takesAppFee) {
        expect((await service.quote(withFee)).appFeeBps).toBe(withFee.appFeeBps);
      } else {
        expect(await refusalOf(() => quoter(silentFetch).quote(withFee))).toBe('unsupported');
      }
    });

    it('says when the amount is too small or too large', async () => {
      const service = quoter(contract.fetch);
      expect(await refusalOf(() => service.quote(contract.tooSmall))).toBe('too-small');
      expect(await refusalOf(() => service.quote(contract.tooLarge))).toBe('too-large');
    });

    it('refuses, without calling anyone, what it cannot swap', async () => {
      const silent = quoter(silentFetch);
      expect(silent.supports(request.sell, contract.unknownCoin)).toBe(false);
      expect(silent.supports(request.sell, request.sell)).toBe(false);
      expect(await refusalOf(() => silent.quote({ ...request, buy: contract.unknownCoin }))).toBe('unsupported');
      expect(await refusalOf(() => silent.quote({ ...request, buy: request.sell }))).toBe('rejected');
      expect(await refusalOf(() => silent.quote({ ...request, amount: 0n }))).toBe('rejected');
      expect(await refusalOf(() => silent.quote({ ...request, appFeeBps: 2001 }))).toBe('rejected');
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s, never as a refusal',
      async (_label, scenario) => {
        await expectCleanFailure(async () => {
          await quoter(scenario.fetch).quote(request);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}

/** The fees a service holds for us (docs/piani/fase-swap-6.md). */
export interface SwapFeeHolderContract {
  readonly create: AdapterFactory<SwapFeeHolder>;
  /** Answers for both accounts. */
  readonly fetch: FetchFn;
  readonly account: string;
  readonly empty: string;
  /** Coins that must be there, as recorded. */
  readonly expected: readonly HeldSwapFee[];
}

/** Every amount above zero, nothing for an empty account, and an outage never mistaken for one. */
export function describeSwapFeeHolderContract(name: string, contract: SwapFeeHolderContract): void {
  describe(`SwapFeeHolder contract: ${name}`, () => {
    const holder = (fetch: FetchFn): SwapFeeHolder => contract.create(fetch, new ManualClock());

    it('tells what is held, coin by coin', async () => {
      const held = await holder(contract.fetch).held(contract.account);
      expect(held).toEqual(expect.arrayContaining([...contract.expected]));
      expect(held.every(({ units }) => units > 0n)).toBe(true);
    });

    it('tells an account without anything', async () => {
      expect(await holder(contract.fetch).held(contract.empty)).toEqual([]);
    });

    it.each(failureScenarios(undefined).map((s) => [s.name, s] as const))(
      'fails cleanly on %s, never as an empty account',
      async (_label, scenario) => {
        await expectCleanFailure(async () => {
          await holder(scenario.fetch).held(contract.account);
          return { failedCount: 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}
