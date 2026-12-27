import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DatabaseHandle } from '../src/client.ts';
import {
  coinBasket,
  fundingTrial,
  fundingTrialCurves,
  fundingTrialLog,
  hourlyFunding,
  meanFunding,
  openCoinBaskets,
  openFundingTrials,
  ichimokuTrial,
  openIchimokuTrials,
  recentIchimokuTrials,
  openPointsPlans,
  pointsPlan,
  postLimitProbe,
  recentCoinBaskets,
  recentFundingTrials,
  recentPointsPlans,
  saveFundingStep,
  settledLimitProbes,
  settleLimitProbe,
  startFundingTrial,
  stopFundingTrial,
  waitingLimitProbes,
  type FundingTrialStep,
} from '../src/funding-trials.ts';
import { recordMarketMetrics } from '../src/index.ts';
import { fundingTrials } from '../src/schema/index.ts';
import { appDatabase, expectDbRefusal } from './helpers.ts';

const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';
const CONFIG = { objective: 'income', capital: '1000', venues: ['hyperliquid', 'pacifica'] };
const at = (time: string): Date => new Date(`2026-12-23T${time}Z`);

const step = (change: Partial<FundingTrialStep> = {}): FundingTrialStep => ({
  at: at('16:05:00'),
  state: { positions: [] },
  equity: '1000',
  stopped: false,
  events: [],
  ...change,
});

let handle: DatabaseHandle;

beforeAll(() => {
  handle = appDatabase();
});

afterAll(async () => {
  await handle.close();
});

