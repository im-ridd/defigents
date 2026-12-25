import { operatorPointsPlansResponse, pointsPlanResponse, pointsPlanSummary } from '@defigents/api-contract';
import { decimal } from '@defigents/core';
import type { FundingTrialRow } from '@defigents/db';
import { InvalidPointsPlanError, parsePointsPlanConfig, PointsPlan, pointsPlanState } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import { PointsPlanService, type PointsPlans } from './points-plan-service.ts';

const OPERATOR = 'operator-user';
const NOW = new Date('2026-12-24T16:20:00Z');
const DAY = 86_400_000;
const ID = '6f1c2b8e-1d2a-4c3b-9e8f-0a1b2c3d4e5f';
const BODY = {
  campaigns: ['pacifica'],
  opposites: ['hyperliquid', 'lighter'],
  volume: '2000',
  everyDays: 7,
  until: '2027-01-31',
  maxCost: '15',
};
const CONFIG = { kind: 'points-plan', ...BODY };

const session = (userId: string): SessionContext => ({
  sessionId: 's',
  userId,
  method: 'passkey',
  expiresAt: new Date('2027-01-01T00:00:00Z'),
  reauthAt: null,
});

const rowOf = (change: Partial<FundingTrialRow> = {}): FundingTrialRow => ({
  id: ID,
  config: CONFIG,
  status: 'running',
  state: null,
  createdAt: NOW,
  steppedAt: null,
  stoppedAt: null,
  ...change,
});

/** A plan that looked at two pairs and holds one: SOL, short on Pacifica, with an hour of funding received. */
function steppedRow(): FundingTrialRow {
  const config = parsePointsPlanConfig(CONFIG);
  const state = pointsPlanState(null, config, NOW.getTime());
  const plan = new PointsPlan(state, config);
  const pair = { short: 'pacifica', long: 'hyperliquid', spread: 0.2 } as const;
  const [fill, back] = [
    { short: decimal('100'), long: decimal('100') },
    { short: decimal('100.1'), long: decimal('99.9') },
  ];
  const offer = {
    ...pair,
    coin: 'SOL',
    campaigns: ['pacifica' as const],
    size: decimal('3.3'),
    cost: 0.002,
    fill,
    back,
  };
  plan.openAll([offer], NOW.getTime());
  state.look = {
    at: NOW.getTime(),
    allowed: 0.0025,
    pairs: [
      { ...pair, coin: 'SOL', cost: 0.002 },
      { ...pair, coin: 'DUST', cost: null },
    ],
  };
  const [position] = plan.book.positions;
  if (position === undefined) throw new Error('not opened');
  plan.book.accrue(position, position.short, decimal('0.001'));
  position.short.mark = decimal('101');
  position.long.mark = decimal('101.5');
  return rowOf({ state: JSON.parse(JSON.stringify(state)) as unknown, steppedAt: NOW });
}

interface Options {
  readonly row?: FundingTrialRow | undefined;
  readonly full?: boolean;
  readonly noWorker?: boolean;
}

function service(options: Options = {}) {
  const calls: string[] = [];
  const started: unknown[] = [];
  let row = options.row;
  const all = () => (row === undefined ? [] : [row]);
  const plans: PointsPlans = {
    recent: () => Promise.resolve(all()),
    open: () => Promise.resolve(all().filter((r) => r.status !== 'stopped')),
    one: () => Promise.resolve(row),
    curve: () => Promise.resolve([{ trialId: ID, at: NOW, equity: '1250.5' }]),
    log: () => Promise.resolve([{ id: ID, at: NOW, kind: 'opened', message: 'Opened SOL' }]),
    start: (id, config) => {
      calls.push(`start ${id}`);
      if (options.full === true) return Promise.resolve(false);
      started.push(config);
      row = rowOf({ id, config });
      return Promise.resolve(true);
    },
    stop: () => {
      const running = row?.status === 'running';
      if (row !== undefined && running) row = { ...row, status: 'stopping' };
      return Promise.resolve(running);
    },
  };
  const stepper = {
    step: (id: string, after: string) => {
      calls.push(`step after ${after} ${id}`);
      return Promise.resolve();
    },
  };
  return {
    calls,
    started,
    plans: new PointsPlanService({
      plans,
      stepper: options.noWorker === true ? undefined : stepper,
      isOperator: (userId) => Promise.resolve(userId === OPERATOR),
      newId: () => ID,
      now: () => NOW,
    }),
  };
}

