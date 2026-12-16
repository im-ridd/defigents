import { ENGINE_ORDERS_CHANNEL, type EngineWake } from '@defigents/jobs';
import type { Redis } from 'ioredis';
import type { EngineWaker } from './trading.ts';

/** The engine listens on Valkey for wallets with new orders or cancels (ADR 0042). */
export class ValkeyEngineWaker implements EngineWaker {
  readonly #redis: Redis;

  constructor(redis: Redis) {
    this.#redis = redis;
  }

  async wake(ref: EngineWake): Promise<void> {
    await this.#redis.publish(
      ENGINE_ORDERS_CHANNEL,
      JSON.stringify({ tenantId: ref.tenantId, walletId: ref.walletId }),
    );
  }
}
