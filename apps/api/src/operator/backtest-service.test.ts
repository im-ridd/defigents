import type { StrategyRunRow } from '@defigents/db';
import type { BacktestRequest } from '@defigents/jobs';
import { InvalidBacktestError, InvalidBotParamsError, InvalidStrategyError } from '@defigents/strategies';
import { describe, expect, it } from 'vitest';
import type { SessionContext } from '../auth/session.ts';
import { StrategyCatalog } from '../agents/strategy-catalog.ts';
import { versionRow } from '../agents/strategy-fixtures.test-support.ts';
import { NotFoundError } from '../errors.ts';
import { BacktestService, QueueBacktestLauncher, type BacktestRuns } from './backtest-service.ts';

const OPERATOR = 'operator-user';
const NOW = new Date('2026-12-17T15:00:00Z');
const RUN_ID = '6f1c2b8e-1d2a-4c3b-9e8f-0a1b2c3d4e5f';

const session = (userId: string): SessionContext => ({
  sessionId: 's',
  userId,
  method: 'passkey',
  expiresAt: new Date('2027-01-01T00:00:00Z'),
  reauthAt: null,
});

const METRICS = {
  startEquity: '1000',
  endEquity: '1100',
  netProfit: '100',
  totalReturn: 0.1,
  maxDrawdown: 0.05,
  sharpe: 1.2,
  sortino: 2,
  exposure: 0.3,
  bars: 100,
  days: 17,
  trades: 4,
  winRate: 0.5,
  profitFactor: 1.5,
  fees: '2',
  funding: '0.5',
};

const ROW: StrategyRunRow = {
  id: RUN_ID,
  strategy: 'trend-following',
  version: 1,
  market: 'venue:hyperliquid/perp:BTC',
  timeframe: '4h',
  params: { market: 'BTC', budget: '1000', risk: 'medium', sides: 'both' },
  costs: {},
  periodFrom: new Date('2020-01-01T00:00:00Z'),
  verifyFrom: new Date('2024-01-01T00:00:00Z'),
  periodTo: new Date('2026-01-01T00:00:00Z'),
  status: 'done',
  origin: 'operator',
  error: null,
  createdAt: new Date('2026-12-17T14:00:00Z'),
  finishedAt: new Date('2026-12-17T14:00:02Z'),
};

/** The catalog of the repository, with one version at another stage. */
function catalogWith(stages: Record<string, string>): StrategyCatalog {
  return new StrategyCatalog({
    rows: () => Promise.resolve(Object.entries(stages).map(([strategy, stage]) => versionRow({ strategy, stage }))),
    register: () => Promise.resolve(false),
  });
}

function service(
  options: {
    launched?: BacktestRequest[];
    runs?: Partial<BacktestRuns>;
    noWorker?: boolean;
    stages?: Record<string, string>;
  } = {},
) {
  const launched = options.launched ?? [];
  return new BacktestService({
    runs: {
      recent: () => Promise.resolve([{ ...ROW, calibration: METRICS, verification: { broken: true } }]),
      one: () => Promise.resolve(undefined),
      ...options.runs,
    },
    catalog: catalogWith(options.stages ?? {}),
    launcher: options.noWorker
      ? undefined
      : {
          launch: (request) => {
            launched.push(request);
            return Promise.resolve();
          },
        },
    isOperator: (userId) => Promise.resolve(userId === OPERATOR),
    now: () => NOW,
    newId: () => RUN_ID,
  });
}

const BODY = { strategy: 'trend-following', market: 'ETH', budget: '500', from: '2021-01-01', to: '2026-12-01' };

