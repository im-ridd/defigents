import { TransferRefusedError, type ChainId, type ChainScopedProvider } from '@defigents/core';

export interface RefusedAnswer {
  readonly status: 'refused';
  readonly reason: TransferRefusedError['reason'];
  readonly message: string;
}

/**
 * Asks the providers of the chain in order: a refusal is the answer (the chain said no), an outage
 * passes to the next one; when all are down the last outage propagates (the API then says so).
 */
export async function firstAnswer<P extends ChainScopedProvider, T>(
  providers: readonly P[],
  chain: string,
  run: (provider: P) => Promise<T>,
): Promise<T | RefusedAnswer> {
  const serving = providers.filter((p) => p.supportsChain(chain as ChainId));
  if (serving.length === 0) {
    return { status: 'refused', reason: 'unsupported', message: 'Transfers are not available on this chain' };
  }
  let outage: unknown;
  for (const provider of serving) {
    try {
      return await run(provider);
    } catch (error) {
      if (error instanceof TransferRefusedError) {
        return { status: 'refused', reason: error.reason, message: error.message.slice(0, 300) };
      }
      outage = error;
    }
  }
  throw outage;
}

/** The same for what is only read: whoever fails passes to the next one. */
export async function fromAny<P extends ChainScopedProvider, T>(
  providers: readonly P[],
  chain: ChainId,
  read: (provider: P) => Promise<T>,
): Promise<T> {
  let outage: unknown = new Error(`nobody reads ${chain}`);
  for (const provider of providers.filter((p) => p.supportsChain(chain))) {
    try {
      return await read(provider);
    } catch (error) {
      outage = error;
    }
  }
  throw outage;
}
