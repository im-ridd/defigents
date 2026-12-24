import {
  fundingTrialSummary,
  operatorFundingTrialsResponse,
  operatorPointsPlansResponse,
  pointsPlanResponse,
  pointsPlanSummary,
  type CreateInviteResponse,
} from '@defigents/api-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import {
  acceptInvite,
  errorCode,
  setupAccount,
  startApp,
  type Account,
  type ApiResponse,
  type TestApp,
  type TestClient,
} from './support/harness.ts';

const DAY = 86_400_000;
const PLAN = {
  campaigns: ['pacifica', 'arch'],
  opposites: ['hyperliquid', 'extended', 'lighter'],
  volume: '2000',
  everyDays: 7,
  until: new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10),
  maxCost: '15',
};
const TRIAL = { objective: 'points', capital: '1000', venues: ['hyperliquid', 'pacifica'] };

const steps: string[] = [];
let t: TestApp;
let alice: Account;
let bob: TestClient;

beforeAll(async () => {
  const fundingStepper = {
    step: (id: string, after: string) => {
      steps.push(`${after} ${id}`);
      return Promise.resolve();
    },
  };
  t = await startApp({}, { fundingStepper });
  alice = await setupAccount(t.app, 'Alice plans');
  const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
  bob = (await acceptInvite(t.app, invite.url, 'Bob plans')).client;
});

afterAll(async () => {
  await t.close();
});

function bodyOf<T>(response: ApiResponse, schema: ZodType<T>): T {
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return schema.parse(response.body);
}

describe('the points plans on the operator page (Agents 6-1)', () => {
  it('starts, shows and stops one, kept apart from the trials it shares its tables with', async () => {
    const { client } = alice;
    const plansUrl = '/api/operator/points-plans';
    const trialsUrl = '/api/operator/funding-trials';
    const plan = bodyOf(await client.post(plansUrl, PLAN), pointsPlanSummary);
    const trial = bodyOf(await client.post(trialsUrl, TRIAL), fundingTrialSummary);
    expect(plan).toMatchObject({ status: 'running', rounds: 5, round: 1, total: '10000', capital: '2500' });
    expect(plan.campaigns.map((c) => c.venue)).toEqual(['pacifica', 'arch']);

    const { plans } = bodyOf(await client.get(plansUrl), operatorPointsPlansResponse);
    const { trials } = bodyOf(await client.get(trialsUrl), operatorFundingTrialsResponse);
    expect(plans.map((p) => p.id)).toEqual([plan.id]);
    expect(trials.map((r) => r.id)).toEqual([trial.id]);
    expect(errorCode(await client.get(`${plansUrl}/${trial.id}`))).toBe('NOT_FOUND');
    expect(errorCode(await client.get(`${trialsUrl}/${plan.id}`))).toBe('NOT_FOUND');
    expect(errorCode(await client.post(`${trialsUrl}/${plan.id}/stop`, {}))).toBe('NOT_FOUND');

    const page = bodyOf(await client.get(`${plansUrl}/${plan.id}`), pointsPlanResponse);
    expect(page).toMatchObject({
      positions: [],
      accounts: [],
      look: null,
      curve: [],
      leg: '333.333333',
      aside: '2500',
    });
    expect(page.events.map((e) => e.kind)).toEqual(['started']);

    const stopped = bodyOf(await client.post(`${plansUrl}/${plan.id}/stop`, {}), pointsPlanSummary);
    expect(stopped).toMatchObject({ status: 'stopping', nextRoundAt: null });
    expect(steps).toEqual([`start ${plan.id}`, `start ${trial.id}`, `stop ${plan.id}`]);
  });

  it('says in words what is wrong with one', async () => {
    const refused = async (change: object) => {
      const response = await alice.client.post('/api/operator/points-plans', { ...PLAN, ...change });
      expect(response.status).toBe(400);
      return (response.body as { error: { code: string; message: string } }).error;
    };
    expect(await refused({ volume: '2,000' })).toEqual({
      code: 'INVALID_POINTS_PLAN',
      message: 'Write the volume as a number of USD, like 2000',
    });
    expect(await refused({ until: '2026-01-01' })).toMatchObject({ message: 'The last day has already passed' });
    // The plan of the test before is still closing.
    expect(await refused({ campaigns: ['arch'] })).toMatchObject({
      message: 'A plan is already open for Arch: stop it first',
    });
    expect(await refused({ everyDays: 'a week' })).toMatchObject({ code: 'INVALID_INPUT' });
    expect(await refused({ campaigns: 'arch' })).toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('is not there for anybody else', async () => {
    expect(errorCode(await bob.get('/api/operator/points-plans'))).toBe('NOT_FOUND');
    expect(errorCode(await bob.post('/api/operator/points-plans', PLAN))).toBe('NOT_FOUND');
  });
});
