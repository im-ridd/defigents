import {
  fundingTrialResponse,
  operatorFundingOrdersResponse,
  operatorFundingTrialsResponse,
} from '@defigents/api-contract';
import { decimal } from '@defigents/core';
import type { FundingTrialRow } from '@defigents/db';
import {
  FundingTrial,
  InvalidFundingTrialError,
  newFundingTrial,
  parseFundingTrialConfig,
} from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import { BASKET_STEP, FundingTrialService, QueueFundingStepper, type FundingTrials } from './funding-trial-service.ts';

const OPERATOR = 'operator-user';
const NOW = new Date('2026-12-23T16:20:00Z');
const ID = '6f1c2b8e-1d2a-4c3b-9e8f-0a1b2c3d4e5f';
const BODY = { objective: 'points' as const, capital: '1000', venues: ['hyperliquid', 'pacifica'] };

const session = (userId: string): SessionContext => ({
  sessionId: 's',
  userId,
  method: 'passkey',
  expiresAt: new Date('2027-01-01T00:00:00Z'),
  reauthAt: null,
});

const rowOf = (change: Partial<FundingTrialRow> = {}): FundingTrialRow => ({
  id: ID,
  config: BODY,
  status: 'running',
  state: null,
  createdAt: NOW,
  steppedAt: null,
  stoppedAt: null,
  ...change,
});

/** A trial holding SOL, short on Pacifica, an hour of funding received. */
function steppedRow(): FundingTrialRow {
  const config = parseFundingTrialConfig(BODY);
  const state = newFundingTrial(config, NOW.getTime());
  const { book } = new FundingTrial(state, config);
  const fill = { short: decimal('100'), long: decimal('100') };
  book.open({ coin: 'SOL', short: 'pacifica', long: 'hyperliquid', spread: 0.2 }, decimal('1.6'), fill, NOW.getTime());
  const [position] = book.positions;
  if (position === undefined) throw new Error('not opened');
  book.accrue(position, position.short, decimal('0.001'));
  position.short.mark = decimal('101');
  position.long.mark = decimal('101.5');
  return rowOf({ state: JSON.parse(JSON.stringify(state)) as unknown, steppedAt: NOW });
}

