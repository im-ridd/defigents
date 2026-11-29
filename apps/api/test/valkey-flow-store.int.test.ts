import { Redis } from 'ioredis';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Flow } from '../src/auth/flows.ts';
import { ValkeyFlowStore } from '../src/auth/valkey-flow-store.ts';

/** Same image as compose.dev.yaml. */
const IMAGE = 'valkey/valkey:9.2.1-alpine';

let container: StartedTestContainer;
let client: Redis;

beforeAll(async () => {
  container = await new GenericContainer(IMAGE).withExposedPorts(6379).start();
  client = new Redis({ host: container.getHost(), port: container.getMappedPort(6379) });
});

afterAll(async () => {
  await client.quit();
  await container.stop();
});

const flow: Flow = { kind: 'login', challenge: 'c'.repeat(43) };

describe('ValkeyFlowStore', () => {
  it('returns a flow exactly once, even with concurrent takers', async () => {
    const store = new ValkeyFlowStore(client, 'test:');
    await store.save('a', flow, 60);
    const results = await Promise.all([store.take('a'), store.take('a'), store.take('a')]);
    expect(results.filter((r) => r !== undefined)).toEqual([flow]);
  });

  it('lets Valkey expire flows', async () => {
    const store = new ValkeyFlowStore(client, 'test:');
    await store.save('b', flow, 60);
    expect(await client.ttl('test:b')).toBeGreaterThan(50);
  });

  it('ignores values that are not flows', async () => {
    await client.set('test:c', '{"kind":"evil"}');
    expect(await new ValkeyFlowStore(client, 'test:').take('c')).toBeUndefined();
  });
});
