import {
  parseAssetId,
  type AssetId,
  type ChainId,
  type LiveHoldingsReader,
  type LiveHoldingsRequest,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { expectCleanFailure, failureScenarios, type AdapterFactory } from './contracts.ts';
import { constantFetch, ManualClock, replayFetch, type RecordedExchange } from './fixtures.ts';

/** Capability contract suite of the live look at a wallet (ADR 0052). */
export interface LiveHoldingsContract {
  readonly create: AdapterFactory<LiveHoldingsReader>;
  readonly fixtures: readonly RecordedExchange[];
  /** The request the fixtures were recorded with. */
  readonly request: LiveHoldingsRequest;
  /** Amounts as recorded; 0 for an asset looked at and not held. */
  readonly expected: Readonly<Record<AssetId, bigint>>;
  /** An asset asked that is not a token: left out of the answer. */
  readonly unreadable?: AssetId | undefined;
  readonly unsupportedChain: ChainId;
  /** The provider's "rate limited" answer delivered with HTTP 200, when it has one. */
  readonly rateLimitBody?: unknown;
}

/** Exact amounts of the chain asked, zeros included; what cannot be read is missing or fails cleanly. */
export function describeLiveHoldingsContract(name: string, contract: LiveHoldingsContract): void {
  describe(`LiveHoldingsReader contract: ${name}`, () => {
    const { request } = contract;

    it('reads the native coin and the tokens asked, 0 for what is not held', async () => {
      const held = await contract.create(replayFetch(contract.fixtures), new ManualClock()).liveHoldings(request);
      for (const [asset, raw] of Object.entries(contract.expected)) expect(held.get(asset as AssetId), asset).toBe(raw);
      for (const [asset, raw] of held) {
        expect(parseAssetId(asset).chainId).toBe(request.chain);
        expect(raw >= 0n).toBe(true);
      }
      if (contract.unreadable !== undefined) expect(held.has(contract.unreadable)).toBe(false);
    });

    it('does not claim chains it cannot read, and refuses them without asking', async () => {
      const reader = contract.create(constantFetch(500, {}), new ManualClock());
      expect(reader.supportsChain(request.chain)).toBe(true);
      expect(reader.supportsChain(contract.unsupportedChain)).toBe(false);
      await expect(reader.liveHoldings({ ...request, chain: contract.unsupportedChain })).rejects.toMatchObject({
        kind: 'rejected',
      });
    });

    it.each(failureScenarios(contract.rateLimitBody).map((s) => [s.name, s] as const))(
      'fails cleanly on %s',
      async (_label, scenario) => {
        const reader = contract.create(scenario.fetch, new ManualClock());
        await expectCleanFailure(async () => {
          const held = await reader.liveHoldings(request);
          return { failedCount: held.size === 0 ? 1 : 0, requested: 1 };
        }, scenario.kinds);
      },
    );
  });
}
