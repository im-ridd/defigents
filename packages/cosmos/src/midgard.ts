import {
  classifyTransaction,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerKind,
  type LedgerTransaction,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { cosmosChainOf } from './address.ts';
import { coinInfo } from './adapters.ts';
import { THORCHAIN } from './chain.ts';
import { transfersOf } from './history.ts';
import type { CosmosLcd } from './lcd.ts';

/** THORChain's own coin in Midgard's asset notation. */
const RUNE = 'THOR.RUNE';

const Integer = z.string().regex(/^\d+$/);
const Coins = z.array(z.object({ asset: z.string(), amount: Integer }));
const Leg = z.object({ address: z.string(), coins: Coins, txID: z.string() });
const ActionSchema = z.object({
  type: z.string(),
  status: z.string(),
  /** Nanoseconds since the epoch. */
  date: Integer,
  height: Integer,
  in: z.array(Leg),
  out: z.array(Leg),
  metadata: z
    .object({ send: z.object({ networkFees: Coins.nullish() }).nullish() })
    .loose()
    .nullish(),
});
export type MidgardAction = z.infer<typeof ActionSchema>;
const ActionsSchema = z.object({
  actions: z.array(ActionSchema),
  meta: z.object({ nextPageToken: z.string().nullish() }).nullish(),
});

/** Actions per Midgard page (its maximum). */
const PAGE_SIZE = 50;

export interface MidgardPage {
  readonly actions: MidgardAction[];
  /** Token of the next (older) page, absent at the end. */
  readonly next: string | undefined;
}

/** Midgard, THORChain's indexer (ADR 0024): every action of an address, newest first. */
export class MidgardApi {
  readonly http: HttpClient;
  readonly #baseUrl: string;

  constructor(http: HttpClient, baseUrl: string) {
    this.http = http;
    this.#baseUrl = baseUrl;
  }

  async actions(
    address: string,
    from: { next?: string | undefined; fromHeight?: number | undefined },
  ): Promise<MidgardPage> {
    const params = new URLSearchParams({ address, limit: String(PAGE_SIZE) });
    if (from.next !== undefined) params.set('nextPageToken', from.next);
    if (from.fromHeight !== undefined) params.set('fromHeight', String(from.fromHeight));
    const raw = await this.http.json({ url: `${this.#baseUrl}/v2/actions?${params.toString()}` });
    const parsed = ActionsSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.http.service, 'invalid-response', 'actions');
    const next = parsed.data.meta?.nextPageToken ?? undefined;
    return {
      actions: parsed.data.actions,
      next: parsed.data.actions.length < PAGE_SIZE || next === '' ? undefined : next,
    };
  }
}

const runeOf = (legs: readonly z.infer<typeof Leg>[], address: string): bigint =>
  legs
    .filter((l) => l.address === address)
    .flatMap((l) => l.coins)
    .filter((c) => c.asset === RUNE)
    .reduce((total, c) => total + BigInt(c.amount), 0n);

/** RUNE moved into the bond (or back): still the wallet's, counted in its balance (ADR 0024). */
const BONDING = new Set(['bond', 'unbond']);
/** Coins put into or taken out of a pool: the wallet's position, not its balance. */
const POOLS = new Set(['addLiquidity', 'withdraw', 'runePoolDeposit', 'runePoolWithdraw']);

/** The transaction the wallet sent for this action, if it sent one (its fee is the wallet's). */
export function sentBy(action: MidgardAction, address: string): string | undefined {
  return action.in.find((l) => l.address === address && l.txID !== '')?.txID;
}

/** The action's transaction: the one the wallet sent, otherwise the inbound one (another chain's). */
export function actionHash(action: MidgardAction, address: string): string {
  return sentBy(action, address) ?? action.in[0]?.txID ?? action.out[0]?.txID ?? `${action.height}-${action.type}`;
}

function kindOf(action: MidgardAction, movements: LedgerTransaction['movements']): LedgerKind {
  if (action.type === 'failed' || action.status === 'failed') return 'failed';
  if (BONDING.has(action.type)) return 'stake';
  if (action.type === 'swap' && movements.length > 0) return 'swap';
  if (POOLS.has(action.type) && movements.length > 0) return 'contract';
  return classifyTransaction('success', movements);
}

