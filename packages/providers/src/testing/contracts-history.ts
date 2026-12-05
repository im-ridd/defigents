import type { HistoryProvider, HistoryRequest } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { AdapterFactory } from './contracts.ts';
import { ManualClock, replayFetch, type RecordedExchange } from './fixtures.ts';

/** Steps at most before a history with a lower bound must say it is complete. */
const MAX_STEPS = 5;

export interface HistoryLowerBoundContract {
  readonly create: AdapterFactory<HistoryProvider>;
  readonly fixtures: readonly RecordedExchange[];
  /** Wallet, chain and lower bound of the recorded steps. */
  readonly request: Pick<HistoryRequest, 'wallet' | 'chain'> & { readonly notBefore: Date };
}

/**
 * A history read with a lower bound (followed wallets, ADR 0032): nothing older than the bound,
 * and complete once it gets there, in a few steps.
 */
export function describeHistoryLowerBoundContract(name: string, contract: HistoryLowerBoundContract): void {
  describe(`HistoryProvider lower bound contract: ${name}`, () => {
    it('reads nothing older than the bound and is complete once it gets there', async () => {
      const provider = contract.create(replayFetch(contract.fixtures), new ManualClock());
      const none = (): Promise<ReadonlySet<string>> => Promise.resolve(new Set<string>());
      let state: string | undefined;
      let complete = false;
      let read = 0;
      for (let step = 0; step < MAX_STEPS && !complete; step++) {
        const result = await provider.syncStep({ ...contract.request, known: none, state });
        for (const transaction of result.transactions) {
          expect(transaction.timestamp.getTime()).toBeGreaterThanOrEqual(contract.request.notBefore.getTime());
        }
        read += result.transactions.length;
        state = result.state;
        complete = result.complete;
      }
      expect(complete).toBe(true);
      expect(read).toBeGreaterThan(0);
    });
  });
}
