import { describe, expect, it } from 'vitest';
import { ExitManager } from '../src/exits.ts';
import { Flattener } from '../src/flatten.ts';
import { LiquidationGuardian } from '../src/guard.ts';
import { eachOf } from '../src/runner.ts';
import { OrderSender } from '../src/sender.ts';
import { BTC, d, harness, marketBuy, REF, stopSell, T0, type Harness } from './fakes.ts';

const later = (ms: number): Date => new Date(T0.getTime() + ms);

/**
 * The venue holds this position, and the last reconciliation stored it. Its entry is far from its
 * liquidation, unless said otherwise: the guard's thresholds hold as chosen.
 */
function held(h: Harness, size: string, liquidationPrice: string | null = null, entryPrice = '120000'): void {
  const positions =
    size === '0'
      ? []
      : [
          {
            market: BTC,
            size: d(size),
            entryPrice: d(entryPrice),
            liquidationPrice: liquidationPrice === null ? null : d(liquidationPrice),
            leverage: 10,
          },
        ];
  h.store.held = positions;
  h.venue.state = { ...h.venue.state, positions };
}

/** The engine's send round, as `main` builds it. */
function sendRound(h: Harness): () => Promise<boolean> {
  const flattener = new Flattener(h.deps, REF);
  const sender = new OrderSender(h.deps, REF);
  return () => eachOf(REF, 'send', [() => flattener.run(), () => sender.sendCancels(), () => sender.sendPending()]);
}

/** The venue fills a market order completely, and the position goes. */
function fillsEverything(h: Harness): void {
  h.venue.onSubmit = (signed) => {
    if (signed.action.type === 'cancel') return [];
    held(h, '0');
    return ((signed.action.orders ?? []) as string[]).map((id) => ({
      status: 'filled',
      venueOrderId: `f-${id.slice(-4)}`,
    }));
  };
}

/** What the reconciliation would say of the engine's closes: done, with this much filled. */
function settle(h: Harness, status: 'filled' | 'cancelled' = 'filled', filled?: string): void {
  for (const o of [...h.store.byOrigin('flatten'), ...h.store.byOrigin('guard')]) {
    if (o.order.status !== 'open') continue;
    h.store.orders.set(o.order.id, {
      ...o,
      order: { ...o.order, status, filled: d(filled ?? o.order.intent.size) },
    });
  }
}

describe('Flatten', () => {
  it('cancels every order and closes the position in the same round, without a mandate, also while paused', async () => {
    const h = harness();
    held(h, '0.01');
    const wallet = h.store.wallets.get(REF.walletId);
    if (wallet) h.store.wallets.set(REF.walletId, { ...wallet, paused: true });
    const entry = h.store.add(
      marketBuy('0.001', '90000', { type: { kind: 'limit', price: d('90000'), timeInForce: 'gtc' } }),
      {
        order: { status: 'open', venueOrderId: 'v-entry' },
      },
    );
    const exit = h.store.addManaged(
      {
        ...stopSell('0.01', '1', '1'),
        type: { kind: 'trailing', distance: { unit: 'bps', value: 100 }, activationPrice: null },
      },
      { order: { status: 'open' } },
    );
    const flatten = h.store.flatten();
    fillsEverything(h);

    expect(await sendRound(h)()).toBe(true);

    expect(h.store.get(entry).cancelRequested).toBe(true);
    expect(h.store.status(exit)).toBe('cancelled');
    const [close] = h.store.byOrigin('flatten');
    expect(close?.order).toMatchObject({
      status: 'open',
      intent: { side: 'sell', size: '0.01', reduceOnly: true, type: { kind: 'market', worstPrice: '97000' } },
    });
    expect(h.signer.calls.find((c) => c.unsigned.action.type === 'order')?.mandateId).toBeNull();
    expect(h.store.flattens.get(flatten)).toMatchObject({ closes: 1, positions: 1 });
  });

  it('ends once the account is flat and no order is left', async () => {
    const h = harness();
    held(h, '-0.02');
    const flatten = h.store.flatten();
    fillsEverything(h);
    const send = sendRound(h);
    await send();
    expect(h.store.flattens.get(flatten)?.end).toBeUndefined();
    settle(h);
    h.at(later(5000));
    await send();
    expect(h.store.flattens.get(flatten)?.end).toEqual({
      status: 'done',
      reason: null,
      closes: 1,
      positions: 1,
      venueName: 'Hyperliquid',
    });
    expect(h.store.byOrigin('flatten')[0]?.order.intent).toMatchObject({ side: 'buy', size: '0.02' });
  });

  it('closes again what a close left, but not at once', async () => {
    const h = harness();
    held(h, '0.01');
    h.store.flatten();
    // Half fills; the rest of the IOC order is cancelled by the venue.
    h.venue.onSubmit = (signed) => {
      held(h, '0.005');
      return ((signed.action.orders ?? []) as string[]).map(() => ({ status: 'filled', venueOrderId: 'f-1' }));
    };
    const send = sendRound(h);
    await send();
    settle(h, 'cancelled', '0.005');
    h.at(later(5000));
    await send();
    expect(h.store.byOrigin('flatten')).toHaveLength(1);
    h.at(later(11_000));
    await send();
    const closes = h.store.byOrigin('flatten');
    expect(closes).toHaveLength(2);
    expect(closes[1]?.order.intent.size).toBe('0.005');
  });

  it('gives up after three minutes and says why', async () => {
    const h = harness();
    held(h, '0.01');
    const flatten = h.store.flatten();
    h.signer.mode = 'down';
    const send = sendRound(h);
    for (let s = 0; s <= 200; s += 20) {
      h.at(later(s * 1000));
      await send();
    }
    expect(h.store.flattens.get(flatten)?.end).toMatchObject({
      status: 'failed',
      reason: 'the signer is not available',
      positions: 1,
    });
  });

  it('ends quietly on an empty account', async () => {
    const h = harness();
    const flatten = h.store.flatten();
    expect(await sendRound(h)()).toBe(false);
    expect(h.store.flattens.get(flatten)?.end).toMatchObject({ status: 'done', positions: 0, closes: 0 });
    expect(h.venue.sent).toEqual([]);
  });
});