function counterpartyOf(action: MidgardAction, address: string, delta: bigint): string | null {
  const legs = delta < 0n ? action.out : action.in;
  return legs.find((l) => l.address !== address && l.address !== '')?.address ?? null;
}

/**
 * What one Midgard action did to the wallet's RUNE (ADR 0024): received minus sent. Bonding moves
 * nothing (the bond is in the balance); a swap of RUNE for a coin of another chain is a swap with
 * one leg here (the other is on that chain). The fee: a send carries it; for any other action the
 * wallet sent, the node's record of its transaction gives it (`fee`), when the node still keeps it.
 */
export function midgardMovements(
  action: MidgardAction,
  address: string,
  fee: { known: bigint | null } | undefined,
  source: string,
): LedgerTransaction {
  const failed = action.type === 'failed' || action.status === 'failed';
  const delta = failed || BONDING.has(action.type) ? 0n : runeOf(action.out, address) - runeOf(action.in, address);
  const movements = delta === 0n ? [] : [{ assetId: THORCHAIN.native, delta }];
  const sent = sentBy(action, address);
  const sendFee = action.metadata?.send?.networkFees?.find((c) => c.asset === RUNE)?.amount;
  let paid: bigint | null = null;
  if (sent !== undefined && sendFee !== undefined) paid = BigInt(sendFee);
  else if (sent !== undefined) paid = fee?.known ?? null;
  return {
    chainId: THORCHAIN.chainId,
    hash: actionHash(action, address),
    blockNumber: BigInt(action.height),
    timestamp: new Date(Number(BigInt(action.date) / 1_000_000n)),
    status: failed ? 'failed' : 'success',
    movements,
    fee: paid,
    feeAsset: THORCHAIN.native,
    counterparty: counterpartyOf(action, address, delta),
    kind: kindOf(action, movements),
    // A fee the node no longer keeps is missing from the RUNE explained.
    complete: sent === undefined || sendFee !== undefined || (fee?.known ?? null) !== null,
    source,
  };
}

/** Several actions of one transaction (a swap and its refund) are one movement of the wallet. */
function merge(transactions: readonly LedgerTransaction[]): LedgerTransaction[] {
  const byHash = new Map<string, LedgerTransaction>();
  for (const tx of transactions) {
    const known = byHash.get(tx.hash);
    if (!known) {
      byHash.set(tx.hash, tx);
      continue;
    }
    const delta = [...known.movements, ...tx.movements].reduce((total, m) => total + m.delta, 0n);
    const movements = delta === 0n ? [] : [{ assetId: THORCHAIN.native, delta }];
    byHash.set(tx.hash, { ...known, movements, fee: known.fee ?? tx.fee, complete: known.complete && tx.complete });
  }
  return [...byHash.values()];
}

/** Older pages per step. */
const BACKFILL_PAGES_PER_STEP = 2;
/** Pages of new actions per step at most. */
const MAX_CATCH_UP_PAGES = 4;
const CATCH_UP_INTERVAL_MS = 3_600_000;
/** The node keeps about a month of transactions: older fees are not asked. */
const FEE_LOOKUP_MS = 45 * 86_400_000;

const StateSchema = z.object({
  v: z.literal(1),
  /** Highest block read. */
  newest: z.number().int().nullable(),
  checkedAt: z.number().nullable(),
  /** Token of the next older page; null before the first. */
  next: z.string().nullable(),
  done: z.boolean(),
});
type SyncState = z.infer<typeof StateSchema>;

function parseState(raw: string | undefined): SyncState {
  const initial: SyncState = { v: 1, newest: null, checkedAt: null, next: null, done: false };
  if (raw === undefined) return initial;
  try {
    const parsed = StateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : initial;
  } catch {
    return initial;
  }
}

export interface ThorchainHistoryOptions {
  readonly id: string;
  readonly midgard: MidgardApi;
  /** THORChain's node: the fees of the wallet's recent deposits. */
  readonly lcd: CosmosLcd;
  readonly clock?: Clock | undefined;
  readonly backfillPages?: number | undefined;
}

