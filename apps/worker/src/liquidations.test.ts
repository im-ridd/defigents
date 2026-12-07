import { decimal, type LiquidationListener, type LiquidationStream, type MarketMetric } from '@defigents/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startLiquidations } from './liquidations.ts';

const T0 = Date.UTC(2026, 11, 7, 10, 0, 0);

class FakeStream implements LiquidationStream {
  readonly id = 'fake-liquidations';
  listener: LiquidationListener | undefined;
  stopped = false;

  listen(listener: LiquidationListener): () => void {
    this.listener = listener;
    return () => {
      this.stopped = true;
    };
  }
}

describe('liquidation service', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: T0 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('adds up what the streams send, writes it every minute and keeps what failed for the next', async () => {
    const stream = new FakeStream();
    const written: MarketMetric[][] = [];
    let fail = true;
    const stop = await startLiquidations({
      streams: [stream],
      coins: () => Promise.resolve(['BTC']),
      add: (figures) => {
        if (fail) return Promise.reject(new Error('database down'));
        written.push([...figures]);
        return Promise.resolve(figures.length);
      },
      clock: { now: () => Date.now(), sleep: () => Promise.resolve() },
    });
    expect(stream.listener?.scope()).toEqual({ coins: ['BTC'] });
    const liq = (usd: string) => ({ venue: 'bybit', coin: 'BTC', side: 'long' as const, usd: decimal(usd), atMs: T0 });
    stream.listener?.liquidations([liq('10')]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(written).toEqual([]);
    fail = false;
    stream.listener?.liquidations([liq('5')]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(written.map((w) => w.map((f) => [f.metric, f.value]))).toEqual([[['liquidations-long', '15']]]);
    stream.listener?.liquidations([liq('1')]);
    await stop();
    expect(stream.stopped).toBe(true);
    expect(written).toHaveLength(2);
  });
});
