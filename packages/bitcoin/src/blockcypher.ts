import {
  amount,
  classifyTransaction,
  type ActivityReport,
  type ActivityRequest,
  type AssetInfo,
  type BalanceProvider,
  type BalanceReport,
  type BalanceRequest,
  type ChainActivityProvider,
  type ChainFailure,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerTransaction,
  type WalletAddress,
} from '@defigents/core';
import { failureReason, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { DOGE, DOGE_DECIMALS, DOGE_LOGO, DOGECOIN_MAINNET, isValidDogecoinAddress } from './dogecoin.ts';
import { ScanMemo, type WalletUsage } from './esplora.ts';

/**
 * Amounts arrive as JSON numbers in koinu (10^-8 DOGE): totals and large outputs exceed 2^53, so
 * the HttpClient must use `preciseIntegers` (ADR 0009) and they arrive as bigint.
 */
const Koinu = z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]);

const BalanceSchema = z.object({ balance: Koinu, n_tx: z.number().int().nonnegative() });

const TxRefSchema = z.object({
  tx_hash: z.string().regex(/^[0-9a-f]{64}$/),
  block_height: z.number().int().nonnegative(),
  /** -1 for an output paid to the address; otherwise the input that spent one of its coins. */
  tx_input_n: z.number().int(),
  /** The output paid to the address, -1 for an input. */
  tx_output_n: z.number().int(),
  value: Koinu,
  confirmed: z.iso.datetime({ offset: true }),
});
type TxRef = z.infer<typeof TxRefSchema>;
const PageSchema = z.object({ txrefs: z.array(TxRefSchema).default([]), hasMore: z.boolean().default(false) });

export interface BlockCypherOptions {
  /** Adapter id, e.g. `blockcypher`. */
  readonly id: string;
  /** Must be created with `preciseIntegers: true`. */
  readonly http: HttpClient;
  /** API base URL of the chain, e.g. https://api.blockcypher.com/v1/doge/main */
  readonly baseUrl: string;
  /** Share one memo between the balance and activity adapters. */
  readonly memo?: ScanMemo | undefined;
  readonly clock?: Clock | undefined;
}

function supported(wallet: WalletAddress, chain: ChainId): boolean {
  return chain === DOGECOIN_MAINNET && wallet.namespace === 'bip122' && isValidDogecoinAddress(wallet.address);
}

function dogeInfo(source: string, fetchedAt: Date): AssetInfo {
  return {
    assetId: DOGE,
    decimals: DOGE_DECIMALS,
    symbol: 'DOGE',
    name: 'Dogecoin',
    logoUrl: DOGE_LOGO,
    provenance: { source, fetchedAt },
  };
}

/**
 * Dogecoin through BlockCypher (ADR 0023): one address is one call. Extended keys (`dgub`) are not
 * read yet: scanning them costs dozens of calls and the free tier allows 100 an hour.
 */
abstract class BlockCypherAdapter {
  readonly id: string;
  protected readonly options: BlockCypherOptions;
  protected readonly clock: Clock;
  readonly #memo: ScanMemo;

  constructor(options: BlockCypherOptions) {
    this.id = options.id;
    this.options = options;
    this.clock = options.clock ?? systemClock;
    this.#memo = options.memo ?? new ScanMemo();
  }

  supportsChain(chain: ChainId): boolean {
    return chain === DOGECOIN_MAINNET;
  }

  protected scope(request: { wallet: WalletAddress; chains: readonly ChainId[] }): {
    read: boolean;
    failed: ChainFailure[];
  } {
    const failed = request.chains
      .filter((c) => !supported(request.wallet, c))
      .map((chainId) => ({ chainId, reason: `${this.id}: chain or wallet not supported` }));
    return { read: failed.length < request.chains.length, failed };
  }

  /** Confirmed balance and whether the address ever had a transaction. */
  protected usage(address: string): Promise<WalletUsage> {
    return this.#memo.get(address, this.clock.now(), async () => {
      const raw = await this.options.http.json({
        url: `${this.options.baseUrl}/addrs/${encodeURIComponent(address)}/balance`,
      });
      const parsed = BalanceSchema.safeParse(raw);
      if (!parsed.success) {
        throw new ProviderError(this.options.http.service, 'invalid-response', 'invalid address data');
      }
      return { sats: BigInt(parsed.data.balance), used: parsed.data.n_tx > 0, addressesChecked: 1 };
    });
  }
}