/**
 * History of a THORChain wallet from Midgard (ADR 0024): its actions newest first, then older pages
 * a few at a time down to the first; new ones once an hour.
 */
export class ThorchainHistory implements HistoryProvider {
  readonly id: string;
  readonly #options: ThorchainHistoryOptions;
  readonly #clock: Clock;

  constructor(options: ThorchainHistoryOptions) {
    this.id = options.id;
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === THORCHAIN.chainId;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    const address = request.wallet.address;
    if (
      request.chain !== THORCHAIN.chainId ||
      request.wallet.namespace !== 'cosmos' ||
      cosmosChainOf(address)?.chainId !== THORCHAIN.chainId
    ) {
      throw new ProviderError(
        this.#options.midgard.http.service,
        'rejected',
        `${this.id}: chain or wallet not supported`,
      );
    }
    const state = parseState(request.state);
    const now = this.#clock.now();
    const read: MidgardAction[] = [];
    const due = state.checkedAt === null || now - state.checkedAt >= CATCH_UP_INTERVAL_MS;
    if (state.checkedAt !== null && due) read.push(...(await this.#catchUp(address, state.newest ?? 0)));
    if (due) state.checkedAt = now;
    read.push(...(await this.#back(address, state)));
    // New pages and older ones can overlap: each action once.
    const found = [...new Map(read.map((a) => [`${actionHash(a, address)}|${a.type}|${a.height}`, a])).values()];
    const heights = found.map((a) => Number(a.height));
    if (heights.length > 0) state.newest = Math.max(state.newest ?? 0, ...heights);
    const known = await request.known([...new Set(found.map((a) => actionHash(a, address)))]);
    const fresh = found.filter((a) => !known.has(actionHash(a, address)));
    const transactions: LedgerTransaction[] = [];
    for (const action of fresh) {
      transactions.push(midgardMovements(action, address, await this.#fee(action, address, now), this.id));
    }
    const merged = merge(transactions);
    return {
      transactions: merged,
      assets: merged.length > 0 ? [coinInfo(THORCHAIN, this.id, new Date(now))] : [],
      state: JSON.stringify(state),
      complete: state.done,
    };
  }

  /** Going back from the newest, a few pages per step. */
  async #back(address: string, state: SyncState): Promise<MidgardAction[]> {
    const out: MidgardAction[] = [];
    const pages = this.#options.backfillPages ?? BACKFILL_PAGES_PER_STEP;
    for (let i = 0; i < pages && !state.done; i++) {
      const page = await this.#options.midgard.actions(address, { next: state.next ?? undefined });
      out.push(...page.actions);
      state.next = page.next ?? null;
      state.done = page.next === undefined;
    }
    return out;
  }

  /** Actions from the newest block read on (that block again: the stored ones are skipped). */
  async #catchUp(address: string, newest: number): Promise<MidgardAction[]> {
    const out: MidgardAction[] = [];
    let next: string | undefined;
    for (let page = 0; page < MAX_CATCH_UP_PAGES; page++) {
      const read = await this.#options.midgard.actions(address, { fromHeight: newest, next });
      out.push(...read.actions);
      next = read.next;
      if (next === undefined) break;
    }
    return out;
  }

  /**
   * The fee of a recent action the wallet sent (other than a send, which carries it): what the
   * wallet paid before the messages ran, from the node's record. Unknown once the node dropped it.
   */
  async #fee(action: MidgardAction, address: string, now: number): Promise<{ known: bigint | null } | undefined> {
    const sent = sentBy(action, address);
    if (sent === undefined || action.metadata?.send) return undefined;
    if (now - Number(BigInt(action.date) / 1_000_000n) > FEE_LOOKUP_MS) return { known: null };
    const tx = await this.#options.lcd.getTx(sent);
    if (tx === undefined) return { known: null };
    const fee = transfersOf(tx, THORCHAIN.denom)
      .filter((t) => !t.message && t.sender === address)
      .reduce((total, t) => total + t.amount, 0n);
    return { known: fee };
  }
}
