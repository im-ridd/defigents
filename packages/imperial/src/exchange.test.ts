import { VenueRefusedError } from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { ManualClock } from '@defigents/providers/testing';
import { describe, expect, it } from 'vitest';
import { NO_ACCOUNT, TRADING_ACCOUNT } from './test-addresses.ts';
import { exchangeOf, posting, recordedAt, signInAnswers } from './testing.ts';

const MINUTE = 60_000;
const BODY = { wallet: TRADING_ACCOUNT };
const signIn = (nonce = recordedAt.getTime()) => ({ tradingKey: NO_ACCOUNT, nonce, signature: 'signed' });
const tokenOf = (jwt: string): [number, unknown] => [
  200,
  { jwt, expiresAt: Math.floor(recordedAt.getTime() / 1000) + 86_400 },
];
const code: [number, unknown] = [200, { code: 'one-time' }];

function exchange(answers: Parameters<typeof posting>[0]) {
  const clock = new ManualClock(recordedAt.getTime());
  const { fetch, posts } = posting(answers);
  return { clock, posts, exchange: exchangeOf(fetch, clock), paths: () => posts.map((p) => p.path) };
}

describe('ImperialExchange', () => {
  it('signs in once with the trading key, and keeps the code for the orders after', async () => {
    const {
      exchange: at,
      posts,
      paths,
    } = exchange({
      ...signInAnswers,
      '/mobile/orders': [
        [200, 'first'],
        [200, 'second'],
      ],
    });
    expect(await at.send(TRADING_ACCOUNT, '/mobile/orders', BODY, signIn())).toBe('first');
    expect(await at.send(TRADING_ACCOUNT, '/mobile/orders', BODY, signIn())).toBe('second');
    expect(paths()).toEqual(['/mobile/connect', '/mobile/exchange', '/mobile/orders', '/mobile/orders']);
    expect(posts[0]?.body).toEqual({
      wallet: TRADING_ACCOUNT,
      delegate: NO_ACCOUNT,
      message: `imperial:delegate-connect:${TRADING_ACCOUNT}:${NO_ACCOUNT}:${String(recordedAt.getTime())}`,
      signature: 'signed',
    });
    expect(posts.map((p) => p.token)).toEqual([null, null, 'Bearer token-1', 'Bearer token-1']);
  });

  it('signs in once for two orders that leave together', async () => {
    const { exchange: at, paths } = exchange({
      ...signInAnswers,
      '/mobile/orders': [
        [200, 1],
        [200, 2],
      ],
    });
    await Promise.all([1, 2].map(() => at.send(TRADING_ACCOUNT, '/mobile/orders', BODY, signIn())));
    expect(paths().filter((p) => p === '/mobile/connect')).toHaveLength(1);
  });

  it('gives the code back after a quarter of an hour without orders, or when told', async () => {
    const {
      exchange: at,
      clock,
      paths,
    } = exchange({
      '/mobile/connect': [code, code],
      '/mobile/exchange': [tokenOf('a'), tokenOf('b')],
      '/mobile/orders': [
        [200, 1],
        [200, 2],
      ],
      '/mobile/revoke': [
        [200, {}],
        [500, {}],
      ],
    });
    await at.send(TRADING_ACCOUNT, '/mobile/orders', BODY, signIn());
    clock.advance(14 * MINUTE);
    await at.revokeIdle();
    expect(at.signedIn).toBe(1);
    clock.advance(MINUTE);
    await at.revokeIdle();
    expect([at.signedIn, paths().at(-1)]).toEqual([0, '/mobile/revoke']);
    await at.send(TRADING_ACCOUNT, '/mobile/orders', BODY, signIn());
    // Refused or not, it is forgotten here.
    await at.revokeAll();
    expect(at.signedIn).toBe(0);
  });

  it('signs in again when the code is of another key, or no longer good, and sends the order once', async () => {
    const {
      exchange: at,
      posts,
      paths,
    } = exchange({
      '/mobile/connect': [code, code, code],
      '/mobile/exchange': [tokenOf('a'), tokenOf('b'), tokenOf('c')],
      '/mobile/orders': [
        [200, 1],
        [401, {}],
        [200, 2],
        [200, 3],
      ],
      '/mobile/revoke': [[200, {}]],
    });
    await at.send(TRADING_ACCOUNT, '/mobile/orders', BODY, signIn());
    expect(await at.send(TRADING_ACCOUNT, '/mobile/orders', BODY, signIn())).toBe(2);
    const other = { ...signIn(), tradingKey: TRADING_ACCOUNT };
    expect(await at.send(TRADING_ACCOUNT, '/mobile/orders', BODY, other)).toBe(3);
    expect(paths().filter((p) => p === '/mobile/revoke')).toHaveLength(1);
    expect(posts.at(-1)?.token).toBe('Bearer c');
  });

  it('refuses for certain while nothing was sent, and never when the order may have left', async () => {
    const failing = async (answers: Parameters<typeof posting>[0]) =>
      exchange(answers)
        .exchange.send(TRADING_ACCOUNT, '/mobile/orders', BODY, signIn())
        .catch((error: unknown) => error);
    expect(await failing({ '/mobile/connect': [[401, {}]] })).toMatchObject({ reason: 'rejected' });
    expect(await failing({ '/mobile/connect': [[500, {}]] })).toMatchObject({ reason: 'rate-limited' });
    const signedIn = await failing({ ...signInAnswers, '/mobile/orders': [[401, {}]] });
    expect(signedIn).toBeInstanceOf(VenueRefusedError);
    expect(await failing({ ...signInAnswers, '/mobile/orders': [[429, {}]] })).toMatchObject({
      reason: 'rate-limited',
    });
    const lost = await failing({ ...signInAnswers, '/mobile/orders': [[502, {}]] });
    expect(lost).toBeInstanceOf(ProviderError);
    expect(String(lost)).not.toContain('token-1');
  });
});
