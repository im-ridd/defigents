import {
  TransferRefusedError,
  type ChainId,
  type TransferDraft,
  type TransferProvider,
  type TransferStatus,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { FetchFn } from '../http.ts';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { ManualClock } from './fixtures.ts';

export interface TransferCase {
  readonly draft: TransferDraft;
  /** Answers the recorded requests of this transfer. */
  readonly fetch: FetchFn;
}

export interface TransferContract {
  readonly create: AdapterFactory<TransferProvider>;
  /** A transfer the wallet can make. */
  readonly ready: TransferCase;
  /** More than the wallet holds. */
  readonly tooMuch: TransferCase;
  /** A transaction already on-chain and where it stands. */
  readonly sent: { chain: ChainId; hash: string; sentAt: Date; fetch: FetchFn; expected: TransferStatus };
  readonly unsupportedChain: ChainId;
  /** The provider's "rate limited" answer delivered with HTTP 200, when it has one. */
  readonly rateLimitBody?: unknown;
}

async function refusalOf(run: () => Promise<unknown>): Promise<TransferRefusedError> {
  const error: unknown = await run().then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(TransferRefusedError);
  return error as TransferRefusedError;
}

/**
 * Transfers of managed wallets (Agents 2): a transfer is built and simulated, a transfer that cannot
 * happen is a refusal with its reason, and an outage is never mistaken for a refusal (the user would
 * read "not enough funds" when the provider is down).
 */
export function describeTransferProviderContract(name: string, contract: TransferContract): void {
  describe(`TransferProvider contract: ${name}`, () => {
    const provider = (fetch: FetchFn) => contract.create(fetch, new ManualClock());

    it('builds the transfer asked, with a fee no larger than its ceiling', async () => {
      const { draft } = contract.ready;
      const prepared = await provider(contract.ready.fetch).prepare(draft);
      expect(prepared).toMatchObject({ chain: draft.chain, asset: draft.asset });
      if (draft.amount !== 'max') expect(prepared.amount).toBe(draft.amount);
      expect(prepared.fee).toBeGreaterThan(0n);
      expect(prepared.maxFee).toBeGreaterThanOrEqual(prepared.fee);
      expect(prepared.transaction.length).toBeGreaterThan(0);
    });

    it('refuses more than the wallet holds', async () => {
      const refused = await refusalOf(() => provider(contract.tooMuch.fetch).prepare(contract.tooMuch.draft));
      expect(refused.reason).toBe('insufficient-funds');
    });

    it('refuses a chain it does not serve, without calling anyone', async () => {
      const silent = provider(() => Promise.reject(new Error('no call expected')));
      expect(silent.supportsChain(contract.unsupportedChain)).toBe(false);
      expect(silent.supportsChain(contract.ready.draft.chain)).toBe(true);
      const draft = { ...contract.ready.draft, chain: contract.unsupportedChain };
      expect((await refusalOf(() => silent.prepare(draft))).reason).toBe('unsupported');
    });

    it('tells where a sent transaction stands', async () => {
      const { chain, hash, sentAt, fetch, expected } = contract.sent;
      expect(await provider(fetch).status(chain, hash, sentAt)).toBe(expected);
    });

    it.each(failureScenarios(contract.rateLimitBody).map((s) => [s.name, s] as const))(
      'fails cleanly on %s, never as a refusal',
      async (_label, scenario) => {
        // Its calls run together: the breaker may open before the first of them gives up.
        await expectCleanFailure(async () => {
          await contract.create(scenario.fetch, new ManualClock()).prepare(contract.ready.draft);
          return { failedCount: 0, requested: 1 };
        }, [...scenario.kinds, 'circuit-open']);
      },
    );
  });
}