export class BlockCypherBalances extends BlockCypherAdapter implements BalanceProvider {
  async getBalances(request: BalanceRequest): Promise<BalanceReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { balances: [], assets: [], covered: [], failed };
    try {
      const usage = await this.usage(request.wallet.address);
      const fetchedAt = new Date(this.clock.now());
      const provenance = { source: this.id, fetchedAt };
      const held = usage.sats > 0n;
      return {
        balances: held
          ? [{ chainId: DOGECOIN_MAINNET, assetId: DOGE, amount: amount(usage.sats, DOGE_DECIMALS), provenance }]
          : [],
        assets: held ? [dogeInfo(this.id, fetchedAt)] : [],
        covered: [DOGECOIN_MAINNET],
        failed,
      };
    } catch (error) {
      return {
        balances: [],
        assets: [],
        covered: [],
        failed: [...failed, { chainId: DOGECOIN_MAINNET, reason: failureReason(error) }],
      };
    }
  }
}

/** A Dogecoin address is active once it has a confirmed transaction. */
export class BlockCypherActivity extends BlockCypherAdapter implements ChainActivityProvider {
  async getActivity(request: ActivityRequest): Promise<ActivityReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { active: [], checked: [], failed };
    try {
      const usage = await this.usage(request.wallet.address);
      return { active: usage.used ? [DOGECOIN_MAINNET] : [], checked: [DOGECOIN_MAINNET], failed };
    } catch (error) {
      return {
        active: [],
        checked: [],
        failed: [...failed, { chainId: DOGECOIN_MAINNET, reason: failureReason(error) }],
      };
    }
  }
}

/** Transaction references per page: fewer calls, and BlockCypher always ends a page at a whole block. */
const PAGE_SIZE = 500;
/** Older pages read per step. */
const BACKFILL_PAGES_PER_STEP = 4;
/** Pages of new transactions read per step at most (an hour of a very busy address). */
const MAX_CATCH_UP_PAGES = 4;
/** New transactions are looked for at most this often: the free tier allows 100 calls an hour. */
const CATCH_UP_INTERVAL_MS = 3_600_000;
/** Blocks read again when catching up (about ten minutes): a block replaced since is read anew. */
const REREAD_BLOCKS = 10;

export interface BlockCypherHistoryOptions extends BlockCypherOptions {
  /** Smaller in fixtures. */
  readonly pageSize?: number | undefined;
  readonly backfillPages?: number | undefined;
}

const StateSchema = z.object({
  v: z.literal(1),
  /** Height of the newest transaction read, null before the first one. */
  newest: z.number().int().nullable(),
  /** Height of the oldest transaction read: going back continues below it. */
  oldest: z.number().int().nullable(),
  done: z.boolean(),
  /** Last time new transactions were looked for (ms), null before the first time. */
  checkedAt: z.number().nullable(),
});
type SyncState = z.infer<typeof StateSchema>;

function parseState(raw: string | undefined): SyncState {
  const initial: SyncState = { v: 1, newest: null, oldest: null, done: false, checkedAt: null };
  if (raw === undefined) return initial;
  try {
    const parsed = StateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : initial;
  } catch {
    return initial;
  }
}

/**
 * What one Dogecoin transaction did to a single address, from the address's references to it:
 * outputs received minus coins spent. The fee is not in the references, so a payment's movement
 * includes it (the balance stays exact).
 */
export function dogecoinMovements(refs: readonly TxRef[], source: string): LedgerTransaction {
  const [first] = refs;
  if (!first) throw new Error('a transaction needs at least one reference');
  const delta = refs.reduce((total, r) => total + (r.tx_input_n < 0 ? BigInt(r.value) : -BigInt(r.value)), 0n);
  const movements = delta === 0n ? [] : [{ assetId: DOGE, delta }];
  return {
    chainId: DOGECOIN_MAINNET,
    hash: first.tx_hash,
    blockNumber: BigInt(first.block_height),
    timestamp: new Date(first.confirmed),
    status: 'success',
    movements,
    fee: null,
    feeAsset: DOGE,
    counterparty: null,
    kind: classifyTransaction('success', movements),
    complete: true,
    source,
  };
}

