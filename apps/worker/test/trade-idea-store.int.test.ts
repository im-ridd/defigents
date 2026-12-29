import { createDatabase, type DatabaseHandle } from '@defigents/db';
import type { NewIdea } from '@defigents/strategies';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { btcSwingsOf, PostgresTradeIdeaStore } from '../src/trade-idea-store.ts';

const AT = Date.UTC(2027, 0, 11, 4);
const H4 = 4 * 3_600_000;

let handle: DatabaseHandle;
let store: PostgresTradeIdeaStore;

beforeAll(() => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  store = new PostgresTradeIdeaStore(handle.db);
});

afterAll(async () => {
  await handle.close();
});

const IDEA: NewIdea = {
  plan: {
    coin: 'kPEPE',
    side: 'short',
    entry: 0.0000123,
    at: AT,
    stop: 0.00001290000000000001,
    target: 0.0000114,
    until: AT + 72 * H4,
    trailing: null,
  },
  facts: { range: { top: 0.000014, bottom: 0.0000125, from: AT - 40 * H4 }, volume: 1.5, btcSwings: null },
  atr: null,
};
const progress = { through: AT, stop: IDEA.plan.stop, best: IDEA.plan.entry, atr: null };

describe('the trade ideas on Postgres', () => {
  it('gives back the very same plan, and follows it to its end', async () => {
    expect(await store.open('range-break', 'kPEPE')).toBeNull();
    expect(await store.add('range-break', IDEA, progress)).toBe(true);
    expect(await store.add('range-break', IDEA, progress)).toBe(false);
    const open = await store.open('range-break', 'kPEPE');
    expect(open).toMatchObject({ plan: IDEA.plan, progress });

    const id = open?.id ?? '';
    const result = { ending: 'target', at: AT + H4, price: 0.0000114, result: 1.46 } as const;
    expect(await store.follow(id, { ...progress, through: AT + H4 }, result)).toBe(true);
    expect(await store.follow(id, progress, null)).toBe(false);
    expect(await store.open('range-break', 'kPEPE')).toBeNull();
  });

  it('does not know Bitcoin’s swings without its history', async () => {
    expect((await btcSwingsOf(handle.db, new Date(AT))).at(AT)).toBeNull();
  });
});
