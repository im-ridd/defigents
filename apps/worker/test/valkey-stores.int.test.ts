import { Redis } from 'ioredis';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ValkeyQuotaStore } from '../src/valkey-quota-store.ts';
import { ValkeyReadingStore } from '../src/valkey-reading-store.ts';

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

describe('ValkeyReadingStore', () => {
  it('gives a reading back to the next worker, and forgets it when its time is over', async () => {
    await new ValkeyReadingStore(client, 'test:').keep('wallet', [{ quantity: '12' }], 60_000);
    const restarted = new ValkeyReadingStore(client, 'test:');
    expect(await restarted.get('wallet')).toEqual([{ quantity: '12' }]);
    const ttl = await client.pttl('test:wallet');
    expect(ttl).toBeGreaterThan(50_000);
    expect(ttl).toBeLessThanOrEqual(60_000);
    expect(await restarted.get('another wallet')).toBeUndefined();
  });
});
