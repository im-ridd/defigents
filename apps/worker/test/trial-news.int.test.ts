import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  fundingTrialLog,
  schema,
  startFundingTrial,
  stopFundingTrial,
  withTenant,
  type DatabaseHandle,
} from '@defigents/db';
import { telegramMember, type TelegramMember } from '@defigents/db/testing/telegram';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { heldFundingCoins, PostgresCoinBasketStore, PostgresFundingTrialStore } from '../src/funding-trial-store.ts';
import { trialName, trialNews } from '../src/trial-news.ts';

const START = Date.parse('2026-12-28T00:00:00Z');
const HOUR = 3_600_000;

let owner: DatabaseHandle;
let handle: DatabaseHandle;
let operator: TelegramMember;

const event = (kind: string, message = `It ${kind}`) => ({ kind, message, details: {} });

const stepAt = (hours: number, ...events: ReturnType<typeof event>[]) => ({
  at: new Date(START + hours * HOUR),
  state: { cash: '1000' },
  equity: '1000',
  stopped: false,
  events,
});

async function started(config: unknown): Promise<string> {
  const id = randomUUID();
  expect(await startFundingTrial(handle.db, id, config)).toBe(true);
  return id;
}

beforeAll(async () => {
  owner = createDatabase({ connectionString: inject('ownerUrl') });
  handle = createDatabase({ connectionString: inject('appUrl') });
  const tenantId = randomUUID();
  await withTenant(handle.db, { tenantId }, (tx) => tx.insert(schema.tenants).values({ id: tenantId, name: 'Lab' }));
  operator = await telegramMember(handle.db, tenantId, owner.db);
});

afterAll(async () => {
  await handle.close();
  await owner.close();
});

describe('the coins held between exchanges', () => {
  it('are those of the open trials and points plans, once each', async () => {
    const store = new PostgresFundingTrialStore(handle.db);
    const holding = (...coins: string[]) => ({
      ...stepAt(1),
      state: { book: { positions: coins.map((coin) => ({ coin })) } },
    });
    const ids = [await started({ objective: 'income' }), await started({ kind: 'points-plan' })];
    await store.save(ids[0]!, holding('WLFI', 'VVV'));
    await store.save(ids[1]!, holding('VVV', 'ZEC'));
    // Its coins are read from Hyperliquid itself, and this one did not step yet.
    await new PostgresCoinBasketStore(handle.db).save(await started({ kind: 'coin-basket' }), holding('DOGE'));
    const fresh = await started({ objective: 'points' });
    expect(new Set(await heldFundingCoins(handle.db))).toEqual(new Set(['WLFI', 'VVV', 'ZEC']));

    for (const id of [...ids, fresh]) {
      await stopFundingTrial(handle.db, id);
      await store.save(id, { ...holding(), stopped: true });
    }
    expect(await heldFundingCoins(handle.db)).toEqual([]);
  });
});

describe('what a step of a trial tells', () => {
  it('is named as in the Lab', () => {
    expect(trialName({ kind: 'coin-basket', capital: '1000' })).toBe('Crowded coins');
    expect(trialName({ kind: 'points-plan' })).toBe('Airdrop points');
    expect(trialName({ kind: 'ichimoku', capital: '1000' })).toBe('Ichimoku');
    expect(trialName({ objective: 'income' })).toBe('Same coin, two exchanges');
    expect(trialName({ objective: 'points' })).toBe('Same coin, for points');
  });

  it('has the most important first, and leaves the rest to its page', () => {
    const opened = Array.from({ length: 9 }, (_, i) => event('opened', `Opened ${String(i)}`));
    const news = trialNews('Crowded coins', [...opened, event('closed', 'Closed X'), event('reviewed', 'Reviewed')]);
    expect(news?.data.lines).toHaveLength(8);
    expect(news?.data.lines.slice(0, 2)).toEqual(['Reviewed', 'Opened 0']);
    expect(news?.data.more).toBe(3);
    expect(trialNews('Crowded coins', [event('started'), event('transfer')])).toBeNull();
  });

  it('leaves out the nights Ichimoku only looked at its coins', () => {
    const reviewed = event('reviewed', 'Looked at 30 coins');
    expect(trialNews('Ichimoku', [reviewed])).toBeNull();
    expect(trialNews('Crowded coins', [reviewed])?.data.lines).toEqual(['Looked at 30 coins']);
    expect(trialNews('Ichimoku', [event('closed', 'Closed X'), reviewed])?.data.lines).toEqual([
      'Looked at 30 coins',
      'Closed X',
    ]);
    expect(trialNews('Ichimoku', [reviewed, event('error', 'Could not close X')])?.data.lines).toEqual([
      'Could not close X',
    ]);
  });

  it('reaches the platform account in one message, with what was saved', async () => {
    const id = await started({ kind: 'coin-basket' });
    const store = new PostgresCoinBasketStore(handle.db);
    await store.save(id, stepAt(1));
    expect(await operator.told('paper.trial')).toEqual([]);

    await store.save(id, stepAt(2, event('opened', 'Opened BTC, long'), event('reviewed', 'Reviewed 20 coins')));
    expect(await operator.told('paper.trial')).toEqual([
      {
        kind: 'paper.trial',
        data: { trial: 'Crowded coins', lines: ['Reviewed 20 coins', 'Opened BTC, long'], more: 0 },
      },
    ]);
    expect(new Set((await fundingTrialLog(handle.db, id, 10)).map((e) => e.kind))).toEqual(
      new Set(['started', 'reviewed', 'opened']),
    );
  });

  it('that traded nothing is told once a day', async () => {
    const id = await started({ kind: 'points-plan' });
    const store = new PostgresFundingTrialStore(handle.db);
    await store.save(id, stepAt(1, event('skipped', 'Round 1 misses 1 of its 3 pairs')));
    await store.save(id, stepAt(2, event('error', 'Could not close BTC')));
    expect((await operator.told('paper.trial')).map((a) => a.data)).toEqual([
      { trial: 'Airdrop points', lines: ['Round 1 misses 1 of its 3 pairs'], more: 0 },
    ]);

    await store.save(id, stepAt(3, event('closed', 'Closed BTC')));
    expect(await operator.told('paper.trial')).toHaveLength(1);
  });

  it('says nothing of a trial that is already over', async () => {
    const id = await started({ objective: 'income' });
    const store = new PostgresFundingTrialStore(handle.db);
    await stopFundingTrial(handle.db, id);
    await store.save(id, { ...stepAt(1, event('stopped', 'Stopped: +1 USDC in all')), stopped: true });
    expect(await operator.told('paper.trial')).toHaveLength(1);
    expect(await store.save(id, stepAt(2, event('opened')))).toBe(false);
    expect(await operator.told('paper.trial')).toEqual([]);
  });
});
