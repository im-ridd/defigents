import { randomUUID } from 'node:crypto';
import { createDatabase, schema, withTenant, type DatabaseHandle } from '@defigents/db';
import { telegramMember, type TelegramMember } from '@defigents/db/testing/telegram';
import type { NewIdea } from '@defigents/strategies';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { btcSwingsOf, PostgresTradeIdeaStore } from '../src/trade-idea-store.ts';

const AT = Date.UTC(2027, 0, 11, 4);
const H4 = 4 * 3_600_000;

let handle: DatabaseHandle;
let owner: DatabaseHandle;
let store: PostgresTradeIdeaStore;
let operator: TelegramMember;

beforeAll(async () => {
  handle = createDatabase({ connectionString: inject('appUrl') });
  owner = createDatabase({ connectionString: inject('ownerUrl') });
  store = new PostgresTradeIdeaStore(handle.db);
  const tenantId = randomUUID();
  await withTenant(handle.db, { tenantId }, (tx) => tx.insert(schema.tenants).values({ id: tenantId, name: 'Ideas' }));
  operator = await telegramMember(handle.db, tenantId, owner.db);
});

afterAll(async () => {
  await handle.close();
  await owner.close();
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
  facts: {
    range: { top: 0.000014, bottom: 0.0000125, from: AT - 40 * H4 },
    volume: 1.5,
    btcSwings: null,
    btcDay: null,
  },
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

  it('tells of each new idea, five a day at most, and of how many are open on the same side', async () => {
    await operator.told('ideas.new');
    const nextDay = AT + 24 * 3_600_000;
    const on = (coin: string, at: number): Promise<boolean> =>
      store.add('range-break', { ...IDEA, plan: { ...IDEA.plan, coin, at } }, progress);
    for (const coin of ['UNI', 'UNI', 'AAVE', 'CRV', 'ENA', 'ICP', 'NEAR']) await on(coin, nextDay);
    const told = await operator.told('ideas.new');
    expect(told.map((a) => a.kind)).toEqual(Array.from({ length: 5 }, () => 'ideas.new'));
    const all = told.map((a) => JSON.stringify(a.data));
    expect(all[0]).toContain('UNI broke out of its range');
    expect(all[1]).toContain('1 other short idea is open');
    expect(all.map((text) => text.includes('"last":true'))).toEqual([false, false, false, false, true]);
    await on('ZRO', nextDay + 24 * 3_600_000);
    expect(await operator.told('ideas.new')).toHaveLength(1);
  });

  it('does not know Bitcoin’s swings without its history', async () => {
    expect((await btcSwingsOf(handle.db, new Date(AT))).at(AT)).toBeNull();
  });
});
