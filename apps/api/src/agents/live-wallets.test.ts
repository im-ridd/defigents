import type { LookAtWalletData, LookAtWalletResult } from '@defigents/jobs';
import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import { LiveWalletService } from './live-wallets.ts';

const TENANT = '00000000-0000-4000-8000-00000000000a';
const WALLET = '00000000-0000-4000-8000-00000000000b';
const READER = '00000000-0000-4000-8000-00000000000c';
const SESSION = { userId: 'user' } as SessionContext;
const PRICED_AT = Date.UTC(2026, 11, 25, 12);

let now: number;
let asked: LookAtWalletData[];
let result: LookAtWalletResult | undefined;
let readers: string[];
let member: boolean;
let service: LiveWalletService;

const look = (full = false) => service.look(SESSION, TENANT, WALLET, full);

beforeEach(() => {
  now = PRICED_AT;
  asked = [];
  result = { holdings: 'a', changed: true, pricedAt: PRICED_AT, read: 3 };
  readers = [READER];
  member = true;
  service = new LiveWalletService({
    access: { member: () => (member ? Promise.resolve('viewer') : Promise.reject(new NotFoundError())) },
    readersOf: () => Promise.resolve(readers),
    looker: {
      look: (data) => {
        asked.push(data);
        return Promise.resolve(result);
      },
    },
    now: () => new Date(now),
  });
});

describe('the live look at a managed wallet (ADR 0052)', () => {
  it('asks the worker about the wallets that read it', async () => {
    expect(await look()).toEqual({ live: true, holdings: 'a', changed: true, pricedAt: '2026-12-25T12:00:00.000Z' });
    expect(asked).toEqual([{ tenantId: TENANT, walletIds: [READER], full: false }]);
  });

  it('is not live when no network or no worker answers', async () => {
    result = { holdings: 'a', changed: false, pricedAt: null, read: 0 };
    expect(await look()).toEqual({ live: false, holdings: 'a', changed: false, pricedAt: null });
    now += 10_000;
    result = undefined;
    expect(await look()).toEqual({ live: false, holdings: null, changed: false, pricedAt: null });
  });

  it('shares a look between pages open together', async () => {
    await Promise.all([look(), look()]);
    now += 5000;
    await look();
    expect(asked).toHaveLength(1);
    now += 5000;
    await look();
    expect(asked).toHaveLength(2);
  });

  it('reads every network at most once in two minutes, and at once when asked', async () => {
    await look();
    await look(true);
    now += 10_000;
    await look(true);
    now += 120_000;
    await look(true);
    expect(asked.map((data) => data.full)).toEqual([false, true, false, true]);
  });

  it('tells a stranger, or a wallet of another workspace, that there is nothing', async () => {
    readers = [];
    await expect(look()).rejects.toBeInstanceOf(NotFoundError);
    member = false;
    await expect(look()).rejects.toBeInstanceOf(NotFoundError);
    expect(asked).toEqual([]);
  });
});
