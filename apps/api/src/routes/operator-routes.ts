import { operatorScansResponse, operatorSystemResponse } from '@defigents/api-contract';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { NotFoundError } from '../errors.ts';
import { requireSession } from '../http/session.ts';
import type { BackgroundReads } from '../operator/background.ts';
import type { OperatorRepository } from '../operator/operator-repository.ts';
import { operatorScans } from '../operator/operator-scans.ts';
import { operatorSystem } from '../operator/operator-system.ts';

/** The operator page (ADR 0031): for the platform's own account; any other account finds nothing. */
export function operatorRoutes(
  repository: OperatorRepository,
  background: BackgroundReads | undefined,
  apiVersion: string,
): FastifyPluginCallbackZod {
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
    done();
  };
}
