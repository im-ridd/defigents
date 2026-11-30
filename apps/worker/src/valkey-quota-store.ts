import type { QuotaStore } from '@defigents/providers';
import type { Redis } from 'ioredis';

/** Atomic "take one unit if below the limit", with the counter expiring at the end of its period. */
const TRY_CONSUME = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
if current >= tonumber(ARGV[1]) then return 0 end
redis.call('INCR', KEYS[1])
redis.call('PEXPIREAT', KEYS[1], ARGV[2])
return 1
`;

/** Provider budgets on Valkey: they survive worker restarts (Zerion's daily budget is small). */
export class ValkeyQuotaStore implements QuotaStore {
  readonly #client: Redis;
  readonly #prefix: string;

  constructor(client: Redis, prefix = 'providers:') {
    this.#client = client;
    this.#prefix = prefix;
  }

  async tryConsume(key: string, limit: number, expiresAtMs: number): Promise<boolean> {
    const result = await this.#client.eval(TRY_CONSUME, 1, this.#prefix + key, limit, Math.trunc(expiresAtMs));
    return result === 1;
  }
}
