import type { PortfolioResponse } from '@defigents/api-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionContext } from '../auth/session.ts';
import { AnalyticsService, type AnalyticsServiceDeps } from './analytics-service.ts';
import { PORTFOLIO_SCOPE } from './wallet-scope.ts';

const TENANT = '00000000-0000-4000-8000-000000000001';
const session = { userId: '00000000-0000-4000-8000-0000000000aa' } as SessionContext;

const portfolio = {
  totalUsd: '0',
  rates: { eur: null, btc: null },
  ratesDayAgo: { eur: null, btc: null },
  asOf: null,
  late: [],
  byChain: [],
  byWallet: [],
  assets: [],
  coins: [],
  unpriced: 0,
  hidden: { spam: 0, unpriced: 0 },
} as unknown as PortfolioResponse;

/** A service whose history reads are counted, and can be made slow or failing. */
function service(ledger: () => Promise<[]>) {
  const deps = {
    portfolio: () => Promise.resolve(portfolio),
    positions: () => Promise.reject(new Error('unused')),
    walletFamilies: () => Promise.resolve(new Map()),
    ownAddresses: () => Promise.resolve(new Set<string>()),
    fees: () => Promise.resolve([]),
    pnl: {
      ledger,
      firstSeen: () => Promise.resolve(new Map()),
      current: () => Promise.resolve({ holdings: [] }),
      decimals: () => Promise.resolve(new Map()),
      spam: () => Promise.resolve(new Set<string>()),
      latestPrices: () => Promise.resolve(new Map()),
      priceSeries: () => Promise.resolve(new Map()),
    },
  } as unknown as AnalyticsServiceDeps;
  return new AnalyticsService(deps);
}

describe('profit and loss cache', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('works it out once while fresh, then answers the old one at once while a new one is worked out', async () => {
    const ledger = vi.fn(() => Promise.resolve([] as []));
    const analytics = service(ledger);
    await analytics.pnl(session, TENANT, PORTFOLIO_SCOPE);
    await analytics.pnl(session, TENANT, PORTFOLIO_SCOPE);
    expect(ledger).toHaveBeenCalledTimes(1);
    // Stale: answered at once, and worked out again behind it (once).
    vi.setSystemTime(new Date('2026-12-05T12:05:00Z'));
    let release: () => void = () => undefined;
    ledger.mockImplementationOnce(
      () =>
        new Promise<[]>((resolve) => {
          release = () => {
            resolve([]);
          };
        }),
    );
    const stale = await analytics.pnl(session, TENANT, PORTFOLIO_SCOPE);
    await analytics.pnl(session, TENANT, PORTFOLIO_SCOPE);
    expect(stale.coins).toEqual([]);
    expect(ledger).toHaveBeenCalledTimes(2);
    release();
  });

  it('waits again after an hour, and a failure is not kept', async () => {
    let fail = true;
    const ledger = vi.fn(() => (fail ? Promise.reject(new Error('down')) : Promise.resolve([] as [])));
    const analytics = service(ledger);
    await expect(analytics.pnl(session, TENANT, PORTFOLIO_SCOPE)).rejects.toThrow('down');
    fail = false;
    await analytics.pnl(session, TENANT, PORTFOLIO_SCOPE);
    expect(ledger).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date('2026-12-05T13:30:00Z'));
    await analytics.pnl(session, TENANT, PORTFOLIO_SCOPE);
    expect(ledger).toHaveBeenCalledTimes(3);
  });
});
