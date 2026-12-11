import { decimal, type AirdropPointsProvider, type DecimalString, type PointsReading } from '@defigents/core';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { refreshPoints, type PointsStore, type PointsTarget } from './points-jobs.ts';

class FakeProgram implements AirdropPointsProvider {
  readonly id = 'fake-points';
  readonly source = 'imperial';
  readonly asked: string[] = [];
  readonly #points: ReadonlyMap<string, string>;
  readonly #failing: ReadonlySet<string>;

  constructor(points: Record<string, string>, failing: readonly string[] = []) {
    this.#points = new Map(Object.entries(points));
    this.#failing = new Set(failing);
  }

  points(address: string): Promise<PointsReading | null> {
    this.asked.push(address);
    if (this.#failing.has(address)) return Promise.reject(new Error('imperial down'));
    const points = this.#points.get(address);
    return Promise.resolve(points === undefined ? null : { points: decimal(points) });
  }
}

class MemoryStore implements PointsStore {
  readonly saved: { projectId: string; tenantId: string; points: DecimalString; day: string }[] = [];
  readonly #targets: PointsTarget[];

  constructor(targets: PointsTarget[]) {
    this.#targets = targets;
  }

  targets(): Promise<PointsTarget[]> {
    return Promise.resolve(this.#targets);
  }

  save(target: PointsTarget, points: DecimalString, day: string): Promise<void> {
    this.saved.push({ projectId: target.projectId, tenantId: target.tenantId, points, day });
    return Promise.resolve();
  }
}

const target = (tenantId: string, projectId: string, addresses: string[]): PointsTarget => ({
  tenantId,
  projectId,
  source: 'imperial',
  addresses,
});
const clock = new ManualClock(Date.parse('2026-12-11T09:00:00Z'));

describe('refreshPoints', () => {
  it('adds up the points of the wallets a workspace uses, and asks each address once', async () => {
    const program = new FakeProgram({ a: '1000.5', b: '24.5' });
    const store = new MemoryStore([target('t1', 'p', ['a', 'b', 'c']), target('t2', 'p', ['a'])]);
    expect(await refreshPoints({ programs: [program], store, clock })).toBe(2);
    expect(store.saved).toEqual([
      { tenantId: 't1', projectId: 'p', points: '1025', day: '2026-12-11' },
      { tenantId: 't2', projectId: 'p', points: '1000.5', day: '2026-12-11' },
    ]);
    expect(program.asked.toSorted((x, y) => x.localeCompare(y))).toEqual(['a', 'b', 'c']);
  });

  it('leaves alone a card none of whose wallets has points: what was noted by hand stays', async () => {
    const store = new MemoryStore([target('t1', 'p', ['nobody'])]);
    expect(await refreshPoints({ programs: [new FakeProgram({})], store, clock })).toBe(0);
    expect(store.saved).toEqual([]);
  });

  it('saves what it could, keeps the card whose wallet failed as it was, then fails', async () => {
    const program = new FakeProgram({ a: '10', b: '20' }, ['b']);
    const store = new MemoryStore([target('t1', 'p', ['a', 'b']), target('t2', 'q', ['a'])]);
    await expect(refreshPoints({ programs: [program], store, clock })).rejects.toThrow('imperial down');
    expect(store.saved).toEqual([{ tenantId: 't2', projectId: 'q', points: '10', day: '2026-12-11' }]);
  });

  it('skips programs it has no reader for', async () => {
    const store = new MemoryStore([target('t1', 'p', ['a'])]);
    expect(await refreshPoints({ programs: [], store, clock })).toBe(0);
  });
});
