import type { Redis } from 'ioredis';
import { parseFlow, serializeFlow, type Flow, type FlowStore } from './flows.ts';

/** FlowStore on Valkey: native expiry, atomic single use with GETDEL. */
export class ValkeyFlowStore implements FlowStore {
  readonly #client: Redis;
  readonly #prefix: string;

  constructor(client: Redis, prefix = 'auth:flow:') {
    this.#client = client;
    this.#prefix = prefix;
  }

  async save(id: string, flow: Flow, ttlSeconds: number): Promise<void> {
    await this.#client.set(this.#prefix + id, serializeFlow(flow), 'EX', ttlSeconds);
  }

  async take(id: string): Promise<Flow | undefined> {
    return parseFlow(await this.#client.getdel(this.#prefix + id));
  }
}
