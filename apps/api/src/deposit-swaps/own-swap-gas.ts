import { AGENTS_JOB, readHoldingsResult, type ReadHoldingsData, type ReadHoldingsResult } from '@defigents/jobs';
import type { Queue, QueueEvents } from 'bullmq';
import { askWorker } from '../agents/transfer-network.ts';

/** What the wallet that pays the network for our deposit addresses holds (ADR 0063), read by the worker. */
export interface OwnSwapGasReader {
  /** Base units of the network's own coin; null when nobody could read it. */
  balance(chain: string, address: string): Promise<string | null>;
  /** The same of a token on that network. */
  token(chain: string, address: string, asset: string): Promise<string | null>;
}

export class QueueOwnSwapGasReader implements OwnSwapGasReader {
  readonly #queue: Queue;
  readonly #events: QueueEvents;

  constructor(queue: Queue, events: QueueEvents) {
    this.#queue = queue;
    this.#events = events;
  }

  async balance(chain: string, address: string): Promise<string | null> {
    return (await this.#read({ chain, address, assets: [] }))?.native ?? null;
  }

  async token(chain: string, address: string, asset: string): Promise<string | null> {
    return (await this.#read({ chain, address, assets: [asset] }))?.held[0] ?? null;
  }

  async #read(data: ReadHoldingsData): Promise<ReadHoldingsResult | undefined> {
    try {
      return readHoldingsResult.parse(await askWorker(this.#queue, this.#events, AGENTS_JOB.readHoldings, data));
    } catch {
      return undefined;
    }
  }
}

/** Without Valkey (tests, quick local runs) nothing is read. */
export const noOwnSwapGasReader: OwnSwapGasReader = {
  balance: () => Promise.resolve(null),
  token: () => Promise.resolve(null),
};
