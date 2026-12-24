import type { ReadingStore } from '@defigents/providers';
import type { Redis } from 'ioredis';

/** Kept readings on Valkey: they survive restarts and deploys, and expire by themselves. */
export class ValkeyReadingStore implements ReadingStore {
  readonly #client: Redis;
  readonly #prefix: string;

  constructor(client: Redis, prefix = 'readings:') {
    this.#client = client;
    this.#prefix = prefix;
  }

  async get(key: string): Promise<unknown> {
    const json = await this.#client.get(this.#prefix + key);
    return json === null ? undefined : JSON.parse(json);
  }

  async keep(key: string, reading: unknown, forMs: number): Promise<void> {
    await this.#client.set(this.#prefix + key, JSON.stringify(reading), 'PX', Math.max(1, Math.trunc(forMs)));
  }
}
