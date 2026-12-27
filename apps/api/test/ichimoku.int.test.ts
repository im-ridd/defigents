import {
  ichimokuResponse,
  ichimokuSummary,
  operatorCoinBasketsResponse,
  operatorFundingTrialsResponse,
  operatorIchimokuResponse,
  operatorPointsPlansResponse,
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

const ICHIMOKU = '/api/operator/ichimoku';
const BASKETS = '/api/operator/coin-baskets';
const TRIALS = '/api/operator/funding-trials';
const PLANS = '/api/operator/points-plans';

const steps: string[] = [];
let t: TestApp;
let alice: Account;
let bob: TestClient;

beforeAll(async () => {
  const ichimokuStepper = {
    step: (id: string, after: string) => {
      steps.push(`${after} ${id}`);
      return Promise.resolve();
    },
  };
  t = await startApp({}, { ichimokuStepper });
  alice = await setupAccount(t.app, 'Alice ichimoku');
  const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
  bob = (await acceptInvite(t.app, invite.url, 'Bob ichimoku')).client;
});

afterAll(async () => {
  await t.close();
});

function bodyOf<T>(response: ApiResponse, schema: ZodType<T>): T {
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return schema.parse(response.body);
}

describe('Ichimoku on the operator page (Agents 10)', () => {
  it('starts, shows and stops one, kept apart from the trials it shares its tables with', async () => {
    const { client } = alice;
    const trial = bodyOf(await client.post(ICHIMOKU, { capital: '1000' }), ichimokuSummary);
    expect(trial).toMatchObject({ status: 'running', equity: '1000', tradingSince: null, crowdedOut: 0 });
    expect(new Date(trial.nextReviewAt ?? 0).getUTCHours()).toBe(0);

    const { trials: own } = bodyOf(await client.get(ICHIMOKU), operatorIchimokuResponse);
    const { baskets } = bodyOf(await client.get(BASKETS), operatorCoinBasketsResponse);
    const { trials } = bodyOf(await client.get(TRIALS), operatorFundingTrialsResponse);
    const { plans } = bodyOf(await client.get(PLANS), operatorPointsPlansResponse);
    expect(own.map((r) => r.id)).toEqual([trial.id]);
    // The ones of the other tests are in the same database.
    expect([...baskets, ...trials, ...plans].map((r) => r.id)).not.toContain(trial.id);
    expect(errorCode(await client.get(`${BASKETS}/${trial.id}`))).toBe('NOT_FOUND');
    expect(errorCode(await client.post(`${BASKETS}/${trial.id}/stop`, {}))).toBe('NOT_FOUND');

    const page = bodyOf(await client.get(`${ICHIMOKU}/${trial.id}`), ichimokuResponse);
    expect(page).toMatchObject({ positions: [], coins: [], lookedOn: null, curve: [] });
    expect(page.events.map((e) => e.kind)).toEqual(['started']);

    const stopped = bodyOf(await client.post(`${ICHIMOKU}/${trial.id}/stop`, {}), ichimokuSummary);
    expect(stopped).toMatchObject({ status: 'stopping', nextReviewAt: null });
    expect(steps).toEqual([`start ${trial.id}`, `stop ${trial.id}`]);
  });

  it('says in words what is wrong with one', async () => {
    const refused = async (body: object) => {
      const response = await alice.client.post(ICHIMOKU, body);
      expect(response.status).toBe(400);
      return (response.body as { error: { code: string; message: string } }).error;
    };
    expect(await refused({ capital: '500' })).toEqual({
      code: 'INVALID_ICHIMOKU_TRIAL',
      message: 'The capital goes from 1000 to 5000 USDC',
    });
    // The one of the test before is still closing.
    expect(await refused({ capital: '1000' })).toMatchObject({ message: 'A trial is already open: stop it first' });
  });

  it('is not there for anybody else', async () => {
    expect(errorCode(await bob.get(ICHIMOKU))).toBe('NOT_FOUND');
    expect(errorCode(await bob.post(ICHIMOKU, { capital: '1000' }))).toBe('NOT_FOUND');
  });
});
