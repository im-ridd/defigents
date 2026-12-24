import {
  coinBasketResponse,
  coinBasketSummary,
  operatorCoinBasketsResponse,
  operatorFundingTrialsResponse,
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

const BASKETS = '/api/operator/coin-baskets';
const TRIALS = '/api/operator/funding-trials';
const PLANS = '/api/operator/points-plans';

const steps: string[] = [];
let t: TestApp;
let alice: Account;
let bob: TestClient;

beforeAll(async () => {
  const basketStepper = {
    step: (id: string, after: string) => {
      steps.push(`${after} ${id}`);
      return Promise.resolve();
    },
  };
  t = await startApp({}, { basketStepper });
  alice = await setupAccount(t.app, 'Alice baskets');
  const invite = (await alice.client.post('/api/invites', {})).body as CreateInviteResponse;
  bob = (await acceptInvite(t.app, invite.url, 'Bob baskets')).client;
});

afterAll(async () => {
  await t.close();
});

function bodyOf<T>(response: ApiResponse, schema: ZodType<T>): T {
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return schema.parse(response.body);
}

describe('the baskets of coins on the operator page (Agents 7)', () => {
  it('starts, shows and stops one, kept apart from the trials it shares its tables with', async () => {
    const { client } = alice;
    const basket = bodyOf(await client.post(BASKETS, { capital: '1000' }), coinBasketSummary);
    expect(basket).toMatchObject({ status: 'running', equity: '1000', tradingSince: null });
    expect(new Date(basket.nextReviewAt ?? 0).getUTCDay()).toBe(1);

    const { baskets } = bodyOf(await client.get(BASKETS), operatorCoinBasketsResponse);
    const { trials } = bodyOf(await client.get(TRIALS), operatorFundingTrialsResponse);
    const { plans } = bodyOf(await client.get(PLANS), operatorPointsPlansResponse);
    expect(baskets.map((b) => b.id)).toEqual([basket.id]);
    // The trials and the plans of the other tests are in the same database.
    expect([...trials, ...plans].map((r) => r.id)).not.toContain(basket.id);
    expect(errorCode(await client.get(`${TRIALS}/${basket.id}`))).toBe('NOT_FOUND');
    expect(errorCode(await client.post(`${PLANS}/${basket.id}/stop`, {}))).toBe('NOT_FOUND');

    const page = bodyOf(await client.get(`${BASKETS}/${basket.id}`), coinBasketResponse);
    expect(page).toMatchObject({ positions: [], ranking: [], rankedOn: null, curve: [] });
    expect(page.events.map((e) => e.kind)).toEqual(['started']);

    const stopped = bodyOf(await client.post(`${BASKETS}/${basket.id}/stop`, {}), coinBasketSummary);
    expect(stopped).toMatchObject({ status: 'stopping', nextReviewAt: null });
    expect(steps).toEqual([`start ${basket.id}`, `stop ${basket.id}`]);
  });

  it('says in words what is wrong with one', async () => {
    const refused = async (body: object) => {
      const response = await alice.client.post(BASKETS, body);
      expect(response.status).toBe(400);
      return (response.body as { error: { code: string; message: string } }).error;
    };
    expect(await refused({ capital: '100' })).toEqual({
      code: 'INVALID_COIN_BASKET',
      message: 'The capital goes from 500 to 5000 USDC',
    });
    // The one of the test before is still closing.
    expect(await refused({ capital: '1000' })).toMatchObject({ message: 'A trial is already open: stop it first' });
    expect(await refused({ capital: 1000 })).toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('is not there for anybody else', async () => {
    expect(errorCode(await bob.get(BASKETS))).toBe('NOT_FOUND');
    expect(errorCode(await bob.post(BASKETS, { capital: '1000' }))).toBe('NOT_FOUND');
  });
});
