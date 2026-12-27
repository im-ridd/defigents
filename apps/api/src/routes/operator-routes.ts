import {
  advanceStrategyBody,
  backtestLaunchBody,
  backtestLaunchResponse,
  backtestRunParams,
  backtestRunResponse,
  backupDownloadBody,
  backupDownloadResponse,
  backupFileParams,
  coinBasketParams,
  coinBasketResponse,
  coinBasketSummary,
  fundingTrialParams,
  fundingTrialResponse,
  fundingTrialSummary,
  ichimokuParams,
  ichimokuResponse,
  ichimokuSummary,
  operatorBacktestsResponse,
  operatorCoinBasketsResponse,
  operatorFundingOrdersResponse,
  operatorFundingTrialsResponse,
  operatorIchimokuResponse,
  operatorPointsPlansResponse,
  pointsPlanParams,
  pointsPlanResponse,
  pointsPlanSummary,
  startCoinBasketBody,
  startFundingTrialBody,
  startIchimokuBody,
  startPointsPlanBody,
  operatorBackupsResponse,
  operatorScansResponse,
  operatorStrategiesResponse,
  operatorStrategy,
  operatorSwapComparisonResponse,
  operatorSystemResponse,
  strategyVersionParams,
} from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { NotFoundError } from '../errors.ts';
import { requireSession } from '../http/session.ts';
import type { BackgroundReads } from '../operator/background.ts';
import type { BacktestService } from '../operator/backtest-service.ts';
import type { CoinBasketService } from '../operator/coin-basket-service.ts';
import type { FundingTrialService } from '../operator/funding-trial-service.ts';
import type { BackupService } from '../operator/backup-service.ts';
import type { OperatorRepository } from '../operator/operator-repository.ts';
import { operatorScans } from '../operator/operator-scans.ts';
import type { IchimokuService } from '../operator/ichimoku-service.ts';
import type { PointsPlanService } from '../operator/points-plan-service.ts';
import { operatorSystem } from '../operator/operator-system.ts';
import type { StrategyService } from '../operator/strategy-service.ts';
import type { SwapComparisonService } from '../operator/swap-comparison-service.ts';

export interface OperatorServices {
  readonly repository: OperatorRepository;
  /** Undefined without Valkey (development). */
  readonly background: BackgroundReads | undefined;
  readonly apiVersion: string;
  readonly backups: BackupService;
  readonly backtests: BacktestService;
  readonly strategies: StrategyService;
  readonly fundingTrials: FundingTrialService;
  readonly pointsPlans: PointsPlanService;
  readonly coinBaskets: CoinBasketService;
  readonly ichimoku: IchimokuService;
  readonly swapComparison: SwapComparisonService;
}

