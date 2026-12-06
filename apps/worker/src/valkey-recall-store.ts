import type { RecallStore } from '@defigents/providers';
import type { Redis } from 'ioredis';

/**
 * Remembered keys on Valkey: they survive restarts and deploys. As for the quota store, the expiry
 * is RELATIVE (PX, milliseconds left) and computed with the worker's clock.
 */
export class ValkeyRecallStore implements RecallStore {
  readonly #client: Redis;
  readonly #prefix: string;
  readonly #now: () => number;

  constructor(client: Redis, prefix = 'recall:', now: () => number = Date.now) {
    this.#client = client;
    this.#prefix = prefix;
    this.#now = now;
  }

  async held(keys: readonly string[]): Promise<Set<string>> {
    if (keys.length === 0) return new Set();
    const values = await this.#client.mget(keys.map((key) => this.#prefix + key));
    return new Set(keys.filter((_, i) => values[i] !== null));
  }

  async hold(key: string, untilMs: number): Promise<void> {
    const ttlMs = Math.trunc(untilMs - this.#now());
    if (ttlMs <= 0) return;
    await this.#client.set(this.#prefix + key, '1', 'PX', ttlMs);
  }
}
