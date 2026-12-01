import {
  assetId,
  classifyTransaction,
  netMovements,
  parseUnits,
  type AssetId,
  type ChainId,
  type HistoryProvider,
  type HistoryRequest,
  type HistoryStep,
  type LedgerMovement,
  type LedgerTransaction,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { z } from 'zod';
import type { GrapheneNode } from './accounts.ts';
import { GRAPHENE_DECIMALS, VESTS_DECIMALS, type GrapheneChain } from './chains.ts';

/** Operations per call: the node's maximum. Votes and comments are most of them and are skipped. */
export const GRAPHENE_HISTORY_PAGE = 1000;
/** Pages read per step when catching up with new operations. */
const CATCH_UP_PAGES = 5;

/**
 * VESTS (Steem/Hive Power as the chain records it) as their own asset, NAI @@000000037: their value
 * in STEEM/HIVE changes slowly over time and the nodes only know today's ratio, so the history keeps
 * the exact VESTS (ADR 0017).
 */
export function vestsAsset(chain: GrapheneChain): AssetId {
  return assetId(chain.chainId, 'nai', '000000037');
}

const ASSET_TEXT = /^(\d+(?:\.\d+)?) ([A-Z]+)$/;

/** "1.000 STEEM" as a signed movement of the right asset; unknown symbols give nothing. */
function amount(chain: GrapheneChain, text: unknown, sign: 1n | -1n): LedgerMovement[] {
  const match = typeof text === 'string' ? ASSET_TEXT.exec(text) : null;
  if (!match) return [];
  const [, value = '0', symbol] = match;
  // Hive keeps the history from before the fork, sometimes printed with the old symbols.
  const native = symbol === chain.nativeSymbol || symbol === 'STEEM';
  const dollar = symbol === chain.dollarSymbol || symbol === 'SBD';
  if (symbol === 'VESTS') return [{ assetId: vestsAsset(chain), delta: sign * parseUnits(value, VESTS_DECIMALS).raw }];
  if (!native && !dollar) return [];
  const asset = native ? chain.native : chain.dollar;
  return [{ assetId: asset, delta: sign * parseUnits(value, GRAPHENE_DECIMALS).raw }];
}

type Data = Record<string, unknown>;

interface OpEffect {
  readonly movements: LedgerMovement[];
  readonly counterparty: string | null;
  /** The wallet signed the operation (it pays no fee on these chains, but it is its action). */
  readonly byOwner: boolean;
}

const NONE: OpEffect = { movements: [], counterparty: null, byOwner: false };
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Value moved between two accounts: out for the sender, in for the receiver, nothing to oneself. */
function between(chain: GrapheneChain, owner: string, from: string, to: string, value: unknown): OpEffect {
  if (from === to) return { movements: [], counterparty: null, byOwner: from === owner };
  if (from === owner) return { movements: amount(chain, value, -1n), counterparty: to, byOwner: true };
  if (to === owner) return { movements: amount(chain, value, 1n), counterparty: from, byOwner: false };
  return NONE;
}

type Rule = (chain: GrapheneChain, owner: string, data: Data) => OpEffect;

/**
 * What each operation does to the wallet's holdings (liquid + savings + power, and the dollar
 * token). Power up/down and savings to oneself are internal: the total does not change. Rewards
 * count when claimed (before that they are not part of the balance); witness rewards are VESTS
 * paid directly.
 */
const RULES: Readonly<Record<string, Rule>> = {
  transfer: (c, o, d) => between(c, o, str(d.from), str(d.to), d.amount),
  transfer_to_vesting: (c, o, d) => between(c, o, str(d.from), str(d.to) || str(d.from), d.amount),
  transfer_to_savings: (c, o, d) => between(c, o, str(d.from), str(d.to), d.amount),
  fill_transfer_from_savings: (c, o, d) => between(c, o, str(d.from), str(d.to), d.amount),
  fill_vesting_withdraw: (c, o, d) => between(c, o, str(d.from_account), str(d.to_account), d.deposited),
  claim_reward_balance: (c, o, d) =>
    str(d.account) === o
      ? {
          movements: [
            ...amount(c, d.reward_steem ?? d.reward_hive, 1n),
            ...amount(c, d.reward_sbd ?? d.reward_hbd, 1n),
            ...amount(c, d.reward_vests, 1n),
          ],
          counterparty: null,
          byOwner: true,
        }
      : NONE,
  producer_reward: (c, o, d) =>
    str(d.producer) === o ? { movements: amount(c, d.vesting_shares, 1n), counterparty: null, byOwner: false } : NONE,
  interest: (c, o, d) =>
    str(d.owner) === o ? { movements: amount(c, d.interest, 1n), counterparty: null, byOwner: false } : NONE,
  fill_convert_request: (c, o, d) =>
    str(d.owner) === o
      ? {
          movements: [...amount(c, d.amount_in, -1n), ...amount(c, d.amount_out, 1n)],
          counterparty: null,
          byOwner: false,
        }
      : NONE,
  fill_order: (c, o, d) => {
    if (str(d.current_owner) === o) {
      return {
        movements: [...amount(c, d.current_pays, -1n), ...amount(c, d.open_pays, 1n)],
        counterparty: str(d.open_owner),
        byOwner: false,
      };
    }
    if (str(d.open_owner) === o) {
      return {
        movements: [...amount(c, d.open_pays, -1n), ...amount(c, d.current_pays, 1n)],
        counterparty: str(d.current_owner),
        byOwner: false,
      };
    }
    return NONE;
  },
  account_create: (c, o, d) =>
    str(d.creator) === o
      ? { movements: amount(c, d.fee, -1n), counterparty: str(d.new_account_name), byOwner: true }
      : NONE,
  account_create_with_delegation: (c, o, d) =>
    str(d.creator) === o
      ? { movements: amount(c, d.fee, -1n), counterparty: str(d.new_account_name), byOwner: true }
      : NONE,
  proposal_pay: (c, o, d) =>
    str(d.receiver) === o ? { movements: amount(c, d.payment, 1n), counterparty: null, byOwner: false } : NONE,
};

export function operationEffect(chain: GrapheneChain, owner: string, type: string, data: Data): OpEffect {
  const rule = RULES[type];
  return rule ? rule(chain, owner, data) : NONE;
}

const HistoryItemSchema = z.tuple([
  z.number().int(),
  z.object({
    trx_id: z.string(),
    block: z.number().int(),
    timestamp: z.string(),
    op: z.tuple([z.string(), z.record(z.string(), z.unknown())]),
  }),
]);
const HistorySchema = z.array(HistoryItemSchema);
type HistoryItem = z.infer<typeof HistoryItemSchema>;

const VIRTUAL_TRX = /^0+$/;

/**
 * Operations that come many times a day (witness rewards every few minutes, rewards claimed by
 * auto-claim tools): one running total per day keeps the history readable.
 */
const DAILY_TOTALS: Readonly<Record<string, string>> = {
  producer_reward: 'witness-rewards-',
  claim_reward_balance: 'claimed-rewards-',
};

/** Hash prefixes of the daily totals: their movements are added up, step after step. */
export const DAILY_TOTAL_PREFIXES: readonly string[] = Object.values(DAILY_TOTALS);

function groupId(index: number, entry: HistoryItem[1]): string {
  const prefix = DAILY_TOTALS[entry.op[0]];
  if (prefix !== undefined) return `${prefix}${entry.timestamp.slice(0, 10)}`;
  return VIRTUAL_TRX.test(entry.trx_id) ? `virtual-${String(entry.block)}-${String(index)}` : entry.trx_id;
}

/** Operations of one transaction (virtual ones each on their own) as one ledger transaction. */
function toTransactions(
  chain: GrapheneChain,
  owner: string,
  items: readonly HistoryItem[],
  source: string,
): LedgerTransaction[] {
  const groups = new Map<string, { block: number; timestamp: string; effects: OpEffect[] }>();
  for (const [index, entry] of items) {
    const effect = operationEffect(chain, owner, entry.op[0], entry.op[1]);
    // Votes, comments, power up/down and savings to oneself do not change the holdings.
    if (effect.movements.length === 0) continue;
    const id = groupId(index, entry);
    const group = groups.get(id) ?? { block: entry.block, timestamp: entry.timestamp, effects: [] };
    // The day's total carries the latest reward's block and time.
    if (entry.timestamp > group.timestamp) Object.assign(group, { block: entry.block, timestamp: entry.timestamp });
    group.effects.push(effect);
    groups.set(id, group);
  }
  return [...groups].map(([hash, group]) => {
    const movements = netMovements(group.effects.flatMap((e) => e.movements));
    const byOwner = group.effects.some((e) => e.byOwner);
    return {
      chainId: chain.chainId,
      hash,
      blockNumber: BigInt(group.block),
      timestamp: new Date(`${group.timestamp}Z`),
      status: 'success' as const,
      movements,
      // No fees on these chains: 0 marks an action of the wallet, null one of someone else.
      fee: byOwner ? 0n : null,
      feeAsset: chain.native,
      counterparty: group.effects.find((e) => e.counterparty)?.counterparty ?? null,
      kind: classifyTransaction('success', movements),
      complete: true,
      source,
      accumulate: DAILY_TOTAL_PREFIXES.some((prefix) => hash.startsWith(prefix)),
    };
  });
}

const StateSchema = z.object({
  v: z.literal(1),
  newest: z.number().int().nullable(),
  oldest: z.number().int().nullable(),
  done: z.boolean(),
});
type SyncState = z.infer<typeof StateSchema>;

function parseState(raw: string | undefined): SyncState | undefined {
  if (raw === undefined) return undefined;
  try {
    const parsed = StateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export interface GrapheneHistoryOptions {
  readonly id: string;
  readonly chain: GrapheneChain;
  /** Tried in order: the first node that answers serves the call. */
  readonly nodes: readonly GrapheneNode[];
  /** Operations per call; smaller in fixtures. */
  readonly pageSize?: number | undefined;
}

/**
 * Steem/Hive history from the account history of the nodes (ADR 0017): exact amounts, no fees.
 * Each step catches up with new operations, then reads one more page backwards.
 */
export class GrapheneHistory implements HistoryProvider {
  readonly id: string;
  readonly #options: GrapheneHistoryOptions;

  constructor(options: GrapheneHistoryOptions) {
    this.id = options.id;
    this.#options = options;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === this.#options.chain.chainId;
  }

  async syncStep(request: HistoryRequest): Promise<HistoryStep> {
    const { chain } = this.#options;
    if (request.chain !== chain.chainId || request.wallet.namespace !== chain.family) {
      throw new ProviderError(this.id, 'rejected', `${this.id}: chain or wallet not supported`);
    }
    const owner = request.wallet.address;
    const state = parseState(request.state) ?? { v: 1 as const, newest: null, oldest: null, done: false };
    const items: HistoryItem[] = [];
    let { newest, oldest, done } = state;
    const latest = await this.#page(owner, -1, this.#size());
    const top = latest.at(-1)?.[0] ?? -1;
    if (newest === null) {
      items.push(...latest);
      newest = top;
      oldest = latest[0]?.[0] ?? 0;
      done = oldest === 0;
    } else if (top > newest) {
      items.push(...(await this.#catchUp(owner, newest, latest)));
      newest = top;
    }
    if (!done && oldest !== null) {
      const start = oldest - 1;
      const page = await this.#page(owner, start, Math.min(this.#size(), start + 1));
      items.push(...page);
      oldest = page[0]?.[0] ?? 0;
      done = oldest === 0;
    }
    const transactions = toTransactions(chain, owner, items, this.id);
    const known = await request.known(transactions.map((t) => t.hash));
    return {
      // Running totals are added to, never skipped: each step brings new rewards of the day.
      transactions: transactions.filter((t) => t.accumulate === true || !known.has(t.hash)),
      assets: [
        {
          assetId: vestsAsset(chain),
          symbol: 'VESTS',
          name: `${chain.name} Power (VESTS)`,
          decimals: VESTS_DECIMALS,
          spam: false,
          provenance: { source: this.id, fetchedAt: new Date() },
        },
      ],
      state: JSON.stringify({ v: 1, newest, oldest, done }),
      complete: done,
    };
  }

  #size(): number {
    return this.#options.pageSize ?? Math.min(GRAPHENE_HISTORY_PAGE, this.#options.chain.historyPageLimit);
  }

  /** Operations after `newest`: the latest page, then older pages until `newest` is reached. */
  async #catchUp(owner: string, newest: number, latest: readonly HistoryItem[]): Promise<HistoryItem[]> {
    const out = latest.filter(([index]) => index > newest);
    let lowest = latest[0]?.[0] ?? newest;
    for (let page = 1; page < CATCH_UP_PAGES && lowest > newest + 1; page++) {
      const start = lowest - 1;
      const older = await this.#page(owner, start, Math.min(this.#size(), start + 1));
      out.unshift(...older.filter(([index]) => index > newest));
      lowest = older[0]?.[0] ?? newest;
    }
    return out;
  }

  async #page(owner: string, start: number, limit: number): Promise<HistoryItem[]> {
    let failure: unknown = new Error(`${this.id}: no node configured`);
    for (const node of this.#options.nodes) {
      try {
        const raw = await node.call('condenser_api.get_account_history', [owner, start, limit]);
        const parsed = HistorySchema.safeParse(raw);
        if (!parsed.success) throw new ProviderError(node.service, 'invalid-response', 'account history');
        return parsed.data;
      } catch (error) {
        failure = error;
      }
    }
    throw failure;
  }
}