describe('funding trials (Agents 5)', () => {
  it('follows a trial from its start to its stop', async () => {
    const { db } = handle;
    const id = randomUUID();
    expect(await startFundingTrial(db, id, CONFIG)).toBe(true);
    expect(await fundingTrial(db, id)).toMatchObject({ config: CONFIG, status: 'running', state: null });

    expect(await saveFundingStep(db, id, step())).toBe(true);
    const opened = { kind: 'opened', message: 'Opened SOL', details: { coin: 'SOL' } };
    expect(await saveFundingStep(db, id, step({ at: at('16:40:00'), equity: '1001.5', events: [opened] }))).toBe(true);
    await saveFundingStep(db, id, step({ at: at('17:05:00'), equity: '1002' }));
    // One point an hour, the last of the hour.
    const curve = await fundingTrialCurves(db, [id]);
    expect(curve.map((p) => [p.at.toISOString().slice(11, 13), p.equity])).toEqual([
      ['16', '1001.5'],
      ['17', '1002'],
    ]);

    expect(await stopFundingTrial(db, id)).toBe(true);
    expect(await stopFundingTrial(db, id)).toBe(false);
    expect((await openFundingTrials(db)).find((t) => t.id === id)?.status).toBe('stopping');
    const stopped = { kind: 'stopped', message: 'Stopped', details: {} };
    expect(await saveFundingStep(db, id, step({ at: at('17:10:00'), stopped: true, events: [stopped] }))).toBe(true);
    expect(await fundingTrial(db, id)).toMatchObject({ status: 'stopped', stoppedAt: at('17:10:00') });
    expect((await openFundingTrials(db)).some((t) => t.id === id)).toBe(false);
    // What ended stays as it ended.
    expect(await saveFundingStep(db, id, step({ equity: '5' }))).toBe(false);
    expect(new Set((await fundingTrialLog(db, id, 10)).map((e) => e.kind))).toEqual(
      new Set(['started', 'opened', 'stopped']),
    );
  });

  it('keeps the points plans apart from the trials, in the same tables', async () => {
    const { db } = handle;
    const [trial, plan] = [randomUUID(), randomUUID()];
    const config = { kind: 'points-plan', campaigns: ['arch'], opposites: ['hyperliquid'], volume: '2000' };
    expect(await startFundingTrial(db, trial, CONFIG)).toBe(true);
    expect(await startFundingTrial(db, plan, config)).toBe(true);
    const ids = (rows: readonly { readonly id: string }[]): string[] =>
      rows.map((r) => r.id).filter((id) => id === trial || id === plan);
    expect(ids(await openFundingTrials(db))).toEqual([trial]);
    expect(ids(await openPointsPlans(db))).toEqual([plan]);
    expect(ids(await recentFundingTrials(db, 50))).toEqual([trial]);
    expect(ids(await recentPointsPlans(db, 50))).toEqual([plan]);
    expect(await pointsPlan(db, plan)).toMatchObject({ config, status: 'running', state: null });
    expect(await pointsPlan(db, trial)).toBeUndefined();
    expect(await fundingTrial(db, plan)).toBeUndefined();

    // A plan ends on its own too, without being asked.
    expect(await saveFundingStep(db, plan, step({ stopped: true }))).toBe(true);
    expect(await pointsPlan(db, plan)).toMatchObject({ status: 'stopped' });
    expect(ids(await openPointsPlans(db))).toEqual([]);
    await saveFundingStep(db, trial, step({ stopped: true }));
  });

  it('keeps the baskets of coins apart from both, and the reviews in their log', async () => {
    const { db } = handle;
    const [trial, plan, basket] = [randomUUID(), randomUUID(), randomUUID()];
    const config = { kind: 'coin-basket', capital: '1000' };
    await startFundingTrial(db, trial, CONFIG);
    await startFundingTrial(db, plan, { kind: 'points-plan' });
    expect(await startFundingTrial(db, basket, config)).toBe(true);
    const own: string[] = [trial, plan, basket];
    const ids = (rows: readonly { readonly id: string }[]): string[] =>
      rows.map((r) => r.id).filter((id) => own.includes(id));
    expect(ids(await openCoinBaskets(db))).toEqual([basket]);
    expect(ids(await recentCoinBaskets(db, 50))).toEqual([basket]);
    expect(ids(await openFundingTrials(db))).toEqual([trial]);
    expect(ids(await openPointsPlans(db))).toEqual([plan]);
    expect(await coinBasket(db, basket)).toMatchObject({ config, status: 'running', state: null });
    expect(await coinBasket(db, plan)).toBeUndefined();

    const reviewed = { kind: 'reviewed', message: 'Ranked 30 coins', details: { ranking: [{ coin: 'SOL' }] } };
    expect(await saveFundingStep(db, basket, step({ events: [reviewed] }))).toBe(true);
    expect((await fundingTrialLog(db, basket, 10)).map((e) => e.kind)).toEqual(
      expect.arrayContaining(['started', 'reviewed']),
    );
    for (const id of own) await saveFundingStep(db, id, step({ stopped: true }));
    expect(ids(await openCoinBaskets(db))).toEqual([]);
  });

  it('keeps Ichimoku apart from the others', async () => {
    const { db } = handle;
    const [ichimoku, basket] = [randomUUID(), randomUUID()];
    await startFundingTrial(db, ichimoku, { kind: 'ichimoku', capital: '1000' });
    await startFundingTrial(db, basket, { kind: 'coin-basket', capital: '1000' });
    const own: string[] = [ichimoku, basket];
    const ids = (rows: readonly { readonly id: string }[]): string[] =>
      rows.map((r) => r.id).filter((id) => own.includes(id));
    expect(ids(await openIchimokuTrials(db))).toEqual([ichimoku]);
    expect(ids(await recentIchimokuTrials(db, 50))).toEqual([ichimoku]);
    expect(await ichimokuTrial(db, ichimoku)).toMatchObject({ status: 'running', state: null });
    expect(await ichimokuTrial(db, basket)).toBeUndefined();
    expect(ids(await openCoinBaskets(db))).toEqual([basket]);
    expect(ids(await openFundingTrials(db))).toEqual([]);
    expect(ids(await openPointsPlans(db))).toEqual([]);
    for (const id of own) await saveFundingStep(db, id, step({ stopped: true }));
    expect(ids(await openIchimokuTrials(db))).toEqual([]);
  });

  it('keeps ten open at most', async () => {
    const { db } = handle;
    const ids: string[] = [];
    for (;;) {
      const id = randomUUID();
      if (!(await startFundingTrial(db, id, CONFIG))) break;
      ids.push(id);
    }
    expect(await openFundingTrials(db)).toHaveLength(10);
    for (const id of ids) await saveFundingStep(db, id, step({ stopped: true }));
    expect(await openFundingTrials(db)).toEqual([]);
  });

  it('keeps the simulated limit orders until what became of them is known', async () => {
    const { db } = handle;
    const [known, lost] = [randomUUID(), randomUUID()];
    expect(await postLimitProbe(db, known, at('16:00:00'), { coin: 'SOL' })).toBe(true);
    expect(await postLimitProbe(db, lost, at('16:00:10'), { coin: 'XMR' })).toBe(true);
    expect((await waitingLimitProbes(db)).map((p) => [p.id, p.posted])).toEqual([
      [known, { coin: 'SOL' }],
      [lost, { coin: 'XMR' }],
    ]);
    expect(await settleLimitProbe(db, known, { filled: 2 })).toBe(true);
    expect(await settleLimitProbe(db, lost, null)).toBe(true);
    // Once only.
    expect(await settleLimitProbe(db, known, { filled: 0 })).toBe(false);
    expect(await waitingLimitProbes(db)).toEqual([]);
    const settled = await settledLimitProbes(db, at('15:00:00'));
    expect(settled).toHaveLength(2);
    expect(settled).toContainEqual({ posted: { coin: 'SOL' }, outcome: { filled: 2 } });
    expect(settled).toContainEqual({ posted: { coin: 'XMR' }, outcome: null });
    expect(await settledLimitProbes(db, at('16:30:00'))).toEqual([]);
  });

  it('refuses a malformed step, and any direct write by the application role', async () => {
    const { db } = handle;
    const id = randomUUID();
    await startFundingTrial(db, id, CONFIG);
    const odd = { kind: 'odd', message: 'x', details: {} };
    await expectDbRefusal(
      saveFundingStep(db, id, step({ events: [odd] })),
      /violates check constraint/,
      CHECK_VIOLATION,
    );
    await expectDbRefusal(
      db.insert(fundingTrials).values({ id: randomUUID(), config: CONFIG }),
      /permission denied/,
      INSUFFICIENT_PRIVILEGE,
    );
    await saveFundingStep(db, id, step({ stopped: true }));
  });

  it('reads the funding by venue and coin, as a mean and hour by hour', async () => {
    const { db } = handle;
    const rate = (venue: string, subject: string, hour: string, value: string) => ({
      venue,
      metric: 'funding',
      subject,
      value,
      at: at(`${hour}:00:00`),
    });
    await recordMarketMetrics(db, [
      rate('extended', 'TRIAL', '10', '0.0001'),
      rate('extended', 'TRIAL', '11', '0.0002'),
      rate('extended', 'TRIAL', '12', '0.0006'),
      rate('aster', 'TRIAL', '12', '-0.0001'),
    ]);
    const mean = await meanFunding(db, ['extended', 'lighter'], at('10:00:00'), at('12:00:00'));
    const [own] = mean.filter((r) => r.coin === 'TRIAL');
    expect(own).toMatchObject({ venue: 'extended', hours: 2 });
    expect(Number(own?.rate)).toBeCloseTo(0.0004);
    const hours = await hourlyFunding(db, ['aster', 'extended'], ['TRIAL'], at('11:00:00'), at('12:00:00'));
    expect(new Map(hours.map((h) => [h.venue, h.rate]))).toEqual(
      new Map([
        ['aster', '-0.0001'],
        ['extended', '0.0006'],
      ]),
    );
  });
});
