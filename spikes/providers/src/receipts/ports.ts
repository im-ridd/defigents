import type { Hex } from 'viem';
import type { TokenKey } from '../types.ts';

/**
 * Ports of the receipt decoder. Every data service plugs in by implementing one of these
 * interfaces and being listed in `registry.ts`: nothing else changes when a better service appears.
 */

export interface RawTx {
  hash: string;
  from: string;
  to: string | null;
  value: bigint;
}

export interface RawLog {
  address: string;
  topics: Hex[];
  data: Hex;
}

export interface RawReceipt {
  success: boolean;
  gasUsed: bigint;
  effectiveGasPrice: bigint;
  /** Extra L1 data fee charged on OP-stack chains (Optimism, Base, Unichain...). */
  l1Fee: bigint | undefined;
  logs: RawLog[];
}

/** Native coin moved by a contract during execution (not visible in logs). */
export interface InternalTransfer {
  from: string;
  to: string;
  value: bigint;
}

/** Fetches a transaction and its receipt. Example implementations: RPC node, a commercial indexer. */
export interface TxDataSource {
  id: string;
  getTransaction(chain: string, hash: string): Promise<RawTx | undefined>;
  getReceipt(chain: string, hash: string): Promise<RawReceipt | undefined>;
}

/** Fetches internal native transfers. Example implementations: debug trace, Etherscan internal list. */
export interface InternalTransferSource {
  id: string;
  getInternalTransfers(chain: string, hash: string): Promise<InternalTransfer[]>;
}

export interface TxBundle {
  chain: string;
  hash: string;
  owner: string;
  tx: RawTx | undefined;
  receipt: RawReceipt | undefined;
  /** `undefined` when no internal-transfer source could answer. */
  internal: InternalTransfer[] | undefined;
  /** Which source answered each part, e.g. "tx: alchemy-rpc". */
  sources: string[];
  errors: string[];
}

export type MovementOrigin = 'tx-value' | 'internal' | 'log';

/** One asset movement for the owner, rebuilt from on-chain data. */
export interface Movement {
  token: TokenKey;
  direction: 'in' | 'out';
  raw: bigint;
  counterparty: string;
  origin: MovementOrigin;
}

export interface DecodeContext {
  chain: string;
  owner: string;
  tx: RawTx;
  receipt: RawReceipt;
  movements: readonly Movement[];
}

/** Recognises what a transaction did for one protocol. Returns labels such as "aave-v3:borrow". */
export interface ProtocolDecoder {
  id: string;
  classify(ctx: DecodeContext): string[];
}
