import { Redis } from 'ioredis';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ValkeyQuotaStore } from '../src/valkey-quota-store.ts';
import { ValkeyRecallStore } from '../src/valkey-recall-store.ts';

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

describe('ValkeyQuotaStore', () => {
  it('never lets concurrent workers exceed the limit', async () => {
    const store = new ValkeyQuotaStore(client, 'test:');
    const expiresAt = Date.now() + 60_000;
    const results = await Promise.all(Array.from({ length: 20 }, () => store.tryConsume('zerion:day', 5, expiresAt)));
    expect(results.filter(Boolean)).toHaveLength(5);
  });

  it('expires the counter at the end of its period', async () => {
    const store = new ValkeyQuotaStore(client, 'test:');
    const expiresAt = Date.now() + 60_000;
    await store.tryConsume('coingecko:month', 10, expiresAt);
    const ttl = await client.pttl('test:coingecko:month');
    expect(ttl).toBeGreaterThan(50_000);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });
});

describe('ValkeyRecallStore', () => {
  it('remembers keys until their moment, for any process on the same Valkey', async () => {
    const now = 1_000_000;
    const store = new ValkeyRecallStore(client, 'test:', () => now);
    await store.hold('coingecko:ethereum/0xaa', now + 60_000);
    await store.hold('coingecko:ethereum/0xbb', now);
    const other = new ValkeyRecallStore(client, 'test:', () => now);
    expect(await other.held(['coingecko:ethereum/0xaa', 'coingecko:ethereum/0xbb', 'coingecko:ethereum/0xcc'])).toEqual(
      new Set(['coingecko:ethereum/0xaa']),
    );
    expect(await other.held([])).toEqual(new Set());
    const ttl = await client.pttl('test:coingecko:ethereum/0xaa');
    expect(ttl).toBeGreaterThan(50_000);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });
});
