import type { GateStatus } from '@defigents/providers';
import { describe, expect, it } from 'vitest';
import { FAILURE_STREAK, FailureStreaks, quotaAlerts, swapGasAlert, swapPausedAlert } from './operator-watch.ts';

const run = (ok: boolean, job = 'snapshot') => ({ job, queue: 'portfolio', ok, error: ok ? null : 'boom' });

describe('FailureStreaks', () => {
  it('raises once every few failures in a row, and forgets them after a success', () => {
    const streaks = new FailureStreaks();
    const results = Array.from({ length: FAILURE_STREAK * 2 }, () => streaks.record(run(false)));
    expect(results.filter((r) => r !== undefined).map((r) => r.alert.data.failures)).toEqual([
      FAILURE_STREAK,
      FAILURE_STREAK * 2,
    ]);
    expect(results[FAILURE_STREAK - 1]?.once.dedupKey).toBe('job:snapshot');
    streaks.record(run(true));
    expect(streaks.record(run(false))).toBeUndefined();
  });

  it('counts each job apart', () => {
    const streaks = new FailureStreaks();
    for (let i = 1; i < FAILURE_STREAK; i++) streaks.record(run(false, 'a'));
    expect(streaks.record(run(false, 'b'))).toBeUndefined();
    expect(streaks.record(run(false, 'a'))).toBeDefined();
  });
});

describe('quotaAlerts', () => {
  const gate = (quota: GateStatus['quota']): GateStatus => ({
    service: 'zerion',
    breaker: 'closed',
    calls: 0,
    failures: 0,
    lastFailure: null,
    quota,
  });

  it('raises for each budget used up, with a cooldown that fits the period', () => {
    const alerts = quotaAlerts([
      gate([
        { period: 'day', used: 250, limit: 250 },
        { period: 'month', used: 10, limit: 9000 },
      ]),
    ]);
    expect(alerts).toEqual([
      {
        alert: { kind: 'operator.provider.quota', data: { provider: 'zerion', period: 'day', used: 250, limit: 250 } },
        once: { dedupKey: 'quota:zerion:day', cooldownSeconds: 12 * 3600 },
      },
    ]);
  });

  it('ignores providers without a budget', () => {
    expect(quotaAlerts([gate([{ period: 'day', used: 0, limit: 0 }])])).toEqual([]);
  });
});

describe('swapGasAlert', () => {
  it('tells each network once, and again when the wallet can no longer pay', () => {
    const { alert, once } = swapGasAlert('Arbitrum', false);
    expect(alert).toEqual({ kind: 'operator.swap.gas', data: { network: 'Arbitrum', empty: false } });
    expect(swapGasAlert('Arbitrum', true).once.dedupKey).not.toBe(once.dedupKey);
    expect(swapGasAlert('Ethereum', false).once.dedupKey).not.toBe(once.dedupKey);
  });
});

describe('swapPausedAlert', () => {
  it('says which provider is left out and whether it was opening a swap, a few times a day at most', () => {
    expect(swapPausedAlert('relay', 'open')).toEqual({
      alert: { kind: 'operator.swap.paused', data: { provider: 'relay', opening: true } },
      once: { dedupKey: 'swap-provider:relay', cooldownSeconds: 6 * 3600 },
    });
    expect(swapPausedAlert('relay', 'quote').alert.data.opening).toBe(false);
  });
});
