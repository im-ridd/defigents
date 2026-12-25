import {
  evmChainId,
  TransferRefusedError,
  type ChainId,
  type TransferDraft,
  type TransferProvider,
  type TransferStatus,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { AGENTS_JOB, type TrackTransferData } from '@defigents/jobs';
import type { Job } from 'bullmq';
import {
  broadcastTransfer,
  createAgentsProcessor,
  prepareTransfer,
  trackDelay,
  trackTransfer,
  type AgentsJobDeps,
  type OperationStore,
  type SentOperation,
} from './transfer-jobs.ts';

const ARBITRUM = evmChainId(42161);
const TENANT = '00000000-0000-4000-8000-000000000001';
const OPERATION = '00000000-0000-4000-8000-000000000002';
const request = {
  chain: ARBITRUM,
  asset: `${ARBITRUM}/slip44:60`,
  from: '0x0000000000000000000000000000000000000001',
  to: '0x0000000000000000000000000000000000000002',
  amount: '1000',
};

const down = (): never => {
  throw new ProviderError('rpc', 'transient', 'HTTP 503');
};

function provider(id: string, behaviour: Partial<TransferProvider>, chains = [ARBITRUM]): TransferProvider {
  return {
    id,
    supportsChain: (chain: ChainId) => chains.includes(chain),
    prepare: () => Promise.reject(new Error('not expected')),
    broadcast: () => Promise.reject(new Error('not expected')),
    status: () => Promise.reject(new Error('not expected')),
    ...behaviour,
  };
}

const ready = (draft: TransferDraft) =>
  Promise.resolve({
    chain: draft.chain,
    asset: draft.asset,
    amount: draft.amount === 'max' ? 1n : draft.amount,
    fee: 10n,
    maxFee: 20n,
    transaction: '0x02',
  });

describe('prepareTransfer', () => {
  it('passes an outage on to the next provider', async () => {
    const result = await prepareTransfer(
      [provider('a', { prepare: () => Promise.resolve().then(down) }), provider('b', { prepare: ready })],
      request,
    );
    expect(result).toEqual({ status: 'ready', amount: '1000', fee: '10', maxFee: '20', transaction: '0x02' });
  });

  it("takes a refusal as the chain's answer, without asking anyone else", async () => {
    const refused = new TransferRefusedError('insufficient-funds', 'Not enough');
    const result = await prepareTransfer(
      [provider('a', { prepare: () => Promise.reject(refused) }), provider('b', { prepare: ready })],
      request,
    );
    expect(result).toEqual({ status: 'refused', reason: 'insufficient-funds', message: 'Not enough' });
  });

  it('refuses a chain nobody serves, and lets an outage of everyone propagate', async () => {
    expect(await prepareTransfer([], request)).toMatchObject({ status: 'refused', reason: 'unsupported' });
    await expect(
      prepareTransfer([provider('a', { prepare: () => Promise.resolve().then(down) })], request),
    ).rejects.toBeInstanceOf(ProviderError);
    await expect(prepareTransfer([], { ...request, asset: 'solana:x/token:y' })).rejects.toThrow();
  });
});

describe('broadcastTransfer', () => {
  it('sends the same bytes to the next provider when the first is down', async () => {
    const sent: string[] = [];
    const result = await broadcastTransfer(
      [
        provider('a', { broadcast: () => Promise.resolve().then(down) }),
        provider('b', {
          broadcast: (_chain, signed) => {
            sent.push(signed);
            return Promise.resolve('0xhash');
          },
        }),
      ],
      { chain: ARBITRUM, signed: '0x02ff' },
    );
    expect(result).toEqual({ status: 'sent', hash: '0xhash' });
    expect(sent).toEqual(['0x02ff']);
  });
});

describe('trackTransfer', () => {
  function setup(status: TransferStatus, operation: SentOperation | undefined = sentOperation()) {
    const finished: string[] = [];
    const scheduled: { data: TrackTransferData; delay: number }[] = [];
    const arrivals: { data: TrackTransferData; delay: number }[] = [];
    const refreshed: string[] = [];
    const store: OperationStore = {
      sent: () => Promise.resolve(operation),
      finish: (_ref, final) => {
        finished.push(final);
        return Promise.resolve();
      },
    };
    const deps = {
      providers: [provider('a', { status: () => Promise.resolve(status) })],
      store,
      schedule: (data: TrackTransferData, delay: number) => {
        scheduled.push({ data, delay });
        return Promise.resolve();
      },
      scheduleArrival: (data: TrackTransferData, delay: number) => {
        arrivals.push({ data, delay });
        return Promise.resolve();
      },
      refresh: (tenantId: string) => {
        refreshed.push(tenantId);
        return Promise.resolve();
      },
    };
    return { deps, finished, scheduled, arrivals, refreshed };
  }

  function sentOperation(kind: SentOperation['kind'] = 'transfer'): SentOperation {
    return { kind, chainId: ARBITRUM, txHash: '0xhash', sentAt: new Date() };
  }

  const data = (round = 0): TrackTransferData => ({ tenantId: TENANT, operationId: OPERATION, round });

  it('looks again later while the transaction is pending, less and less often', async () => {
    const { deps, finished, scheduled } = setup('pending');
    expect(await trackTransfer(deps, data(2))).toBe('pending');
    expect(finished).toEqual([]);
    expect(scheduled).toEqual([{ data: data(3), delay: 40_000 }]);
    expect(trackDelay(0)).toBe(5000);
    expect(trackDelay(50)).toBe(120_000);
    const last = setup('pending');
    await trackTransfer(last.deps, data(120));
    expect(last.scheduled).toEqual([]);
  });

  it('records a final status and refreshes the balances once something moved', async () => {
    const confirmed = setup('confirmed');
    expect(await trackTransfer(confirmed.deps, data())).toBe('confirmed');
    expect(confirmed.finished).toEqual(['confirmed']);
    expect(confirmed.refreshed).toEqual([TENANT]);
    const dropped = setup('dropped');
    await trackTransfer(dropped.deps, data());
    expect(dropped.finished).toEqual(['dropped']);
    expect(dropped.refreshed).toEqual([]);
  });

  it('looks for a deposit on the venue once it is final on chain (ADR 0052)', async () => {
    const landed = setup('confirmed', sentOperation('venue-deposit'));
    await trackTransfer(landed.deps, data(4));
    expect(landed.arrivals).toEqual([{ data: data(0), delay: 10_000 }]);
    const lost = setup('failed', sentOperation('venue-deposit'));
    await trackTransfer(lost.deps, data());
    const plain = setup('confirmed');
    await trackTransfer(plain.deps, data());
    expect([...lost.arrivals, ...plain.arrivals]).toEqual([]);
  });

  it('leaves alone an operation that is no longer sent', async () => {
    const { deps, finished, scheduled } = setup('confirmed');
    deps.store.sent = () => Promise.resolve(undefined);
    expect(await trackTransfer(deps, data())).toBeUndefined();
    expect([...finished, ...scheduled]).toEqual([]);
  });
});

describe('the agents queue', () => {
  it('reads the wallets of a workspace again when a swap moved its balances (3-10i)', async () => {
    const refreshed: string[] = [];
    const deps = {
      refresh: (tenantId: string) => {
        refreshed.push(tenantId);
        return Promise.resolve();
      },
    } as unknown as AgentsJobDeps;
    const process = createAgentsProcessor(deps);
    await process({ name: AGENTS_JOB.balancesChanged, data: { tenantId: TENANT } } as unknown as Job);
    expect(refreshed).toEqual([TENANT]);
    await expect(
      process({ name: AGENTS_JOB.balancesChanged, data: { tenantId: 'x' } } as unknown as Job),
    ).rejects.toThrow();
    expect(refreshed).toHaveLength(1);
  });

  it('answers a live look at a wallet in view (ADR 0052)', async () => {
    const asked: unknown[] = [];
    const answer = { holdings: 'a', changed: false, pricedAt: null, read: 1 };
    const deps = {
      liveWallets: {
        look: (data: unknown) => {
          asked.push(data);
          return Promise.resolve(answer);
        },
      },
    } as unknown as AgentsJobDeps;
    const data = { tenantId: TENANT, walletIds: [OPERATION], full: false };
    const process = createAgentsProcessor(deps);
    expect(await process({ name: AGENTS_JOB.lookAtWallet, data } as unknown as Job)).toBe(answer);
    expect(asked).toEqual([data]);
  });
});
