import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import { withUser } from '../src/context.ts';
import { tradeIdeaChoices, tradeIdeas, users } from '../src/schema/index.ts';
import {
  followTradeIdea,
  openTradeIdea,
  openTradeIdeas,
  allOpenTradeIdeas,
  endedTradeIdeas,
  tradeIdeaOutcomes,
  type TradeIdeaStart,
} from '../src/trade-ideas.ts';
import { appDatabase, expectDbRefusal } from './helpers.ts';

const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';
const HOUR = 3_600_000;

let handle: DatabaseHandle;

beforeAll(() => {
  handle = appDatabase();
});

afterAll(async () => {
  await handle.close();
});

const AT = new Date('2026-12-29T12:00:00Z');

const idea = (over: Partial<TradeIdeaStart> = {}): TradeIdeaStart => ({
  signal: 'range-break',
  coin: 'ETH',
  side: 'short',
  at: AT,
  entry: '2985.1',
  stop: '3105.0000000000005',
  target: '2805.25',
  until: new Date(AT.getTime() + 288 * HOUR),
  trailing: null,
  facts: { range: { top: 3200, bottom: 3000, from: 0 }, volume: 2, btcSwings: 'agitated' },
  progress: { through: AT.getTime(), stop: 3105.0000000000005, best: 2985.1, atr: null },
  ...over,
});

const only = async (coin: string) => {
  const [row] = await openTradeIdeas(handle.db, 'range-break', coin);
  if (row === undefined) throw new Error('no open idea');
  return row;
};

/** A person on their own. */
async function person(): Promise<string> {
  const userId = randomUUID();
  await withUser(handle.db, userId, (tx) => tx.insert(users).values({ id: userId, displayName: 'Chooser' }));
  return userId;
}

describe('what a person chose on an idea', () => {
  it('is theirs alone, made once, and never on an idea that ended', async () => {
    await openTradeIdea(handle.db, idea({ coin: 'LTC' }));
    const { id } = await only('LTC');
    const [alice, bob] = [await person(), await person()];
    const choose = (as: string, choice: string, userId = as) =>
      withUser(handle.db, as, (tx) => tx.insert(tradeIdeaChoices).values({ userId, ideaId: id, choice, price: '1' }));
    await choose(alice, 'take');
    await expectDbRefusal(choose(alice, 'pass'), /trade_idea_choices_pkey/, '23505');
    await expectDbRefusal(choose(bob, 'maybe'), /trade_idea_choices_values/, CHECK_VIOLATION);
    await expectDbRefusal(choose(bob, 'take', alice), /row-level security/, INSUFFICIENT_PRIVILEGE);
    const change = withUser(handle.db, alice, (tx) => tx.update(tradeIdeaChoices).set({ choice: 'pass' }));
    await expectDbRefusal(change, /permission denied/, INSUFFICIENT_PRIVILEGE);

    const end = { ending: 'stop', at: new Date(AT.getTime() + 4 * HOUR), exit: '3105', result: -1.03 };
    await followTradeIdea(handle.db, id, idea().progress, end);
    await expectDbRefusal(choose(bob, 'take'), /row-level security/, INSUFFICIENT_PRIVILEGE);
    const seen = async (as: string) =>
      (await withUser(handle.db, as, tradeIdeaOutcomes))
        .filter((o) => Math.abs((o.result ?? 0) + 1.03) < 1e-9)
        .map((o) => o.choice);
    expect([await seen(alice), await seen(bob)]).toEqual([['take'], [null]]);
    expect((await allOpenTradeIdeas(handle.db)).map((row) => row.id)).not.toContain(id);
  });
});

describe('trade ideas (Agents 14)', () => {
  it('keeps one open idea of a signal on a coin, and every digit of its prices', async () => {
    expect(await openTradeIdea(handle.db, idea())).toBe(true);
    const later = new Date(AT.getTime() + 4 * HOUR);
    expect(await openTradeIdea(handle.db, idea())).toBe(false);
    expect(await openTradeIdea(handle.db, idea({ at: later }))).toBe(false);
    // Another signal, or another coin, is another matter.
    expect(await openTradeIdea(handle.db, idea({ signal: 'breakout', until: null, target: null, trailing: 6 }))).toBe(
      true,
    );
    const row = await only('ETH');
    expect(row).toMatchObject({ side: 'short', at: AT, ending: null, result: null });
    expect(row.stop).toBe('3105.0000000000005');
  });

  it('follows an idea to its end, which then stays as it is', async () => {
    expect(await openTradeIdea(handle.db, idea({ coin: 'SOL' }))).toBe(true);
    const { id } = await only('SOL');
    const progress = { through: AT.getTime() + 4 * HOUR, stop: 3105, best: 2900, atr: null };
    expect(await followTradeIdea(handle.db, id, progress, null)).toBe(true);
    expect((await only('SOL')).progress).toEqual(progress);

    const end = { ending: 'target', at: new Date(AT.getTime() + 8 * HOUR), exit: '2805.25', result: 1.4 };
    expect(await followTradeIdea(handle.db, id, progress, end)).toBe(true);
    expect(await followTradeIdea(handle.db, id, progress, { ...end, ending: 'stop' })).toBe(false);
    expect(await openTradeIdeas(handle.db, 'range-break', 'SOL')).toEqual([]);
    const row = (await endedTradeIdeas(handle.db, 50)).find((r) => r.id === id);
    expect(row).toMatchObject({ ending: 'target', endedAt: end.at, exit: '2805.25', result: 1.4 });
    // Its place is free again, but not for the same candle.
    expect(await openTradeIdea(handle.db, idea({ coin: 'SOL' }))).toBe(false);
    expect(await openTradeIdea(handle.db, idea({ coin: 'SOL', at: new Date(AT.getTime() + 8 * HOUR) }))).toBe(true);
  });

  it('refuses a plan that makes no sense, and any direct write', async () => {
    await expectDbRefusal(
      openTradeIdea(handle.db, idea({ coin: 'BTC', side: 'long' })),
      /trade_ideas_plan/,
      CHECK_VIOLATION,
    );
    await expectDbRefusal(
      openTradeIdea(handle.db, idea({ coin: 'BTC', signal: 'hunch' })),
      /trade_ideas_names/,
      CHECK_VIOLATION,
    );
    await expectDbRefusal(
      handle.db.insert(tradeIdeas).values({ ...idea({ coin: 'BTC' }) }),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
    await expectDbRefusal(handle.db.delete(tradeIdeas), /permission denied/, INSUFFICIENT_PRIVILEGE);
  });
});
