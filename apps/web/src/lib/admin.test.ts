import type { OperatorBackupsResponse, OperatorSystemResponse } from '@defigents/api-contract';
import { describe, expect, it } from 'vitest';
import { attentionOf, sortedJobs, sortedProviders, type AdminData, type Job, type Provider } from './admin.ts';

const job = (name: string, lastOk: boolean | null): Job => ({
  job: name,
  queue: 'portfolio',
  lastStartedAt: null,
  lastFinishedAt: null,
  durationMs: null,
  lastOk,
  lastResult: null,
  lastError: null,
  lastSuccessAt: null,
  lastFailureAt: null,
  runs: 1,
  failures: 0,
  everyMs: null,
  nextAt: null,
});

const provider = (service: string, calls: number, breaker: Provider['breaker'] = 'closed', failures = 0): Provider => ({
  service,
  breaker,
  calls,
  failures,
  lastFailure: null,
  quota: [],
});

const system = (over: Partial<OperatorSystemResponse> = {}): OperatorSystemResponse => ({
  api: { version: 'dev' },
  worker: { version: 'dev', startedAt: '2026-12-31T00:00:00Z', reportedAt: '2026-12-31T00:00:00Z' },
  jobs: [job('refresh-prices', true)],
  queues: [],
  providers: [provider('kraken', 3)],
  database: { sizeBytes: 1 },
  ...over,
});

const backups = (status: OperatorBackupsResponse['status']): OperatorBackupsResponse => ({
  status,
  staleAfterHours: 30,
  backups: [],
});

const well: AdminData = {
  signer: { state: 'unlocked' },
  system: system(),
  backups: backups('ok'),
  scans: { wallets: [] },
};
const keys = (data: AdminData): string[] => attentionOf(data).map((item) => item.key);

describe('operator page', () => {
  it('asks for nothing when all is well, or not read yet', () => {
    expect(attentionOf(well)).toEqual([]);
    expect(attentionOf({ signer: undefined, system: undefined, backups: undefined, scans: undefined })).toEqual([]);
  });

  it('puts what stops things before what can wait', () => {
    const data = {
      ...well,
      signer: { state: 'locked' as const },
      system: system({ worker: null, jobs: [job('refresh-prices', false), job('x', null)] }),
      backups: backups('stale'),
    };
    expect(keys(data)).toEqual(['signer', 'worker', 'jobs', 'backups']);
    expect(attentionOf(data)[2]).toMatchObject({ what: '1 job failed at the last run', why: 'Prices' });
  });

  it('names the services that are paused', () => {
    const data = { ...well, system: system({ providers: [provider('a', 1, 'open'), provider('b', 1, 'half-open')] }) };
    expect(attentionOf(data)).toMatchObject([{ key: 'services', why: 'a, b' }]);
  });

  it('counts the networks whose history step failed', () => {
    const chain = { chainId: 'c', name: 'C', error: null, updatedAt: null, syncedAt: null, transactions: 0 };
    const wallet = {
      id: '1',
      workspaceId: '1',
      workspace: 'W',
      owner: null,
      label: 'L',
      managed: false,
      family: 'eip155',
      createdAt: '2026-12-31T00:00:00Z',
      chainsCheckedAt: null,
      lastSnapshotAt: null,
      chains: [
        { ...chain, state: 'failing' as const },
        { ...chain, state: 'complete' as const },
      ],
    };
    expect(attentionOf({ ...well, scans: { wallets: [wallet] } })).toMatchObject([
      { key: 'scans', what: '1 network not read at the last history step' },
    ]);
  });

  it('lists the failed jobs first, the others as they come', () => {
    const jobs = [job('a', true), job('b', null), job('c', false)];
    expect(sortedJobs(jobs).map((j) => j.job)).toEqual(['c', 'a', 'b']);
  });

  it('lists the paused services, then the failing, then the busiest; those never called apart', () => {
    const all = [
      provider('idle', 0),
      provider('few', 1),
      provider('many', 9),
      provider('bad', 2, 'closed', 1),
      provider('off', 0, 'open'),
    ];
    const { used, idle } = sortedProviders(all);
    expect(used.map((p) => p.service)).toEqual(['off', 'bad', 'many', 'few']);
    expect(idle.map((p) => p.service)).toEqual(['idle']);
  });
});