describe('backtests on the operator page', () => {
  it('exists for the platform account only', async () => {
    await expect(service().overview(session('someone'))).rejects.toThrow(NotFoundError);
    await expect(service().launch(session('someone'), BODY)).rejects.toThrow(NotFoundError);
  });

  it("lists the catalog's strategies and the runs, with figures only where they read", async () => {
    const overview = await service().overview(session(OPERATOR));
    expect(overview.available).toBe(true);
    expect(overview.strategies[0]).toMatchObject({
      id: 'trend-following',
      version: 1,
      timeframe: '4h',
      markets: ['BTC', 'ETH'],
      risk: 'medium',
      sides: ['long', 'short', 'both'],
      defaultSides: 'both',
      paperOnly: false,
    });
    expect(overview.runs).toEqual([
      expect.objectContaining({
        id: RUN_ID,
        market: 'BTC',
        status: 'done',
        createdAt: '2026-12-17T14:00:00.000Z',
        calibration: METRICS,
        verification: null,
      }),
    ]);
  });

  it('hands a checked request to the worker, with the defaults of the strategy', async () => {
    const launched: BacktestRequest[] = [];
    expect(await service({ launched }).launch(session(OPERATOR), BODY)).toEqual({ runId: RUN_ID });
    expect(launched).toEqual([
      {
        runId: RUN_ID,
        strategy: 'trend-following',
        version: 1,
        market: 'ETH',
        budget: '500',
        risk: 'medium',
        sides: 'both',
        from: '2021-01-01T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
        verifyFrom: undefined,
      },
    ]);
  });

  it('refuses what the catalog or the history cannot serve', async () => {
    const launch = (body: Partial<typeof BODY> & { verifyFrom?: string }) =>
      service().launch(session(OPERATOR), { ...BODY, ...body });
    await expect(launch({ strategy: 'grid' })).rejects.toThrow(InvalidStrategyError);
    await expect(launch({ market: 'SOL' })).rejects.toThrow(InvalidBotParamsError);
    await expect(launch({ budget: '1' })).rejects.toThrow(InvalidBotParamsError);
    await expect(launch({ to: '2026-12-18' })).rejects.toThrow('The period ends today at the latest');
    await expect(launch({ from: '2016-12-31' })).rejects.toThrow(InvalidBacktestError);
    await expect(launch({ from: '2026-11-30' })).rejects.toThrow('at least two days');
    await expect(launch({ verifyFrom: '2021-01-01' })).rejects.toThrow('inside the period');
    await expect(service({ noWorker: true }).launch(session(OPERATOR), BODY)).rejects.toThrow(InvalidBacktestError);
  });

  it('leaves retired versions out, and refuses to backtest them', async () => {
    const retired = service({ stages: { 'trend-following': 'retired' } });
    const { strategies } = await retired.overview(session(OPERATOR));
    expect(strategies.map((s) => s.id)).toEqual([
      'breakout',
      'breakout-calm',
      'support-resistance',
      'support-resistance-calm',
    ]);
    await expect(retired.launch(session(OPERATOR), BODY)).rejects.toThrow('was retired');
  });

  it('reads one run, or says it is not there', async () => {
    const running = { ...ROW, status: 'running', finishedAt: null, report: null };
    const found = await service({ runs: { one: () => Promise.resolve(running) } }).run(session(OPERATOR), RUN_ID);
    expect(found).toMatchObject({ status: 'running', report: null, calibration: null, verification: null });
    await expect(service().run(session(OPERATOR), RUN_ID)).rejects.toThrow(NotFoundError);
  });
});

describe('the backtest launcher', () => {
  it("adds one job per run to the worker's history queue", async () => {
    const added: unknown[] = [];
    const launcher = new QueueBacktestLauncher({
      add: (...args) => {
        added.push(args);
        return Promise.resolve();
      },
    });
    const request: BacktestRequest = {
      runId: RUN_ID,
      strategy: 'trend-following',
      market: 'BTC',
      budget: '1',
      from: '',
      to: '',
    };
    await launcher.launch(request);
    expect(added).toEqual([
      ['run-backtest', request, { jobId: `backtest-${RUN_ID}`, attempts: 1, removeOnComplete: true, removeOnFail: 50 }],
    ]);
  });
});
