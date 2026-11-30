import type { AccountDirectory, NameResolver } from '@defigents/core';
import {
  accountsExistData,
  LOOKUP_JOB,
  resolveNameData,
  type AccountsExistResult,
  type ResolveNameResult,
} from '@defigents/jobs';
import type { Job } from 'bullmq';

/** Capabilities used while a user adds a wallet (ADR 0016). */
export interface LookupServices {
  /** In order of preference: for one name, the first resolver that answers decides. */
  readonly names: readonly NameResolver[];
  readonly directories: readonly AccountDirectory[];
}

/**
 * The address a name points to. A resolver that fails hands over to the next one for the same
 * service; when all of them fail, the error propagates (the API then says it could not check).
 */
export async function resolveName(services: LookupServices, name: string): Promise<ResolveNameResult> {
  const resolvers = services.names.filter((resolver) => resolver.supportsName(name));
  if (resolvers.length === 0) return { status: 'unsupported' };
  let failure: unknown;
  for (const resolver of resolvers) {
    try {
      const address = await resolver.resolve(name);
      return address === undefined
        ? { status: 'not-found' }
        : { status: 'resolved', namespace: resolver.namespace, address };
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

/** Whether a Steem/Hive account exists on each chain; `null` where no node answered. */
export async function accountsExist(services: LookupServices, name: string): Promise<AccountsExistResult> {
  const entries = await Promise.all(
    services.directories.map(async (directory) => {
      const exists = await directory.exists(name).catch(() => null);
      return [directory.namespace, exists] as const;
    }),
  );
  return { exists: Object.fromEntries(entries) };
}

/** BullMQ processor of the lookup queue: validates job data at the boundary. */
export function createLookupProcessor(services: LookupServices): (job: Job) => Promise<unknown> {
  return async (job) => {
    switch (job.name) {
      case LOOKUP_JOB.resolveName:
        return resolveName(services, resolveNameData.parse(job.data).name);
      case LOOKUP_JOB.accountsExist:
        return accountsExist(services, accountsExistData.parse(job.data).name);
      default:
        throw new Error(`unknown lookup job: ${job.name}`);
    }
  };
}
