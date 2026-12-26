import { operatorSwapComparisonResponse } from '@defigents/api-contract';
import { DEPOSIT_SWAP_COINS } from '@defigents/core';
import type { SwapQuoteSummary } from '@defigents/db';
import { describe, expect, it } from 'vitest';
import type { SessionContext } from '../auth/session.ts';
import { NotFoundError } from '../errors.ts';
import { SwapComparisonService, type SwapQuoteReads } from './swap-comparison-service.ts';

const { btc, eth, usdcEthereum } = DEPOSIT_SWAP_COINS;
const OPERATOR = 'operator-user';
const session = (userId: string): SessionContext => ({ userId }) as SessionContext;

const row = (change: Partial<SwapQuoteSummary>): SwapQuoteSummary => ({
  provider: 'relay',
  sell: btc.asset,
  buy: eth.asset,
  usd: 1000,
  appFeeBps: 40,
  sellAmount: 2_000_000n,
  typical: '9912000000.0000000001',
  latest: '9910000000',
  ...change,
});

const service = (rows: SwapQuoteSummary[], rounds: Awaited<ReturnType<SwapQuoteReads['rounds']>>) =>
  new SwapComparisonService({
    quotes: { rounds: () => Promise.resolve(rounds), summaries: () => Promise.resolve(rows) },
    isOperator: (userId) => Promise.resolve(userId === OPERATOR),
  });

const ROUNDS = { first: new Date('2026-12-26T16:00:00Z'), last: new Date('2026-12-26T19:00:00Z') };

describe('the comparison of the swap ways', () => {
  it('puts the services of each swap side by side, coin by coin and size by size', async () => {
    const rows = [
      row({ sell: eth.asset, buy: usdcEthereum.asset, typical: '0.000000000000995', provider: 'direct' }),
      row({}),
      row({ provider: 'fixedfloat', appFeeBps: 0, typical: '9944000000', latest: null }),
      row({ provider: 'exolix', appFeeBps: 0, typical: null, latest: null }),
      row({ usd: 120, sellAmount: 240_000n }),
    ];
    const view = operatorSwapComparisonResponse.parse(await service(rows, ROUNDS).overview(session(OPERATOR)));
    expect(view).toMatchObject({
      first: '2026-12-26T16:00:00.000Z',
      last: '2026-12-26T19:00:00.000Z',
      endsAt: '2027-01-02T16:00:00.000Z',
    });
    expect(view.swaps.map((s) => [s.sell.symbol, s.buy.symbol, s.buy.network, s.usd])).toEqual([
      ['BTC', 'ETH', 'Ethereum', 120],
      ['BTC', 'ETH', 'Ethereum', 1000],
      ['ETH', 'USDC', 'Ethereum', 1000],
    ]);
    expect(view.swaps[1]?.missing).toEqual(['exolix']);
    expect(view.swaps[1]?.ways).toEqual([
      { provider: 'fixedfloat', kind: 'service-no-fee', typicalCost: '0.56', latestCost: null, kept: '0' },
      { provider: 'relay', kind: 'service', typicalCost: '0.88', latestCost: '0.9', kept: '0.4' },
      { provider: 'fixedfloat', kind: 'our-wallet', typicalCost: '0.9652', latestCost: null, kept: '0.4' },
    ]);
  });

  it('is empty before the first round, and is not there for anybody else', async () => {
    const empty = service([], undefined);
    expect(await empty.overview(session(OPERATOR))).toEqual({ first: null, last: null, endsAt: null, swaps: [] });
    await expect(empty.overview(session('somebody'))).rejects.toThrow(NotFoundError);
  });
});
