import { LOOKUP_JOB, LOOKUP_QUEUE } from '@defigents/jobs';
import { Queue, QueueEvents, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QueueWalletLookups } from '../src/portfolio/wallet-lookups.ts';

/** Same image as compose.dev.yaml. */
const IMAGE = 'valkey/valkey:9.2.1-alpine';

let container: StartedTestContainer;
let connection: { host: string; port: number };
let queue: Queue;
let events: QueueEvents;
const errors: unknown[] = [];

beforeAll(async () => {
  container = await new GenericContainer(IMAGE).withExposedPorts(6379).start();
  connection = { host: container.getHost(), port: container.getMappedPort(6379) };
  queue = new Queue(LOOKUP_QUEUE, { connection });
  events = new QueueEvents(LOOKUP_QUEUE, { connection: new Redis({ ...connection, maxRetriesPerRequest: null }) });
  await events.waitUntilReady();
});

afterAll(async () => {
  await events.close();
  await queue.close();
  await container.stop();
});

/** A stand-in for the worker side, answering like apps/worker does. */
function worker(answer: (job: Job) => Promise<unknown>): Worker {
  return new Worker(LOOKUP_QUEUE, answer, { connection: { ...connection, maxRetriesPerRequest: null } });
}

describe('QueueWalletLookups (API ⇄ worker over Valkey)', () => {
  it('returns the worker answer, validated', async () => {
    const answering = worker((job) =>
      Promise.resolve(
        job.name === LOOKUP_JOB.resolveName
          ? { status: 'resolved', namespace: 'eip155', address: '0xabc' }
          : { exists: { steem: true, hive: null } },
      ),
    );
    const lookups = new QueueWalletLookups(queue, events, (error) => errors.push(error));
    expect(await lookups.resolveName('vitalik.eth')).toEqual({
      status: 'resolved',
      namespace: 'eip155',
      address: '0xabc',
    });
    expect(await lookups.accountsExist('steemit')).toEqual({ exists: { steem: true, hive: null } });
    await answering.close();
  });

  it('a failed lookup or a malformed answer means "could not check"', async () => {
    const failing = worker((job) =>
      job.name === LOOKUP_JOB.resolveName ? Promise.reject(new Error('outage')) : Promise.resolve({ wrong: true }),
    );
    const lookups = new QueueWalletLookups(queue, events, (error) => errors.push(error));
    const before = errors.length;
    expect(await lookups.resolveName('vitalik.eth')).toBeUndefined();
    expect(await lookups.accountsExist('steemit')).toBeUndefined();
    expect(errors).toHaveLength(before + 2);
    await failing.close();
  });
});