/** The operator page (ADR 0031): for the platform's own account; any other account finds nothing. */
export function operatorRoutes({
  repository,
  background,
  apiVersion,
  backups,
  backtests,
  strategies,
  fundingTrials,
  pointsPlans,
  coinBaskets,
  ichimoku,
  swapComparison,
}: OperatorServices): FastifyPluginCallbackZod {
  return (app, _options, done) => {
    app.get(
      '/operator/scans',
      { schema: { tags: ['operator'], response: { 200: operatorScansResponse } } },
      async (request) => {
        const rows = await repository.scans(requireSession(request).userId);
        if (rows === undefined) throw new NotFoundError('Not found');
        return operatorScans(rows, Date.now());
      },
    );
    app.get(
      '/operator/system',
      { schema: { tags: ['operator'], response: { 200: operatorSystemResponse } } },
      async (request) => {
        const read = await repository.system(requireSession(request).userId);
        if (read === undefined) throw new NotFoundError('Not found');
        // Without Valkey (development) there is no queue and no worker report to read.
        const [queues, schedules, worker] = background
          ? await Promise.all([background.queues(), background.schedules(), background.workerStatus()])
          : [[], [], undefined];
        return operatorSystem({
          apiVersion,
          jobs: read.jobs,
          schedules,
          queues,
          worker,
          databaseBytes: read.databaseBytes,
        });
      },
    );
    // The database backups (ADR 0013, Agents 4-1): encrypted files, handed out after a passkey check.
    app.get(
      '/operator/backups',
      { schema: { tags: ['operator'], response: { 200: operatorBackupsResponse } } },
      (request) => backups.overview(requireSession(request)),
    );
    app.post(
      '/operator/backups/download',
      { schema: { tags: ['operator'], body: backupDownloadBody, response: { 200: backupDownloadResponse } } },
      (request) => backups.authorize(requireSession(request), request.body.name),
    );
    app.get(
      '/operator/backups/files/:name',
      { schema: { tags: ['operator'], params: backupFileParams } },
      async (request, reply) => {
        const { name } = request.params;
        const file = await backups.open(requireSession(request), name);
        return reply
          .type('application/octet-stream')
          .header('content-length', String(file.bytes))
          .header('content-disposition', `attachment; filename="${name}"`)
          .send(file.stream);
      },
    );
    // The ways to do a swap with a deposit address (ADR 0056): the quotes collected by the worker.
    app.get(
      '/operator/swap-comparison',
      { schema: { tags: ['operator'], response: { 200: operatorSwapComparisonResponse } } },
      (request) => swapComparison.overview(requireSession(request)),
    );
    // Backtests of the catalog's strategies (Agents 4-5): run by the worker, read back here.
    app.get(
      '/operator/backtests',
      { schema: { tags: ['operator'], response: { 200: operatorBacktestsResponse } } },
      (request) => backtests.overview(requireSession(request)),
    );
    app.post(
      '/operator/backtests',
      { schema: { tags: ['operator'], body: backtestLaunchBody, response: { 200: backtestLaunchResponse } } },
      (request) => backtests.launch(requireSession(request), request.body),
    );
    app.get(
      '/operator/backtests/:id',
      { schema: { tags: ['operator'], params: backtestRunParams, response: { 200: backtestRunResponse } } },
      (request) => backtests.run(requireSession(request), request.params.id),
    );
    // The simulated funding bots (Agents 5-1): stepped by the worker, started and stopped here.
    app.get(
      '/operator/funding-trials',
      { schema: { tags: ['operator'], response: { 200: operatorFundingTrialsResponse } } },
      (request) => fundingTrials.overview(requireSession(request)),
    );
    app.post(
      '/operator/funding-trials',
      { schema: { tags: ['operator'], body: startFundingTrialBody, response: { 200: fundingTrialSummary } } },
      (request) => fundingTrials.start(requireSession(request), request.body),
    );
    app.get(
      '/operator/funding-trials/:id',
      { schema: { tags: ['operator'], params: fundingTrialParams, response: { 200: fundingTrialResponse } } },
      (request) => fundingTrials.trial(requireSession(request), request.params.id),
    );
    app.post(
      '/operator/funding-trials/:id/stop',
      { schema: { tags: ['operator'], params: fundingTrialParams, response: { 200: fundingTrialSummary } } },
      (request) => fundingTrials.stop(requireSession(request), request.params.id),
    );
    app.get(
      '/operator/funding-orders',
      { schema: { tags: ['operator'], response: { 200: operatorFundingOrdersResponse } } },
      (request) => fundingTrials.orders(requireSession(request)),
    );
    // The simulated points plans (Agents 6-1): stepped with the trials.
    app.get(
      '/operator/points-plans',
      { schema: { tags: ['operator'], response: { 200: operatorPointsPlansResponse } } },
      (request) => pointsPlans.overview(requireSession(request)),
    );
    app.post(
      '/operator/points-plans',
      { schema: { tags: ['operator'], body: startPointsPlanBody, response: { 200: pointsPlanSummary } } },
      (request) => pointsPlans.start(requireSession(request), request.body),
    );
    app.get(
      '/operator/points-plans/:id',
      { schema: { tags: ['operator'], params: pointsPlanParams, response: { 200: pointsPlanResponse } } },
      (request) => pointsPlans.plan(requireSession(request), request.params.id),
    );
    app.post(
      '/operator/points-plans/:id/stop',
      { schema: { tags: ['operator'], params: pointsPlanParams, response: { 200: pointsPlanSummary } } },
      (request) => pointsPlans.stop(requireSession(request), request.params.id),
    );
    // The simulated baskets of coins (Agents 7): on their own job of the worker.
    app.get(
      '/operator/coin-baskets',
      { schema: { tags: ['operator'], response: { 200: operatorCoinBasketsResponse } } },
      (request) => coinBaskets.overview(requireSession(request)),
    );
    app.post(
      '/operator/coin-baskets',
      { schema: { tags: ['operator'], body: startCoinBasketBody, response: { 200: coinBasketSummary } } },
      (request) => coinBaskets.start(requireSession(request), request.body),
    );
    app.get(
      '/operator/coin-baskets/:id',
      { schema: { tags: ['operator'], params: coinBasketParams, response: { 200: coinBasketResponse } } },
      (request) => coinBaskets.basket(requireSession(request), request.params.id),
    );
    app.post(
      '/operator/coin-baskets/:id/stop',
      { schema: { tags: ['operator'], params: coinBasketParams, response: { 200: coinBasketSummary } } },
      (request) => coinBaskets.stop(requireSession(request), request.params.id),
    );
    // The simulated Ichimoku on many coins (Agents 10): the same.
    app.get(
      '/operator/ichimoku',
      { schema: { tags: ['operator'], response: { 200: operatorIchimokuResponse } } },
      (request) => ichimoku.overview(requireSession(request)),
    );
    app.post(
      '/operator/ichimoku',
      { schema: { tags: ['operator'], body: startIchimokuBody, response: { 200: ichimokuSummary } } },
      (request) => ichimoku.start(requireSession(request), request.body),
    );
    app.get(
      '/operator/ichimoku/:id',
      { schema: { tags: ['operator'], params: ichimokuParams, response: { 200: ichimokuResponse } } },
      (request) => ichimoku.trial(requireSession(request), request.params.id),
    );
    app.post(
      '/operator/ichimoku/:id/stop',
      { schema: { tags: ['operator'], params: ichimokuParams, response: { 200: ichimokuSummary } } },
      (request) => ichimoku.stop(requireSession(request), request.params.id),
    );
    // The strategies' versions and their stages (Agents 4-8).
    app.get(
      '/operator/strategies',
      { schema: { tags: ['operator'], response: { 200: operatorStrategiesResponse } } },
      (request) => strategies.overview(requireSession(request)),
    );
    app.post(
      '/operator/strategies/:strategy/:version/advance',
      {
        schema: {
          tags: ['operator'],
          params: strategyVersionParams,
          body: advanceStrategyBody,
          response: { 200: operatorStrategy },
        },
      },
      (request) => strategies.advance(requireSession(request), request.params, request.body.to),
    );
    app.post(
      '/operator/strategies/:strategy/:version/retire',
      { schema: { tags: ['operator'], params: strategyVersionParams, response: { 200: operatorStrategy } } },
      (request) => strategies.retire(requireSession(request), request.params),
    );
    app.post(
      '/operator/strategies/:strategy/:version/results',
      { schema: { tags: ['operator'], params: strategyVersionParams, response: { 200: operatorStrategy } } },
      (request) => strategies.saveResults(requireSession(request), request.params),
    );
    done();
  };
}
