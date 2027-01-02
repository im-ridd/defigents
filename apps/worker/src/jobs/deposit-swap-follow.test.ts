import {
  DEPOSIT_SWAP_COINS,
  depositSwapCoin,
  WAITING_DEPOSIT_SWAP,
  type DepositSwapAlert,
  type DepositSwapFollower,
  type DepositSwapProgress,
} from '@defigents/core';
import { describe, expect, it } from 'vitest';
import { followDepositSwaps, type DepositSwapStore, type SwapStep, type SwapToFollow } from './deposit-swap-follow.ts';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-20T12:00:00Z');

const SWAP: SwapToFollow = {
  provider: 'relay',
  sell: DEPOSIT_SWAP_COINS.btc.asset,
  buy: DEPOSIT_SWAP_COINS.eth.asset,
  sellAmount: 2_000_000n,
  expectedBuy: 623_456_789_012_345_678n,
  seconds: 600,
  depositAddress: 'secret-address',
  reference: 'ref-1',
  depositBefore: new Date(NOW + HOUR),
  known: WAITING_DEPOSIT_SWAP,
  seenAt: null,
};
const at = (over: Partial<DepositSwapProgress>): DepositSwapProgress => ({ ...WAITING_DEPOSIT_SWAP, ...over });

interface Saved {
  readonly id: string;
  readonly step: SwapStep;
  readonly alert: DepositSwapAlert | undefined;
}

function harness(swaps: Readonly<Record<string, SwapToFollow>>, progress: DepositSwapFollower['progress']) {
  const saved: Saved[] = [];
  const store: DepositSwapStore = {
    due: () => Promise.resolve(Object.keys(swaps).map((swapId) => ({ tenantId: 't', swapId }))),
    read: ({ swapId }) => Promise.resolve(swaps[swapId]),
    save: ({ swapId }, step, alert) => {
      saved.push({ id: swapId, step, alert });
      return Promise.resolve();
    },
  };
  const followers = [{ id: 'relay', progress }];
  const deps = { store, followers, coin: depositSwapCoin, clock: { now: () => NOW }, patienceMs: 20 };
  return { saved, run: () => followDepositSwaps(deps) };
}

/** One look at one swap. */
async function look(swap: Partial<SwapToFollow>, seen: DepositSwapProgress): Promise<Saved> {
  const { saved, run } = harness({ one: { ...SWAP, ...swap } }, () => Promise.resolve(seen));
  expect(await run()).toBe(1);
  const [only] = saved;
  if (only === undefined) throw new Error('nothing was saved');
  return only;
}

describe('following the swaps with a deposit address', () => {
  it('does nothing when no swap is due', async () => {
    const { saved, run } = harness({}, () => Promise.reject(new Error('never asked')));
    expect(await run()).toBe(0);
    expect(saved).toEqual([]);
  });

  it('says nothing while nobody deposited', async () => {
    const { step, alert } = await look({}, WAITING_DEPOSIT_SWAP);
    expect(alert).toBeUndefined();
    expect(step).toMatchObject({ changed: false, read: true, seenAt: null, nextLookAt: new Date(NOW + 20_000) });
  });

  it('tells of the deposit once, with coins and amounts but no address nor service', async () => {
    const first = await look({}, at({ stage: 'received', received: 2_000_000n }));
    expect(first.step).toMatchObject({ changed: true, seenAt: new Date(NOW) });
    expect(first.alert?.data).toMatchObject({
      news: 'received',
      sent: '0.02 BTC on Bitcoin',
      promised: '0.62345679 ETH on Ethereum',
    });
    expect(JSON.stringify(first.alert)).not.toContain('secret-address');
    // Who swaps it is for the operator's page.
    expect(JSON.stringify(first.alert)).not.toMatch(/relay/iu);
    const next = await look({ known: first.step.progress, seenAt: new Date(NOW) }, at({ stage: 'swapping' }));
    expect(next.step).toMatchObject({ changed: true, progress: { stage: 'swapping', received: 2_000_000n } });
    expect(next.alert).toBeUndefined();
  });

  it('tells what was delivered, or given back and why, and then stops looking', async () => {
    const known = at({ stage: 'swapping' });
    const delivered = await look(
      { known, seenAt: new Date(NOW) },
      at({ stage: 'delivered', delivered: 620n * 10n ** 15n }),
    );
    expect(delivered.alert?.data).toMatchObject({ news: 'delivered', arrived: '0.62 ETH', refunded: null });
    expect(delivered.step.nextLookAt).toBeNull();
    const back = await look(
      { known, seenAt: new Date(NOW) },
      at({ stage: 'refunded', refunded: 1_990_000n, trouble: 'price-moved' }),
    );
    expect(back.alert?.data).toMatchObject({ news: 'refunded', refunded: '0.0199 BTC', trouble: 'price-moved' });
    expect(back.step.nextLookAt).toBeNull();
  });

  it('warns when a deposit seen long ago has not come to an end', async () => {
    const known = at({ stage: 'swapping' });
    const { step, alert } = await look({ known, seenAt: new Date(NOW - 3 * HOUR) }, known);
    expect(alert?.data.news).toBe('late');
    expect(step.changed).toBe(false);
  });

  it('closes a swap that nobody ever paid, without a message', async () => {
    const { step, alert } = await look({ depositBefore: new Date(NOW - 5 * 24 * HOUR) }, WAITING_DEPOSIT_SWAP);
    expect(step).toMatchObject({ progress: { stage: 'expired' }, changed: true, nextLookAt: null });
    expect(alert).toBeUndefined();
  });

  it('keeps what it knows when a service is down or too slow, and lets the others go on', async () => {
    const known = at({ stage: 'received', received: 5n });
    const swaps = {
      down: { ...SWAP, known, seenAt: new Date(NOW), depositAddress: 'down' },
      slow: { ...SWAP, depositAddress: 'slow' },
      stranger: { ...SWAP, provider: 'chainflip' },
      fine: SWAP,
    };
    const { saved, run } = harness(swaps, ({ depositAddress }) => {
      if (depositAddress === 'down') return Promise.reject(new Error('HTTP 503'));
      if (depositAddress === 'slow') return new Promise(() => undefined);
      return Promise.resolve(at({ stage: 'received' }));
    });
    expect(await run()).toBe(1);
    const steps = Object.fromEntries(saved.map(({ id, step }) => [id, step]));
    expect(steps.down).toMatchObject({ progress: known, read: false, nextLookAt: new Date(NOW + 60_000) });
    expect(steps.slow).toMatchObject({ read: false, changed: false });
    expect(steps.stranger).toMatchObject({ read: false });
    expect(steps.fine).toMatchObject({ read: true, changed: true });
  });

  it('fails when none could be followed, for the operator to hear of it', async () => {
    const { saved, run } = harness({ one: SWAP }, () => Promise.reject(new Error('HTTP 503')));
    await expect(run()).rejects.toThrow('no open swap could be followed');
    expect(saved).toHaveLength(1);
  });
});
