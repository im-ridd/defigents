import {
  assetId,
  classifyTransaction,
  type AssetInfo,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerMovement,
  type LedgerTransaction,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import type { EvmChain } from '../chains.ts';

/**
 * EVM history from an Etherscan-style block explorer API (Cronos, ADR 0030): the explorer lists
 * the wallet's transactions and token transfers, and the native coins contracts moved in each
 * transaction the wallet sent, so a transaction is rebuilt without asking the chain for receipts.
 * (Cronos's explorer lists those by address only within 10,000 blocks: they are asked per hash.)
 */

/** Cronos's explorer, Etherscan-compatible (v2, checked 2026-12-05); a free key from explorer.cronos.com. */
export const CRONOS_EXPLORER_API = 'https://explorer-api.cronos.org/mainnet/api/v2';

/** Etherscan API v2: one key for every chain it serves, the chain in the query (checked 2026-12-12). */
export function etherscanApi(chainId: number): string {
  return `https://api.etherscan.io/v2/api?chainid=${String(chainId)}`;
}

/** Blockscout PRO API, Etherscan-compatible: one key for every chain it serves, the chain in the path. */
export function blockscoutApi(chainId: number): string {
  return `https://api.blockscout.com/${String(chainId)}/api`;
}

/**
 * Blockscout's answer while it has not traced a transaction yet (status "2"): not "nothing moved",
 * so the step fails and runs again later instead of saving a transaction without its coins.
 */
const NOT_PROCESSED = /not (?:yet )?(?:been )?processed|have not been processed/i;

const Integer = z.string().regex(/^\d+$/);
const Base = z.object({ blockNumber: Integer, timeStamp: Integer, hash: z.string(), from: z.string(), to: z.string() });
const NormalTx = Base.extend({ value: Integer, gasUsed: Integer, gasPrice: Integer, isError: z.string() });
/** Blockscout names the hash of an internal call `transactionHash`; Etherscan and Cronos `hash`. */
const InternalTx = z.preprocess(
  (raw) =>
    raw !== null && typeof raw === 'object' && !('hash' in raw) && 'transactionHash' in raw
      ? { ...raw, hash: raw.transactionHash }
      : raw,
  Base.extend({ value: Integer, isError: z.string(), traceId: z.string().nullish() }),
);
const TokenTx = Base.extend({
  value: Integer,
  logIndex: z.string().nullish(),
  contractAddress: z.string(),
  tokenSymbol: z.string().nullish(),
  tokenName: z.string().nullish(),
  tokenDecimal: z.string().regex(/^\d*$/).nullish(),
});
export type ExplorerNormalTx = z.infer<typeof NormalTx>;
export type ExplorerInternalTx = z.infer<typeof InternalTx>;
export type ExplorerTokenTx = z.infer<typeof TokenTx>;

const ACTIONS = { normal: 'txlist', token: 'tokentx', internal: 'txlistinternal' } as const;
type Stream = keyof typeof ACTIONS;
const SCHEMAS = { normal: NormalTx, token: TokenTx, internal: InternalTx } as const;

interface Rows {
  normal: ExplorerNormalTx[];
  token: ExplorerTokenTx[];
  /** Native coins contracts moved to or from the wallet; read by address only with `internalByAddress`. */
  internal: ExplorerInternalTx[];
}

const noRows = (): Rows => ({ normal: [], token: [], internal: [] });

const Envelope = z.object({ status: z.string(), message: z.string(), result: z.unknown() });

/**
 * Etherscan-style explorers refuse a call over the key's rate with HTTP 200 and a body
 * (`{ status: "0", message: "NOTOK", result: "Max calls per sec rate limit reached (3/sec)" }`).
 * Given to the HttpClient (`detectRateLimit`), it turns that body into a `rate-limited` error the
 * gate retries after a pause, instead of a refusal that fails the whole step.
 */
export function isExplorerRateLimit(body: unknown): boolean {
  const envelope = Envelope.safeParse(body);
  if (!envelope.success || envelope.data.status === '1') return false;
  const { message, result } = envelope.data;
  return /rate limit/i.test(typeof result === 'string' ? result : message);
}
/** The latest block, as a JSON-RPC answer (`0x…`). */
const LatestBlock = z.object({ result: z.string().regex(/^0x[0-9a-f]+$/i) });

/** How each explorer names "latest block" (checked 2026-12-12): Etherscan and Cronos as a proxied RPC call. */
const LATEST_BLOCK = {
  etherscan: { module: 'proxy', action: 'eth_blockNumber' },
  blockscout: { module: 'block', action: 'eth_block_number' },
} as const;

/** Rows per explorer page. */
const PAGE_SIZE = 100;
/** Windows going back per step. */
const BACKFILL_WINDOWS_PER_STEP = 2;
/** Windows of new transactions per step at most (a few hundred transactions an hour). */
const MAX_CATCH_UP_WINDOWS = 5;
const CATCH_UP_INTERVAL_MS = 3_600_000;
/** Internal calls per page of one transaction, and pages at most (the explorer's limit is 10,000 rows). */
const INTERNAL_PAGE_SIZE = 1000;
const MAX_INTERNAL_PAGES = 10;

/**
 * A wallet's transaction rebuilt from the explorer's rows of one hash: native coins sent and
 * received (by the transaction itself and by contracts), tokens moved, and the fee when the wallet
 * sent it. A failed transaction moves nothing but its fee.
 */
export function explorerMovements(
  chain: EvmChain,
  owner: string,
  rows: {
    normal?: ExplorerNormalTx | undefined;
    internal: readonly ExplorerInternalTx[];
    token: readonly ExplorerTokenTx[];
  },
  source: string,
): LedgerTransaction {
  const me = owner.toLowerCase();
  const first = rows.normal ?? rows.token[0] ?? rows.internal[0];
  if (!first) throw new Error('no rows');
  const failed = rows.normal?.isError === '1';
  const deltas = new Map<string, bigint>();
  const add = (asset: string, from: string, to: string, value: bigint): void => {
    const signed = (to.toLowerCase() === me ? value : 0n) - (from.toLowerCase() === me ? value : 0n);
    if (signed !== 0n) deltas.set(asset, (deltas.get(asset) ?? 0n) + signed);
  };
  if (!failed) {
    if (rows.normal) add(chain.nativeAsset, rows.normal.from, rows.normal.to, BigInt(rows.normal.value));
    const internal = rows.internal.filter((i) => i.isError !== '1');
    for (const r of internal) add(chain.nativeAsset, r.from, r.to, BigInt(r.value));
    for (const r of rows.token)
      add(assetId(chain.chainId, 'erc20', r.contractAddress.toLowerCase()), r.from, r.to, BigInt(r.value));
    wrapped(chain, rows.normal, internal, add);
  }
  const movements: LedgerMovement[] = [...deltas]
    .filter(([, d]) => d !== 0n)
    .map(([asset, delta]) => ({ assetId: asset as LedgerMovement['assetId'], delta }));
  const sent = rows.normal?.from.toLowerCase() === me;
  const fee = sent && rows.normal ? BigInt(rows.normal.gasUsed) * BigInt(rows.normal.gasPrice) : null;
  const status = failed ? 'failed' : 'success';
  return {
    chainId: chain.chainId,
    hash: first.hash.toLowerCase(),
    blockNumber: BigInt(first.blockNumber),
    timestamp: new Date(Number(first.timeStamp) * 1000),
    status,
    movements,
    fee,
    feeAsset: chain.nativeAsset,
    counterparty: counterpartyOf(me, rows),
    kind: classifyTransaction(status, movements),
    complete: true,
    source,
  };
}

/**
 * Wrapping and unwrapping the native coin at its wrapped token's contract emit Deposit and
 * Withdrawal, not Transfer, so the explorer lists no token movement: the coins sent in (wrap) or
 * paid back by the contract (unwrap) are the token's change.
 */
function wrapped(
  chain: EvmChain,
  normal: ExplorerNormalTx | undefined,
  internal: readonly ExplorerInternalTx[],
  add: (asset: string, from: string, to: string, value: bigint) => void,
): void {
  const token = chain.wrappedNative;
  if (!token || normal?.to.toLowerCase() !== token) return;
  const id = assetId(chain.chainId, 'erc20', token);
  // Wrap: the coins sent to the contract come back as tokens.
  add(id, normal.to, normal.from, BigInt(normal.value));
  // Unwrap: the coins the contract pays out leave as tokens.
  for (const r of internal.filter((i) => i.from.toLowerCase() === token)) add(id, r.to, r.from, BigInt(r.value));
}

function counterpartyOf(
  me: string,
  rows: {
    normal?: ExplorerNormalTx | undefined;
    token: readonly ExplorerTokenTx[];
    internal: readonly ExplorerInternalTx[];
  },
): string | null {
  const other = (from: string, to: string): string => (from.toLowerCase() === me ? to : from).toLowerCase();
  if (rows.normal) return other(rows.normal.from, rows.normal.to) || null;
  // A transaction someone else sent: whoever moved the tokens or the coins (a bridge paying out).
  const [moved] = [...rows.token, ...rows.internal];
  return moved ? other(moved.from, moved.to) : null;
}

interface HashRows {
  normal?: ExplorerNormalTx;
  token: ExplorerTokenTx[];
  internal: ExplorerInternalTx[];
}

/** Rows of every list grouped by transaction. */
function byHash(rows: Rows): Map<string, HashRows> {
  const out = new Map<string, HashRows>();
  const entry = (hash: string): HashRows => {
    const key = hash.toLowerCase();
    let e = out.get(key);
    if (!e) {
      e = { token: [], internal: [] };
      out.set(key, e);
    }
    return e;
  };
  for (const r of rows.normal) entry(r.hash).normal = r;
  for (const r of rows.token) entry(r.hash).token.push(r);
  for (const r of rows.internal) entry(r.hash).internal.push(r);
  return out;
}

const StateSchema = z.object({
  v: z.literal(1),
  /** Highest block of a transaction read. */
  newest: z.number().int().nullable(),
  /** Every transaction up to this block is read (from the first step, or the last full catch-up). */
  covered: z.number().int().nullish(),
  checkedAt: z.number().nullable(),
  /** Next window going back ends at this block; null before the first. */
  cursor: z.number().int().nullable(),
  done: z.boolean(),
});
type SyncState = z.infer<typeof StateSchema>;

function parseState(raw: string | undefined): SyncState {
  const initial: SyncState = { v: 1, newest: null, checkedAt: null, cursor: null, done: false };
  if (raw === undefined) return initial;
  try {
    const parsed = StateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : initial;
  } catch {
    return initial;
  }
}

/** A window of blocks read completely on every stream, and its rows. */
interface Window {
  readonly rows: Rows;
  /** Lowest block read completely; 0 when the window reached the wallet's first transaction. */
  readonly low: number;
}

/**
 * The newest full window at or below `high`: one page of each stream, newest first. A full page
 * may stop inside a block, so every stream is complete only above the highest of the lowest blocks
 * of the full pages; rows below are read again with the next window.
 */
export function windowOf(
  pages: Readonly<Partial<Record<Stream, readonly { blockNumber: string }[]>>>,
  high: number,
  limit: number,
): number {
  let low = 0;
  for (const page of Object.values(pages)) {
    if (page.length < limit) continue;
    const lowest = Math.min(...page.map((r) => Number(r.blockNumber)));
    low = Math.max(low, lowest + 1);
  }
  // A single block with more rows than a page (never seen for a wallet): accept it whole.
  return Math.min(low, high);
}

export interface ExplorerHistoryOptions {
  /** Adapter id, e.g. `cronos-explorer-history`. */
  readonly id: string;
  readonly http: HttpClient;
  /** Etherscan-style endpoint, e.g. https://explorer-api.cronos.org/mainnet/api/v2; may carry a query (`?chainid=1`). */
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly chain: EvmChain;
  readonly clock?: Clock | undefined;
  /**
   * Also list, by address, the native coins contracts moved to or from the wallet, in any
   * transaction (a bridge paying out ETH in a transaction its relayer sent), as Alchemy does.
   * Otherwise they are asked per hash, only for transactions the wallet sent (Cronos's explorer
   * lists them by address only within 10,000 blocks).
   */
  readonly internalByAddress?: boolean | undefined;
  /** How the explorer names its latest block request; Etherscan's by default. */
  readonly dialect?: keyof typeof LATEST_BLOCK | undefined;
  /**
   * Blocks below the explorer's latest left for a later step: Blockscout traces the internal calls of
   * the newest blocks (about an hour on Gnosis, 2026-12-12) after listing them, and refuses a range
   * that reaches them ("not processed yet").
   */
  readonly settleBlocks?: number | undefined;
  /** Smaller in fixtures. */
  readonly pageSize?: number | undefined;
  readonly backfillWindows?: number | undefined;
}

export class ExplorerHistory implements HistoryProvider {
  readonly id: string;
  readonly #options: ExplorerHistoryOptions;
  readonly #clock: Clock;

  constructor(options: ExplorerHistoryOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === this.#options.chain.chainId;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    const { chain } = this.#options;
    if (request.chain !== chain.chainId || request.wallet.namespace !== 'eip155') {
      throw new ProviderError(this.#options.http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const owner = request.wallet.address.toLowerCase();
    const state = parseState(request.state);
    const now = this.#clock.now();
    const rows = noRows();
    const top = await this.#settledHead();
    // A complete history catches up at every step (steps follow balance changes); a long backfill once an hour.
    const due = state.done || state.checkedAt === null || now - state.checkedAt >= CATCH_UP_INTERVAL_MS;
    let caughtUp = true;
    if (state.checkedAt !== null && due && state.newest !== null) {
      caughtUp = await this.#catchUp(owner, top, state.newest, rows);
      if (caughtUp) state.covered = Math.max(state.covered ?? 0, top);
    }
    if (due) state.checkedAt = now;
    if (state.cursor === null) state.covered = top;
    await this.#back(owner, state, rows, top);
    const groups = byHash(rows);
    const blocks = [...groups.values()].map((g) => Number((g.normal ?? g.token[0] ?? g.internal[0])?.blockNumber ?? 0));
    // An unfinished catch-up leaves a gap below its rows: the next one reads down to the old newest again.
    if (blocks.length > 0 && caughtUp) state.newest = Math.max(state.newest ?? 0, ...blocks);
    const known = await request.known([...groups.keys()]);
    const transactions: LedgerTransaction[] = [];
    for (const [hash, g] of groups) {
      if (known.has(hash)) continue;
      transactions.push(
        explorerMovements(chain, owner, { ...g, internal: await this.#internalOf(owner, hash, g) }, this.id),
      );
    }
    return {
      transactions,
      assets: this.#assets(rows.token, now),
      state: JSON.stringify(state),
      complete: state.done,
      coveredThrough: state.covered === null || state.covered === undefined ? undefined : BigInt(state.covered),
    };
  }

  #assets(tokens: readonly ExplorerTokenTx[], now: number): AssetInfo[] {
    const out = new Map<string, AssetInfo>();
    for (const t of tokens) {
      const id = assetId(this.#options.chain.chainId, 'erc20', t.contractAddress.toLowerCase());
      out.set(id, {
        assetId: id,
        symbol: t.tokenSymbol ?? undefined,
        name: t.tokenName ?? undefined,
        decimals: t.tokenDecimal ? Number(t.tokenDecimal) : undefined,
        provenance: { source: this.id, fetchedAt: new Date(now) },
      });
    }
    return [...out.values()];
  }

  /** Windows going back from the cursor, a few per step, down to the wallet's first transaction. */
  async #back(owner: string, state: SyncState, rows: Rows, top: number): Promise<void> {
    const windows = this.#options.backfillWindows ?? BACKFILL_WINDOWS_PER_STEP;
    for (let i = 0; i < windows && !state.done; i++) {
      const window = await this.#window(owner, state.cursor ?? top);
      append(rows, window.rows);
      state.done = window.low === 0;
      state.cursor = window.low - 1;
    }
  }

  /** New transactions: windows from `top` down to the newest block read (that block again). True once there. */
  async #catchUp(owner: string, top: number, newest: number, rows: Rows): Promise<boolean> {
    let high = top;
    for (let i = 0; i < MAX_CATCH_UP_WINDOWS; i++) {
      const window = await this.#window(owner, high, newest);
      append(rows, window.rows);
      if (window.low <= newest) return true;
      high = window.low - 1;
    }
    return false;
  }

  /** The explorer's latest block, less the blocks it still has to settle. */
  async #settledHead(): Promise<number> {
    const url = new URL(this.#options.baseUrl);
    const query = LATEST_BLOCK[this.#options.dialect ?? 'etherscan'];
    for (const [name, value] of Object.entries({ ...query, apikey: this.#options.apiKey })) {
      url.searchParams.set(name, value);
    }
    const parsed = LatestBlock.safeParse(await this.#options.http.json({ url: url.toString() }));
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'latest block');
    return Math.max(0, Number.parseInt(parsed.data.result, 16) - (this.#options.settleBlocks ?? 0));
  }

  /** Coins contracts moved in one transaction: listed by address already, or asked by hash when the wallet sent it. */
  async #internalOf(owner: string, hash: string, rows: HashRows): Promise<ExplorerInternalTx[]> {
    if (this.#options.internalByAddress === true) return rows.internal;
    // Only in transactions the wallet sent (swaps, unwraps, refunds).
    const sent = rows.normal?.from.toLowerCase() === owner && rows.normal.isError !== '1';
    return sent ? this.#internal(hash) : [];
  }

  async #window(owner: string, high: number, floor = 0): Promise<Window> {
    const limit = this.#options.pageSize ?? PAGE_SIZE;
    const byAddress = this.#options.internalByAddress === true;
    const pages = {
      normal: await this.#page('normal', owner, floor, high, limit),
      token: await this.#page('token', owner, floor, high, limit),
      internal: byAddress ? await this.#page('internal', owner, floor, high, limit) : [],
    };
    // A list not read is empty: it never bounds the window.
    const low = Math.max(windowOf(pages, high, limit), floor);
    const keep = <T extends { blockNumber: string }>(list: readonly T[]): T[] =>
      list.filter((r) => Number(r.blockNumber) >= low);
    return { rows: { normal: keep(pages.normal), token: keep(pages.token), internal: keep(pages.internal) }, low };
  }

  async #page<S extends Stream>(stream: S, owner: string, start: number, end: number, limit: number): Promise<Rows[S]> {
    const params = {
      action: ACTIONS[stream],
      address: owner,
      startblock: String(start),
      endblock: String(end),
      page: '1',
      offset: String(limit),
      sort: 'desc',
    };
    return (await this.#get(params, SCHEMAS[stream])) as Rows[S];
  }

  /**
   * Native coins moved by contracts inside one transaction. The explorer pages these too (20 rows
   * unless asked for more): a lending borrow on Cronos has 35 calls, the coins paid out among the last.
   */
  async #internal(hash: string): Promise<ExplorerInternalTx[]> {
    const rows: ExplorerInternalTx[] = [];
    for (let page = 1; page <= MAX_INTERNAL_PAGES; page++) {
      const query = { action: 'txlistinternal', txhash: hash, page: String(page), offset: String(INTERNAL_PAGE_SIZE) };
      const batch = await this.#get(query, InternalTx);
      rows.push(...batch);
      if (batch.length < INTERNAL_PAGE_SIZE) return rows;
    }
    throw new ProviderError(
      this.#options.http.service,
      'invalid-response',
      `txlistinternal: over ${rows.length} calls`,
    );
  }

  async #get<T extends z.ZodType>(query: Record<string, string>, schema: T): Promise<z.infer<T>[]> {
    const url = new URL(this.#options.baseUrl);
    for (const [name, value] of Object.entries({ module: 'account', ...query, apikey: this.#options.apiKey })) {
      url.searchParams.set(name, value);
    }
    const what = query.action ?? 'account';
    const raw = await this.#options.http.json({ url: url.toString() });
    const envelope = Envelope.safeParse(raw);
    if (!envelope.success) throw new ProviderError(this.#options.http.service, 'invalid-response', what);
    const { status, message, result } = envelope.data;
    if (status !== '1') {
      if (NOT_PROCESSED.test(message)) {
        throw new ProviderError(this.#options.http.service, 'transient', `${what}: not processed yet`);
      }
      // "No transactions found" is an empty list; anything else is a refusal.
      if (Array.isArray(result) && result.length === 0) return [];
      // Etherscan says why in `result` ("NOTOK" alone is no reason): kept, short, in the error.
      const text = typeof result === 'string' ? result : message;
      const kind = /rate limit/i.test(text) ? 'rate-limited' : 'rejected';
      throw new ProviderError(this.#options.http.service, kind, `${what}: ${message} (${text.slice(0, 120)})`);
    }
    const parsed = z.array(schema).safeParse(result);
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', what);
    return parsed.data;
  }
}

/** Windows may read a block twice (the newest one when catching up): each row once. */
function append(into: Rows, rows: Rows): void {
  const add = <T extends object>(list: T[], extra: readonly T[]): void => {
    const seen = new Set(list.map((r) => JSON.stringify(r)));
    for (const r of extra) if (!seen.has(JSON.stringify(r))) list.push(r);
  };
  add(into.normal, rows.normal);
  add(into.token, rows.token);
  add(into.internal, rows.internal);
}
