import {
  assetId,
  type AssetInfo,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerTransaction,
} from '@defigents/core';
import { jsonRpc, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { findEvmChain, type EvmChain } from '../chains.ts';
import type { RpcUrlResolver } from '../rpc.ts';
import { rebuildTransaction, type RawEvmReceipt, type RawEvmTransaction } from './rebuild.ts';

/** Transfers per side and per query: bounds the work (and the RPC calls) of one step. */
export const HISTORY_PAGE = 50;

type Side = 'fromAddress' | 'toAddress';
const SIDES: readonly Side[] = ['fromAddress', 'toAddress'];
const BASE_CATEGORIES = ['external', 'erc20', 'erc721', 'erc1155'];

const Hex = z.string().regex(/^0x[0-9a-fA-F]*$/);
const TransferSchema = z.object({
  hash: z.string(),
  blockNum: Hex,
  category: z.string(),
  asset: z.string().nullish(),
  rawContract: z.object({ address: z.string().nullish(), decimal: Hex.nullish() }),
  metadata: z.object({ blockTimestamp: z.string().nullish() }).nullish(),
});
const TransfersSchema = z.object({ transfers: z.array(TransferSchema), pageKey: z.string().nullish() });
type Transfer = z.infer<typeof TransferSchema>;

const TxSchema = z.object({
  hash: z.string(),
  from: z.string(),
  to: z.string().nullable(),
  value: Hex,
  blockNumber: Hex,
});
const ReceiptSchema = z.object({
  status: Hex,
  gasUsed: Hex,
  effectiveGasPrice: Hex.nullish(),
  l1Fee: Hex.nullish(),
  logs: z.array(z.object({ address: z.string(), topics: z.array(z.string()), data: z.string() })),
});
const BlockSchema = z.object({ timestamp: Hex });

/** Progress of one wallet on one chain: the window being filled backwards and the newest block covered. */
const StateSchema = z.object({
  v: z.literal(1),
  anchor: z.string(),
  head: z.string(),
  back: z.object({
    fromAddress: z.string().nullable(),
    toAddress: z.string().nullable(),
    fromDone: z.boolean(),
    toDone: z.boolean(),
  }),
});
type SyncState = z.infer<typeof StateSchema>;

interface Discovered {
  readonly block: bigint;
  timestamp: Date | undefined;
  /** A native coin moved (external or internal transfer): the balance change is measured. */
  native: boolean;
}

export interface AlchemyHistoryOptions {
  readonly id: string;
  readonly http: HttpClient;
  /** Alchemy endpoint of a chain; chains without one are not supported. */
  readonly url: RpcUrlResolver;
  readonly clock?: Clock | undefined;
  /** Transfers per side and query; smaller in fixtures. */
  readonly pageSize?: number | undefined;
}

const hex = (value: bigint): string => `0x${value.toString(16)}`;

function parseState(raw: string | undefined): SyncState | undefined {
  if (raw === undefined) return undefined;
  try {
    const parsed = StateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * EVM history from Alchemy (ADR 0017): the Transfers API finds the transactions that moved
 * something in or out of the wallet, then each one is rebuilt from its receipt via RPC.
 * Each step catches up with new blocks first, then reads one more page backwards.
 */
export class AlchemyHistory implements HistoryProvider {
  readonly id: string;
  readonly #options: AlchemyHistoryOptions;
  readonly #clock: Clock;
  /** Chains that refused the "internal" transfer category (only some networks have it). */
  readonly #noInternal = new Set<ChainId>();

  constructor(options: AlchemyHistoryOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    const evm = findEvmChain(chain);
    return evm !== undefined && this.#options.url(evm) !== undefined;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    const chain = findEvmChain(request.chain);
    const url = chain ? this.#options.url(chain) : undefined;
    if (!chain || !url || request.wallet.namespace !== 'eip155') {
      throw new ProviderError(this.#options.http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const owner = request.wallet.address.toLowerCase();
    const latest = BigInt(await this.#call(url, 'eth_blockNumber', [], Hex));
    const state = parseState(request.state) ?? {
      v: 1 as const,
      anchor: latest.toString(),
      head: latest.toString(),
      back: { fromAddress: null, toAddress: null, fromDone: false, toDone: false },
    };
    const found = new Map<string, Discovered>();
    const assets = new Map<string, AssetInfo>();
    const collect = (transfers: readonly Transfer[]): void => {
      for (const transfer of transfers) this.#collect(chain, transfer, found, assets);
    };
    const head = await this.#catchUp(chain, url, owner, BigInt(state.head), latest, collect);
    const back = await this.#backfill(chain, url, owner, state, collect);
    const known = await request.known([...found.keys()]);
    const transactions: LedgerTransaction[] = [];
    for (const [hash, entry] of found) {
      if (!known.has(hash)) transactions.push(await this.#rebuild(chain, url, owner, hash, entry, found));
    }
    return {
      transactions,
      assets: [...assets.values()],
      state: JSON.stringify({ ...state, head: head.toString(), back }),
      complete: back.fromDone && back.toDone,
    };
  }

  /** New blocks since the last step; the head only moves past what was fully read. */
  async #catchUp(
    chain: EvmChain,
    url: string,
    owner: string,
    head: bigint,
    latest: bigint,
    collect: (transfers: readonly Transfer[]) => void,
  ): Promise<bigint> {
    if (latest <= head) return head;
    let covered = latest;
    for (const side of SIDES) {
      const page = await this.#transfers(chain, url, { side, owner, from: head + 1n, to: latest, order: 'asc' });
      collect(page.transfers);
      const last = page.transfers.at(-1);
      const reached = last ? BigInt(last.blockNum) - 1n : covered;
      if (page.pageKey && reached < covered) covered = reached;
    }
    return covered;
  }

  /** One more page backwards from the anchor block, per side. */
  async #backfill(
    chain: EvmChain,
    url: string,
    owner: string,
    state: SyncState,
    collect: (transfers: readonly Transfer[]) => void,
  ): Promise<SyncState['back']> {
    const back = { ...state.back };
    for (const side of SIDES) {
      const done = side === 'fromAddress' ? back.fromDone : back.toDone;
      if (done) continue;
      const page = await this.#transfers(chain, url, {
        side,
        owner,
        from: 0n,
        to: BigInt(state.anchor),
        order: 'desc',
        pageKey: back[side] ?? undefined,
      });
      collect(page.transfers);
      back[side] = page.pageKey ?? null;
      if (!page.pageKey) {
        if (side === 'fromAddress') back.fromDone = true;
        else back.toDone = true;
      }
    }
    return back;
  }

  #collect(chain: EvmChain, transfer: Transfer, found: Map<string, Discovered>, assets: Map<string, AssetInfo>): void {
    const hash = transfer.hash.toLowerCase();
    const native = transfer.category === 'external' || transfer.category === 'internal';
    const stamp = transfer.metadata?.blockTimestamp;
    const timestamp = stamp ? new Date(stamp) : undefined;
    const entry = found.get(hash) ?? { block: BigInt(transfer.blockNum), timestamp, native: false };
    entry.native ||= native;
    entry.timestamp ??= timestamp;
    found.set(hash, entry);
    const token = transfer.rawContract.address?.toLowerCase();
    if (transfer.category !== 'erc20' || !token) return;
    const id = assetId(chain.chainId, 'erc20', token);
    const decimal = transfer.rawContract.decimal;
    assets.set(id, {
      assetId: id,
      symbol: transfer.asset ?? undefined,
      decimals: decimal ? Number(BigInt(decimal)) : undefined,
      provenance: { source: this.id, fetchedAt: new Date(this.#clock.now()) },
    });
  }

  async #transfers(
    chain: EvmChain,
    url: string,
    query: { side: Side; owner: string; from: bigint; to: bigint; order: 'asc' | 'desc'; pageKey?: string | undefined },
  ): Promise<z.infer<typeof TransfersSchema>> {
    const params = (category: string[]): Record<string, unknown> => ({
      fromBlock: hex(query.from),
      toBlock: hex(query.to),
      [query.side]: query.owner,
      category,
      withMetadata: true,
      excludeZeroValue: true,
      maxCount: hex(BigInt(this.#options.pageSize ?? HISTORY_PAGE)),
      order: query.order,
      ...(query.pageKey ? { pageKey: query.pageKey } : {}),
    });
    if (!this.#noInternal.has(chain.chainId)) {
      try {
        return await this.#call(
          url,
          'alchemy_getAssetTransfers',
          [params([...BASE_CATEGORIES, 'internal'])],
          TransfersSchema,
        );
      } catch (error) {
        if (!(error instanceof ProviderError) || !/internal/i.test(error.message)) throw error;
        this.#noInternal.add(chain.chainId);
      }
    }
    return this.#call(url, 'alchemy_getAssetTransfers', [params(BASE_CATEGORIES)], TransfersSchema);
  }

  async #rebuild(
    chain: EvmChain,
    url: string,
    owner: string,
    hash: string,
    entry: Discovered,
    found: ReadonlyMap<string, Discovered>,
  ): Promise<LedgerTransaction> {
    const rawTx = await this.#call(url, 'eth_getTransactionByHash', [hash], TxSchema);
    const rawReceipt = await this.#call(url, 'eth_getTransactionReceipt', [hash], ReceiptSchema);
    const tx: RawEvmTransaction = {
      hash: rawTx.hash,
      from: rawTx.from,
      to: rawTx.to,
      value: BigInt(rawTx.value),
      blockNumber: BigInt(rawTx.blockNumber),
    };
    const receipt: RawEvmReceipt = {
      success: BigInt(rawReceipt.status) === 1n,
      gasUsed: BigInt(rawReceipt.gasUsed),
      effectiveGasPrice: BigInt(rawReceipt.effectiveGasPrice ?? '0x0'),
      l1Fee: rawReceipt.l1Fee ? BigInt(rawReceipt.l1Fee) : undefined,
      logs: rawReceipt.logs,
    };
    const sender = tx.from.toLowerCase() === owner;
    const native = await this.#nativeDelta(chain, url, owner, hash, entry, found, sender || entry.native);
    return rebuildTransaction({
      chain,
      owner,
      tx,
      receipt,
      timestamp: entry.timestamp ?? (await this.#blockTime(url, tx.blockNumber)),
      nativeDelta: native.delta,
      nativeExact: native.exact,
      source: this.id,
    });
  }

  /**
   * The wallet's native balance change across the block, when a native coin may have moved and
   * this is the only transaction of the wallet seen in that block (otherwise it is not attributable).
   */
  async #nativeDelta(
    chain: EvmChain,
    url: string,
    owner: string,
    hash: string,
    entry: Discovered,
    found: ReadonlyMap<string, Discovered>,
    needed: boolean,
  ): Promise<{ delta: bigint | undefined; exact: boolean }> {
    if (!needed || chain.nativeViaLogs) return { delta: undefined, exact: true };
    const shared = [...found].some(([other, e]) => other !== hash && e.block === entry.block);
    if (shared) return { delta: undefined, exact: false };
    const after = await this.#call(url, 'eth_getBalance', [owner, hex(entry.block)], Hex);
    const before = await this.#call(url, 'eth_getBalance', [owner, hex(entry.block - 1n)], Hex);
    return { delta: BigInt(after) - BigInt(before), exact: true };
  }

  async #blockTime(url: string, block: bigint): Promise<Date> {
    const header = await this.#call(url, 'eth_getBlockByNumber', [hex(block), false], BlockSchema);
    return new Date(Number(BigInt(header.timestamp)) * 1000);
  }

  async #call<T extends z.ZodType>(url: string, method: string, params: unknown, schema: T): Promise<z.infer<T>> {
    const parsed = schema.safeParse(await jsonRpc(this.#options.http, url, method, params));
    if (!parsed.success) {
      throw new ProviderError(this.#options.http.service, 'invalid-response', `${method}: unexpected answer`);
    }
    return parsed.data;
  }
}
