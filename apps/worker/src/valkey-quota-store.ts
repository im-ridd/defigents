import type { QuotaStore } from '@defigents/providers';
import type { Redis } from 'ioredis';

/**
 * Atomic "take one unit if below the limit". The expiry is RELATIVE (PEXPIRE, milliseconds left),
 * computed with the worker's clock: an absolute PEXPIREAT would be read with the Valkey server's
 * clock, which can drift (Docker on Windows), and the budget would reset at the wrong time.
 */
const TRY_CONSUME = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
if current >= tonumber(ARGV[1]) then return 0 end
redis.call('INCR', KEYS[1])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1
`;

/** Provider budgets on Valkey: they survive worker restarts (Zerion's daily budget is small). */
export class ValkeyQuotaStore implements QuotaStore {
  readonly #client: Redis;
  readonly #prefix: string;
  readonly #now: () => number;

  constructor(client: Redis, prefix = 'providers:', now: () => number = Date.now) {
    this.#client = client;
    this.#prefix = prefix;
    this.#now = now;
  }

  async used(key: string): Promise<number> {
    const value = await this.#client.get(this.#prefix + key);
    return value === null ? 0 : Number(value);
  }

  async tryConsume(key: string, limit: number, expiresAtMs: number): Promise<boolean> {
    const ttlMs = Math.max(1, Math.trunc(expiresAtMs - this.#now()));
    const result = await this.#client.eval(TRY_CONSUME, 1, this.#prefix + key, limit, ttlMs);
    return result === 1;
  }
}
