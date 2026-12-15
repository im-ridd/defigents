import type { Alert } from '@defigents/core';
import { describe, expect, it } from 'vitest';
import type { SignerState } from './signer-client.ts';
import { SignerWatch, UNREACHABLE_CHECKS } from './signer-watch.ts';

function watchOf(answers: (SignerState | Error)[]) {
  const raised: { alert: Alert; dedupKey: string }[] = [];
  const warnings: unknown[] = [];
  const watch = new SignerWatch({
    state: () => {
      const next = answers.shift() ?? 'unlocked';
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
    raise: (alert, once) => {
      raised.push({ alert, dedupKey: once.dedupKey });
      return Promise.resolve(1);
    },
    warn: (error) => warnings.push(error),
  });
  return { watch, raised, warnings };
}

describe('SignerWatch', () => {
  it('tells the operator when the signer is locked or has no passphrase', async () => {
    const { watch, raised } = watchOf(['unlocked', 'locked', 'uninitialized']);
    await watch.check();
    await watch.check();
    await watch.check();
    expect(raised.map((r) => r.dedupKey)).toEqual(['signer:locked', 'signer:uninitialized']);
    expect(raised[0]?.alert).toEqual({ kind: 'operator.signer.locked', data: { state: 'locked' } });
  });

  it('waits for a few unanswered checks in a row before saying the signer does not answer', async () => {
    const down = new Error('connection refused');
    const { watch, raised } = watchOf([down, down, 'unlocked', ...Array<Error>(UNREACHABLE_CHECKS + 1).fill(down)]);
    for (let i = 0; i < UNREACHABLE_CHECKS + 4; i += 1) await watch.check();
    expect(raised.map((r) => r.dedupKey)).toEqual(['signer:unreachable']);
  });

  it('never throws when the alert cannot be queued', async () => {
    const warnings: unknown[] = [];
    const watch = new SignerWatch({
      state: () => Promise.resolve('locked'),
      raise: () => Promise.reject(new Error('database down')),
      warn: (error) => warnings.push(error),
    });
    await expect(watch.check()).resolves.toBeUndefined();
    expect(warnings).toHaveLength(1);
  });
});