function service(
  options: {
    row?: FundingTrialRow | undefined;
    full?: boolean;
    noWorker?: boolean;
    orders?: { posted: unknown; outcome: unknown }[];
  } = {},
) {
  const calls: string[] = [];
  const { orders = [] } = options;
  let row = options.row;
  const trials: FundingTrials = {
    recent: () => Promise.resolve(row === undefined ? [] : [row]),
    one: () => Promise.resolve(row),
    curve: () => Promise.resolve([{ trialId: ID, at: NOW, equity: '1000.5' }]),
    log: () => Promise.resolve([{ id: ID, at: NOW, kind: 'opened', message: 'Opened SOL' }]),
    start: (id, config) => {
      calls.push(`start ${id}`);
      if (options.full === true) return Promise.resolve(false);
      row = rowOf({ id, config });
      return Promise.resolve(true);
    },
    stop: () => {
      const running = row?.status === 'running';
      if (row !== undefined && running) row = { ...row, status: 'stopping' };
      return Promise.resolve(running);
    },
    orders: (since) => {
      calls.push(`orders since ${since.toISOString()}`);
      return Promise.resolve(orders);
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
    trials: new FundingTrialService({
      trials,
      stepper: options.noWorker === true ? undefined : stepper,
      isOperator: (userId) => Promise.resolve(userId === OPERATOR),
      newId: () => ID,
      now: () => NOW,
    }),
  };
}

describe('the funding trials of the operator', () => {
  it('starts one and has the worker step it at once', async () => {
    const { trials, calls } = service();
    const started = await trials.start(session(OPERATOR), BODY);
    expect(started).toMatchObject({
      id: ID,
      status: 'running',
      equity: '1000',
      result: '0',
      open: 0,
      objective: 'points',
    });
    expect(calls).toEqual([`start ${ID}`, `step after start ${ID}`]);
  });

  it('refuses what cannot be tried, one too many and a start without the worker', async () => {
    const start = (options: Parameters<typeof service>[0], change: object = {}) =>
      service(options).trials.start(session(OPERATOR), { ...BODY, ...change });
    await expect(start({}, { venues: ['pacifica'] })).rejects.toThrow(InvalidFundingTrialError);
    await expect(start({}, { capital: '-5' })).rejects.toThrow(InvalidFundingTrialError);
    await expect(start({ full: true })).rejects.toThrow('stop one first');
    await expect(start({ noWorker: true })).rejects.toThrow('not reachable');
  });

  it('shows the pairs, the venues and what made the result', async () => {
    const { trials } = service({ row: steppedRow() });
    const view = await trials.trial(session(OPERATOR), ID);
    expect(fundingTrialResponse.parse(view)).toEqual(view);
    expect(view).toMatchObject({ funding: '0.16', fees: '0.136', pointsVolume: '160', open: 1, closed: 0 });
    // Short from 100 to 101, long from 100 to 101.5: +0.8, plus the funding, minus the fees.
    expect(view.positions[0]).toMatchObject({ coin: 'SOL', value: '161.6', price: '0.8', net: '0.824' });
    expect(view.result).toBe('0.824');
    expect(view.accounts.map((a) => [a.venue, a.points, a.volume])).toEqual([
      ['hyperliquid', false, '160'],
      ['pacifica', true, '160'],
    ]);
    expect(view.curve).toEqual([{ at: NOW.toISOString(), equity: '1000.5' }]);
    const overview = await trials.overview(session(OPERATOR));
    expect(operatorFundingTrialsResponse.parse(overview)).toEqual(overview);
    expect(overview.venues).toContainEqual({ id: 'pacifica', points: true });
  });

  it('puts the simulated limit orders of the last month together', async () => {
    const posted = { short: { venue: 'pacifica' }, long: { venue: 'aster' } };
    const outcome = { shortMinute: 3, longMinute: null, filled: 1, marketCost: 0.002, limitCost: 0.001 };
    const { trials, calls } = service({
      orders: [
        { posted, outcome },
        { posted, outcome: null },
      ],
    });
    const view = await trials.orders(session(OPERATOR));
    expect(operatorFundingOrdersResponse.parse(view)).toEqual(view);
    expect(view.unknown).toBe(1);
    expect(view.summary).toMatchObject({ probes: 1, both: 0, one: 1, none: 0, marketCost: 0.002, limitCost: 0.001 });
    expect(calls).toEqual([`orders since ${new Date(NOW.getTime() - 30 * 86_400_000).toISOString()}`]);
    expect((await service().trials.orders(session(OPERATOR))).summary).toBeNull();
  });

  it('stops one once', async () => {
    const { trials, calls } = service({ row: rowOf() });
    expect((await trials.stop(session(OPERATOR), ID)).status).toBe('stopping');
    await trials.stop(session(OPERATOR), ID);
    expect(calls).toEqual([`step after stop ${ID}`]);
  });

  it('is not there for anybody else, nor for a trial that does not exist', async () => {
    const { trials } = service({ row: rowOf() });
    const other = session('someone');
    await expect(trials.overview(other)).rejects.toThrow(NotFoundError);
    await expect(trials.start(other, BODY)).rejects.toThrow(NotFoundError);
    await expect(trials.stop(other, ID)).rejects.toThrow(NotFoundError);
    await expect(trials.trial(other, ID)).rejects.toThrow(NotFoundError);
    await expect(trials.orders(other)).rejects.toThrow(NotFoundError);
    await expect(service().trials.trial(session(OPERATOR), ID)).rejects.toThrow('Trial not found');
  });

  it('asks the worker for one step per start and stop', async () => {
    const added: unknown[][] = [];
    const queue = { add: (...job: unknown[]) => Promise.resolve(added.push(job)) };
    await new QueueFundingStepper(queue).step(ID, 'stop');
    expect(added[0]).toEqual([
      'step-funding-trials',
      {},
      { jobId: `funding-trial-stop-${ID}`, removeOnComplete: true, removeOnFail: true },
    ]);
    // The baskets of coins have a job of their own.
    await new QueueFundingStepper(queue, BASKET_STEP).step(ID, 'start');
    expect(added[1]?.slice(0, 1)).toEqual(['step-coin-baskets']);
    expect(added[1]?.[2]).toMatchObject({ jobId: `coin-basket-start-${ID}` });
  });
});
