import { errorText } from '../http.ts';
import { blockscoutInternalSource } from './blockscout-internal.ts';
import { etherscanInternalSource } from './etherscan-internal.ts';
import type { InternalTransferSource, TxBundle, TxDataSource } from './ports.ts';
import { PROTOCOL_DECODERS } from './protocols.ts';
import { rpcTxSource, traceInternalSource } from './rpc-source.ts';

/**
 * The only place that decides which services are used and in what order.
 * A better/more complete service = implement the port and put it first in the list.
 */
export const TX_SOURCES: readonly TxDataSource[] = [rpcTxSource];
export const INTERNAL_SOURCES: readonly InternalTransferSource[] = [
  traceInternalSource,
  etherscanInternalSource,
  blockscoutInternalSource,
];
export { PROTOCOL_DECODERS };

/** Asks each source in order and keeps the first answer; failures are recorded, not fatal. */
async function firstAnswer<S extends { id: string }, T>(
  sources: readonly S[],
  call: (source: S) => Promise<T | undefined>,
  bundle: TxBundle,
  part: string,
): Promise<T | undefined> {
  for (const source of sources) {
    try {
      const value = await call(source);
      if (value !== undefined) {
        bundle.sources.push(`${part}: ${source.id}`);
        return value;
      }
    } catch (error) {
      bundle.errors.push(`${part} ${source.id}: ${errorText(error)}`);
    }
  }
  return undefined;
}

/** Collects tx, receipt and internal transfers, falling back source by source. */
export async function loadBundle(chain: string, hash: string, owner: string): Promise<TxBundle> {
  const bundle: TxBundle = { chain, hash, owner, tx: undefined, receipt: undefined, internal: undefined, sources: [], errors: [] };
  bundle.tx = await firstAnswer(TX_SOURCES, (s) => s.getTransaction(chain, hash), bundle, 'tx');
  bundle.receipt = await firstAnswer(TX_SOURCES, (s) => s.getReceipt(chain, hash), bundle, 'receipt');
  bundle.internal = await firstAnswer(INTERNAL_SOURCES, (s) => s.getInternalTransfers(chain, hash), bundle, 'internal');
  return bundle;
}