function lowest(refs: readonly TxRef[]): number | undefined {
  return refs.length === 0 ? undefined : Math.min(...refs.map((r) => r.block_height));
}

/**
 * Dogecoin history of one address from BlockCypher (ADR 0023): confirmed transaction references,
 * newest first, paged by block height. New ones at most once an hour, older ones a few pages a step.
 */
export class BlockCypherHistory implements HistoryProvider {
  readonly id: string;
  readonly #options: BlockCypherHistoryOptions;
  readonly #clock: Clock;

  constructor(options: BlockCypherHistoryOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === DOGECOIN_MAINNET;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    if (!supported(request.wallet, request.chain)) {
      throw new ProviderError(this.#options.http.service, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const address = request.wallet.address;
    const state = parseState(request.state);
    const refs: TxRef[] = [];
    const now = this.#clock.now();
    if (state.checkedAt === null || now - state.checkedAt >= CATCH_UP_INTERVAL_MS) {
      refs.push(...(await this.#catchUp(address, state)));
      state.checkedAt = now;
    }
    refs.push(...(await this.#backfill(address, state)));
    const byHash = Map.groupBy(refs, (r) => r.tx_hash);
    const known = await request.known([...byHash.keys()]);
    const transactions = [...byHash.entries()]
      .filter(([hash]) => !known.has(hash))
      .map(([, group]) => dogecoinMovements(dedupe(group), this.id));
    return {
      transactions,
      assets: transactions.length > 0 ? [dogeInfo(this.id, new Date(now))] : [],
      state: JSON.stringify(state),
      complete: state.done,
    };
  }

  /**
   * Transactions above the newest read (a few blocks back included), page after page. An address
   * seen for the first time gets its newest page only: the rest comes going back.
   */
  async #catchUp(address: string, state: SyncState): Promise<TxRef[]> {
    const first = state.newest === null;
    const after = first ? undefined : Math.max((state.newest ?? 0) - REREAD_BLOCKS, 0);
    const out: TxRef[] = [];
    let before: number | undefined;
    let more = false;
    for (let pages = 0; pages < (first ? 1 : MAX_CATCH_UP_PAGES); pages++) {
      const page = await this.#page(address, { after, before });
      out.push(...page.txrefs);
      before = lowest(page.txrefs);
      more = page.hasMore && before !== undefined;
      if (!more) break;
    }
    const oldest = lowest(out);
    if (oldest !== undefined) state.newest = Math.max(state.newest ?? 0, ...out.map((r) => r.block_height));
    if (first) {
      state.oldest = oldest ?? null;
      state.done = !more;
    }
    return out;
  }

  /** Older pages, below the oldest read, within the step's budget. */
  async #backfill(address: string, state: SyncState): Promise<TxRef[]> {
    const out: TxRef[] = [];
    for (
      let pages = 0;
      pages < (this.#options.backfillPages ?? BACKFILL_PAGES_PER_STEP) && !state.done && state.oldest !== null;
      pages++
    ) {
      const page = await this.#page(address, { before: state.oldest });
      out.push(...page.txrefs);
      const oldest = lowest(page.txrefs);
      if (oldest !== undefined) state.oldest = oldest;
      state.done = !page.hasMore || oldest === undefined;
    }
    return out;
  }

  async #page(address: string, range: { after?: number | undefined; before?: number | undefined }) {
    const params = new URLSearchParams({ limit: String(this.#options.pageSize ?? PAGE_SIZE) });
    if (range.after !== undefined) params.set('after', String(range.after));
    if (range.before !== undefined) params.set('before', String(range.before));
    const raw = await this.#options.http.json({
      url: `${this.#options.baseUrl}/addrs/${encodeURIComponent(address)}?${params.toString()}`,
    });
    const parsed = PageSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ProviderError(this.#options.http.service, 'invalid-response', 'address transactions');
    }
    return parsed.data;
  }
}

/** The same reference may come twice (catching up reads a few blocks again, pages may overlap). */
function dedupe(refs: readonly TxRef[]): TxRef[] {
  const seen = new Map<string, TxRef>();
  for (const r of refs) seen.set(r.tx_input_n < 0 ? `out:${String(r.tx_output_n)}` : `in:${String(r.tx_input_n)}`, r);
  return [...seen.values()];
}