describe('the points plans of the operator', () => {
  it('starts one and has the worker step it at once', async () => {
    const { plans, calls, started } = service();
    const summary = await plans.start(session(OPERATOR), BODY);
    expect(pointsPlanSummary.parse(summary)).toEqual(summary);
    expect(summary).toMatchObject({
      ...BODY,
      campaigns: [{ venue: 'pacifica', done: '0' }],
      id: ID,
      status: 'running',
      ending: null,
      capital: '1250',
      result: '0',
      rounds: 6,
      round: 1,
      nextRoundAt: '2026-12-31T16:00:00.000Z',
      due: '1000',
      total: '12000',
      spent: '0',
      open: 0,
    });
    // Told apart from a trial in the tables they share.
    expect(started).toEqual([CONFIG]);
    expect(calls).toEqual([`start ${ID}`, `step after start ${ID}`]);
  });

  it('refuses what makes no plan, one too many and a start without the worker', async () => {
    const start = (options: Options, change: object = {}) =>
      service(options).plans.start(session(OPERATOR), { ...BODY, ...change });
    await expect(start({}, { campaigns: ['aster'] })).rejects.toThrow(InvalidPointsPlanError);
    await expect(start({}, { campaigns: [] })).rejects.toThrow('at least one campaign');
    await expect(start({}, { opposites: [] })).rejects.toThrow('at least one exchange');
    await expect(start({}, { volume: '2,000' })).rejects.toThrow('like 2000');
    await expect(start({}, { maxCost: '500' })).rejects.toThrow('up to 250 USDC');
    await expect(start({}, { until: '2026-12-23' })).rejects.toThrow('already passed');
    await expect(start({}, { until: '2026-12-25' })).rejects.toThrow('too near');
    await expect(start({ full: true })).rejects.toThrow('stop one first');
    await expect(start({ noWorker: true })).rejects.toThrow('not reachable');
  });

  it('has one plan at a time for a campaign', async () => {
    const start = (row: FundingTrialRow, change: object = {}) =>
      service({ row }).plans.start(session(OPERATOR), { ...BODY, ...change });
    await expect(start(rowOf())).rejects.toThrow('already open for Pacifica');
    await expect(start(rowOf({ status: 'stopping' }))).rejects.toThrow('already open for Pacifica');
    await expect(start(rowOf(), { campaigns: ['arch', 'pacifica'] })).rejects.toThrow('already open for Pacifica');
    await expect(start(rowOf(), { campaigns: ['arch'] })).resolves.toMatchObject({ campaigns: [{ venue: 'arch' }] });
    await expect(start(rowOf({ status: 'stopped' }))).resolves.toMatchObject({ status: 'running' });
  });

  it('shows the volume, what makes the cost, the pairs and the last look', async () => {
    const { plans } = service({ row: steppedRow() });
    const view = await plans.plan(session(OPERATOR), ID);
    expect(pointsPlanResponse.parse(view)).toEqual(view);
    expect(view).toMatchObject({ campaigns: [{ done: '330' }], due: '1000', open: 1, leg: '333.333333', leverage: 2 });
    // Its margin and the reserve, 208.33 USDC, went on each of the two venues.
    expect(view).toMatchObject({ capital: '1250', aside: '833.333336' });
    // Opening paid 0.04% and 0.045% of 330 USD. Closing at 100.1 and 99.9 loses 0.66 and the same fees, about.
    const cost = { fees: '0.2805', transfers: '0', closing: '0.9404835', funding: '0.33', prices: '1.65' };
    expect(view.cost).toEqual(cost);
    // 0.2805 + 0.9404835 - 0.33 - 1.65: the plan is ahead, for now.
    expect(view).toMatchObject({ result: '1.6995', spent: '-0.7590165' });
    expect(view.positions[0]).toMatchObject({ coin: 'SOL', value: '333.3', price: '1.65', net: '1.6995' });
    // Nothing about Lighter, which it did not use.
    expect(view.accounts.map((a) => [a.venue, a.points, a.volume])).toEqual([
      ['pacifica', true, '330'],
      ['hyperliquid', false, '330'],
    ]);
    expect(view.look).toEqual({
      at: NOW.toISOString(),
      allowed: '0.83',
      pairs: [
        // Saved before a look said which ones it chose.
        { coin: 'SOL', short: 'pacifica', long: 'hyperliquid', spread: 0.2, cost: '0.67', fits: true, chosen: false },
        { coin: 'DUST', short: 'pacifica', long: 'hyperliquid', spread: 0.2, cost: null, fits: false, chosen: false },
      ],
    });
    expect(view.curve).toEqual([{ at: NOW.toISOString(), equity: '1250.5' }]);
    expect(view.events).toHaveLength(1);
  });

  it('lets a pair between two campaigns cost twice as much', async () => {
    const config = parsePointsPlanConfig({ ...CONFIG, campaigns: ['pacifica', 'arch'] });
    const pair = { coin: 'SOL', short: 'pacifica', long: 'arch', spread: 0.1 } as const;
    const pairs = [
      { ...pair, cost: 0.005, chosen: true },
      { ...pair, coin: 'BTC', cost: 0.0051 },
      { ...pair, coin: 'ETH', long: 'lighter' as const, cost: 0.0026 },
    ];
    const look = { at: NOW.getTime(), allowed: 0.0025, pairs };
    const state = { ...pointsPlanState(null, config, NOW.getTime()), look };
    const { plans } = service({ row: rowOf({ config, state }) });
    const view = await plans.plan(session(OPERATOR), ID);
    expect(view.look?.pairs.map((p) => p.fits)).toEqual([true, false, false]);
    expect(view.look?.pairs.map((p) => p.chosen)).toEqual([true, false, false]);
    expect(view.campaigns).toEqual([
      { venue: 'pacifica', done: '0' },
      { venue: 'arch', done: '0' },
    ]);
  });

  it("still shows the plans of one campaign and one opposite venue, and counts points only on the campaign's", async () => {
    const { kind, volume, everyDays, until, maxCost } = CONFIG;
    const account = { cash: '625', volume: '0', positionHours: '0', fees: '0', funding: '0' };
    const fresh = pointsPlanState(null, parsePointsPlanConfig(CONFIG), NOW.getTime());
    const book = { ...fresh.book, accounts: { pacifica: account, extended: account }, aside: undefined };
    const row = rowOf({
      config: { kind, volume, everyDays, until, maxCost, campaign: 'pacifica', opposite: 'extended' },
      state: JSON.parse(JSON.stringify({ ...fresh, book, opened: 0 })) as unknown,
    });
    const { plans } = service({ row });
    const view = await plans.plan(session(OPERATOR), ID);
    expect(pointsPlanResponse.parse(view)).toEqual(view);
    expect(view).toMatchObject({
      campaigns: [{ venue: 'pacifica' }],
      opposites: ['extended'],
      result: '0',
      aside: '0',
    });
    expect(view.accounts.map((a) => [a.venue, a.points])).toEqual([
      ['pacifica', true],
      ['extended', false],
    ]);
    await expect(plans.start(session(OPERATOR), BODY)).rejects.toThrow('already open for Pacifica');
  });

  it('offers the campaigns and the venues for the other leg, with their fees', async () => {
    const { plans } = service({ row: steppedRow() });
    const overview = await plans.overview(session(OPERATOR));
    expect(operatorPointsPlansResponse.parse(overview)).toEqual(overview);
    expect(overview.campaigns).toEqual([
      { id: 'pacifica', takerFee: '0.0004' },
      { id: 'arch', takerFee: '0.0002' },
      { id: 'imperial', takerFee: '0.0001' },
    ]);
    expect(overview.opposites.map((v) => v.id)).toEqual(['hyperliquid', 'extended', 'lighter']);
    expect(overview).toMatchObject({ leverage: 2, money: 0.625 });
    expect(overview.plans).toHaveLength(1);
    expect((await service({ noWorker: true }).plans.overview(session(OPERATOR))).available).toBe(false);
  });

  it('stops one once, and it has no other round', async () => {
    const { plans, calls } = service({ row: steppedRow() });
    expect((await plans.plan(session(OPERATOR), ID)).nextRoundAt).toBe(new Date('2026-12-31T16:00:00Z').toISOString());
    const stopping = await plans.stop(session(OPERATOR), ID);
    expect(stopping).toMatchObject({ status: 'stopping', nextRoundAt: null, ending: null });
    await plans.stop(session(OPERATOR), ID);
    expect(calls).toEqual([`step after stop ${ID}`]);
  });

  it('says why one ended by itself', async () => {
    const config = parsePointsPlanConfig(CONFIG);
    const state = pointsPlanState(null, config, NOW.getTime());
    expect(new PointsPlan(state, config).judge(NOW.getTime() + 60 * DAY)).toBe('ended');
    const { plans } = service({ row: rowOf({ state, status: 'stopped', stoppedAt: NOW }) });
    const summary = (await plans.overview(session(OPERATOR))).plans[0];
    expect(summary).toMatchObject({ ending: 'ended', nextRoundAt: null, due: '12000' });
  });

  it('is not there for anybody else, nor for a plan that does not exist', async () => {
    const { plans } = service({ row: rowOf() });
    const other = session('someone');
    await expect(plans.overview(other)).rejects.toThrow(NotFoundError);
    await expect(plans.start(other, BODY)).rejects.toThrow(NotFoundError);
    await expect(plans.stop(other, ID)).rejects.toThrow(NotFoundError);
    await expect(plans.plan(other, ID)).rejects.toThrow(NotFoundError);
    await expect(service().plans.plan(session(OPERATOR), ID)).rejects.toThrow('Plan not found');
  });
});