describe('Liquidation guard', () => {
  it('does nothing far from the liquidation price', async () => {
    const h = harness();
    held(h, '0.01', '80000');
    expect(await new LiquidationGuardian(h.deps, REF).run()).toBe(false);
    expect(h.store.notices).toEqual([]);
  });

  it('leaves a position that just opened at high leverage alone', async () => {
    const h = harness();
    held(h, '0.01', '96000', '100000');
    expect(await new LiquidationGuardian(h.deps, REF).run()).toBe(false);
    expect(h.store.notices).toEqual([]);
    expect(h.store.byOrigin('guard')).toEqual([]);
  });

  it('warns within 10%, without an order', async () => {
    const h = harness();
    held(h, '0.01', '92000');
    expect(await new LiquidationGuardian(h.deps, REF).run()).toBe(false);
    expect(h.store.notices).toEqual([
      {
        venue: 'Hyperliquid',
        market: 'BTC',
        side: 'long',
        distance: '8.0',
        liquidationPrice: '92000',
        reduced: null,
      },
    ]);
    expect(h.store.byOrigin('guard')).toEqual([]);
  });

  it('reduces a quarter within 5%, sent by the sender without a mandate', async () => {
    const h = harness();
    held(h, '0.01', '96000');
    const guard = new LiquidationGuardian(h.deps, REF);
    expect(await guard.run()).toBe(true);
    const [reduction] = h.store.byOrigin('guard');
    expect(reduction?.order.intent).toMatchObject({ side: 'sell', size: '0.0025', reduceOnly: true });
    expect(h.store.notices.at(-1)).toMatchObject({ distance: '4.0', reduced: '0.0025' });

    h.venue.onSubmit = () => [{ status: 'filled', venueOrderId: 'g-1' }];
    expect(await new OrderSender(h.deps, REF).sendPending()).toBe(true);
    expect(h.signer.calls.at(-1)?.mandateId).toBeNull();
  });

  it('reduces at most once every two minutes', async () => {
    const h = harness();
    held(h, '0.01', '96000');
    const guard = new LiquidationGuardian(h.deps, REF);
    await guard.run();
    const [first] = h.store.byOrigin('guard');
    if (first) h.store.orders.set(first.order.id, { ...first, order: { ...first.order, status: 'filled' } });
    h.at(later(60_000));
    expect(await guard.run()).toBe(false);
    expect(h.store.byOrigin('guard')).toHaveLength(1);
    h.at(later(121_000));
    expect(await guard.run()).toBe(true);
    expect(h.store.byOrigin('guard')).toHaveLength(2);
  });

  it('acts on the account as the venue holds it now, not on the stored positions', async () => {
    const h = harness();
    held(h, '0.01', '96000');
    // Closed since the last reconciliation.
    h.venue.state = { ...h.venue.state, positions: [] };
    expect(await new LiquidationGuardian(h.deps, REF).run()).toBe(false);
    expect(h.store.byOrigin('guard')).toEqual([]);
  });

  it('stays still when switched off or while a flatten closes everything', async () => {
    const h = harness();
    held(h, '0.01', '96000');
    h.store.guard = { ...h.store.guard, enabled: false };
    expect(await new LiquidationGuardian(h.deps, REF).run()).toBe(false);
    h.store.guard = { ...h.store.guard, enabled: true };
    h.store.flatten();
    expect(await new LiquidationGuardian(h.deps, REF).run()).toBe(false);
    expect(h.store.byOrigin('guard')).toEqual([]);
  });

  it('keeps working when a managed exit fails in the same round', async () => {
    const h = harness();
    held(h, '0.01', '96000');
    const guard = new LiquidationGuardian(h.deps, REF);
    const exits = new ExitManager(h.deps, REF);
    const broken = (): Promise<boolean> => Promise.reject(new Error('exit failed'));
    expect(await eachOf(REF, 'manage', [broken, () => guard.run(), () => exits.run()])).toBe(true);
    expect(h.store.byOrigin('guard')).toHaveLength(1);
  });
});
