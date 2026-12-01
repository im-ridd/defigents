import {
  amount,
  type Amount,
  type Position,
  type PositionEntry,
  type PositionLine,
  type PositionProvider,
  type PositionReport,
} from '@defigents/core';
import type {
  ActivityReport,
  ActivityRequest,
  Balance,
  BalanceProvider,
  BalanceReport,
  BalanceRequest,
  ChainActivityProvider,
  ChainFailure,
  ChainId,
  Provenance,
} from '@defigents/core';
import { failureReason, ProviderError, systemClock, type Clock } from '@defigents/providers';
import { parseAsset, toHoldings, type GrapheneNode } from './accounts.ts';
import { z } from 'zod';
import { GRAPHENE_DECIMALS, VESTS_DECIMALS, type GrapheneChain } from './chains.ts';

export interface GrapheneOptions {
  /** Adapter id, e.g. `steem-nodes`. */
  readonly id: string;
  readonly chain: GrapheneChain;
  /** In order of preference: the user's own node first, then public nodes. */
  readonly nodes: readonly GrapheneNode[];
  readonly clock?: Clock | undefined;
}

/** Account fields that two nodes must agree on (independent of the block they read the globals at). */
function agreementKey(chain: GrapheneChain, account: Record<string, unknown>): string {
  const { fields } = chain;
  const keys = [
    'balance',
    'savings_balance',
    'vesting_shares',
    'reward_vesting_balance',
    fields.dollar,
    fields.savingsDollar,
    fields.rewardNative,
    fields.rewardDollar,
  ];
  return keys.map((k) => JSON.stringify(account[k] ?? null)).join('|');
}

interface Reading {
  readonly node: GrapheneNode;
  readonly account: Record<string, unknown> | undefined;
}

abstract class GrapheneAdapter {
  readonly id: string;
  protected readonly options: GrapheneOptions;
  protected readonly clock: Clock;

  constructor(options: GrapheneOptions) {
    if (options.nodes.length === 0) throw new Error(`${options.id}: no node configured`);
    this.id = options.id;
    this.options = options;
    this.clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === this.options.chain.chainId;
  }

  protected scope(request: { wallet: { namespace: string }; chains: readonly ChainId[] }): {
    read: boolean;
    failed: ChainFailure[];
  } {
    const own = this.options.chain;
    const failed = request.chains
      .filter((c) => c !== own.chainId || request.wallet.namespace !== own.family)
      .map((chainId) => ({ chainId, reason: `${this.id}: chain or account not supported` }));
    return { read: failed.length < request.chains.length, failed };
  }

  /**
   * Reads the account from the first two nodes that answer and checks they agree (ADR 0005:
   * "concordanza tra nodi"). One answering node is enough; two disagreeing nodes are a failure,
   * so the previous snapshot stays valid instead of a wrong one being stored.
   */
  protected async readAgreed(name: string): Promise<Reading> {
    const readings: Reading[] = [];
    const errors: Error[] = [];
    for (const node of this.options.nodes) {
      if (readings.length === 2) break;
      try {
        readings.push({ node, account: await node.account(name) });
      } catch (error) {
        errors.push(error instanceof Error ? error : new ProviderError(node.service, 'transient', 'errore del nodo'));
      }
    }
    const [first, second] = readings;
    if (!first) throw errors[0] ?? new ProviderError(this.id, 'transient', 'no node answered');
    if (second && !this.#agree(first, second)) {
      throw new ProviderError(this.id, 'rejected', 'the nodes disagree on the balance');
    }
    return first;
  }

  #agree(a: Reading, b: Reading): boolean {
    if (!a.account || !b.account) return a.account === b.account;
    return agreementKey(this.options.chain, a.account) === agreementKey(this.options.chain, b.account);
  }
}

/** STEEM/HIVE and SBD/HBD (liquid + savings) and the power in VESTS of an account. */
export class GrapheneBalances extends GrapheneAdapter implements BalanceProvider {
  async getBalances(request: BalanceRequest): Promise<BalanceReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { balances: [], assets: [], covered: [], failed };
    const chain = this.options.chain;
    try {
      const balances = await this.#read(request.wallet.address);
      const provenance: Provenance = { source: this.id, fetchedAt: new Date(this.clock.now()) };
      const assets = [
        {
          assetId: chain.native,
          decimals: 3,
          symbol: chain.nativeSymbol,
          name: chain.name,
          logoUrl: chain.logos.native,
          provenance,
        },
        { assetId: chain.dollar, decimals: 3, symbol: chain.dollarSymbol, logoUrl: chain.logos.dollar, provenance },
        {
          assetId: chain.power,
          decimals: VESTS_DECIMALS,
          symbol: 'VESTS',
          name: chain.powerName,
          logoUrl: chain.logos.native,
          provenance,
        },
      ].filter((a) => balances.some((b) => b.assetId === a.assetId));
      return { balances, assets, covered: [chain.chainId], failed };
    } catch (error) {
      return {
        balances: [],
        assets: [],
        covered: [],
        failed: [...failed, { chainId: chain.chainId, reason: failureReason(error) }],
      };
    }
  }

  async #read(name: string): Promise<Balance[]> {
    const chain = this.options.chain;
    const reading = await this.readAgreed(name);
    if (!reading.account) return [];
    const holdings = toHoldings(chain, reading.account);
    const provenance: Provenance = { source: this.id, fetchedAt: new Date(this.clock.now()) };
    const balances: Balance[] = [];
    if (holdings.native.raw > 0n) {
      balances.push({ chainId: chain.chainId, assetId: chain.native, amount: holdings.native, provenance });
    }
    if (holdings.dollar.raw > 0n) {
      balances.push({ chainId: chain.chainId, assetId: chain.dollar, amount: holdings.dollar, provenance });
    }
    if (holdings.power.raw > 0n) {
      balances.push({ chainId: chain.chainId, assetId: chain.power, amount: holdings.power, provenance });
    }
    return balances;
  }
}

/** A Steem/Hive account is active on its chain when it exists. */
export class GrapheneActivity extends GrapheneAdapter implements ChainActivityProvider {
  async getActivity(request: ActivityRequest): Promise<ActivityReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { active: [], checked: [], failed };
    const chain = this.options.chain.chainId;
    try {
      const reading = await this.readAgreed(request.wallet.address);
      return { active: reading.account ? [chain] : [], checked: [chain], failed };
    } catch (error) {
      return { active: [], checked: [], failed: [...failed, { chainId: chain, reason: failureReason(error) }] };
    }
  }
}

const byAmountDesc = (a: bigint, b: bigint): number => {
  if (a === b) return 0;
  return a > b ? -1 : 1;
};

const DelegationsSchema = z.array(z.object({ delegatee: z.string(), vesting_shares: z.string() }));
/** Delegations per call: the nodes return at most this many, the next page starts at the last delegatee. */
const DELEGATIONS_PAGE = 1000;

/** A "12.345 STEEM" / "1.000000 VESTS" field as an exact amount; missing or malformed counts as zero. */
function field(chain: GrapheneChain, account: Record<string, unknown>, name: string, symbol: string): Amount {
  const decimals = symbol === 'VESTS' ? VESTS_DECIMALS : GRAPHENE_DECIMALS;
  try {
    return parseAsset(account[name], symbol, decimals);
  } catch {
    return amount(0n, decimals);
  }
}

/**
 * Steem/Hive Power as a staking position (Fase 3, block 3a): own VESTS, those delegated to others
 * (with the list of accounts), those received, a power down in progress and rewards not claimed
 * yet. Amounts in VESTS, exact; the API shows them in SP/HP.
 */
export class GraphenePositions extends GrapheneAdapter implements PositionProvider {
  async getPositions(request: BalanceRequest): Promise<PositionReport> {
    const { read, failed } = this.scope(request);
    const chain = this.options.chain;
    if (!read) return { positions: [], covered: [], failed };
    try {
      const reading = await this.readAgreed(request.wallet.address);
      if (!reading.account) return { positions: [], covered: [chain.chainId], failed };
      const entries = await this.#delegations(reading.node, request.wallet.address);
      return { positions: [this.#power(reading.account, entries)], covered: [chain.chainId], failed };
    } catch (error) {
      return {
        positions: [],
        covered: [],
        failed: [...failed, { chainId: chain.chainId, reason: failureReason(error) }],
      };
    }
  }

  #power(account: Record<string, unknown>, entries: PositionEntry[]): Position {
    const chain = this.options.chain;
    const vests = (name: string): Amount => field(chain, account, name, 'VESTS');
    const lines: PositionLine[] = [
      { role: 'staked', assetId: chain.power, amount: vests('vesting_shares') },
      { role: 'delegated-out', assetId: chain.power, amount: vests('delegated_vesting_shares') },
      { role: 'delegated-in', assetId: chain.power, amount: vests('received_vesting_shares') },
      { role: 'unclaimed', assetId: chain.power, amount: vests('reward_vesting_balance') },
      {
        role: 'unclaimed',
        assetId: chain.native,
        amount: field(chain, account, chain.fields.rewardNative, chain.nativeSymbol),
      },
      {
        role: 'unclaimed',
        assetId: chain.dollar,
        amount: field(chain, account, chain.fields.rewardDollar, chain.dollarSymbol),
      },
    ];
    const rate = vests('vesting_withdraw_rate');
    const at =
      typeof account.next_vesting_withdrawal === 'string' ? new Date(`${account.next_vesting_withdrawal}Z`) : null;
    // A power down in progress: a weekly rate and a date before the chain's "never" (1969/1970).
    const powerDown = rate.raw > 0n && at !== null && at.getUTCFullYear() > 2000;
    return {
      chainId: chain.chainId,
      key: 'power',
      kind: 'staking',
      protocol: `${chain.family}-power`,
      label: chain.powerName,
      lines: lines.filter((l) => l.role === 'staked' || l.amount.raw > 0n),
      entries,
      next: powerDown ? { at, assetId: chain.power, amount: rate } : undefined,
    };
  }

  /** Accounts the power is delegated to, largest first. */
  async #delegations(node: GrapheneNode, name: string): Promise<PositionEntry[]> {
    const chain = this.options.chain;
    const out: PositionEntry[] = [];
    let from = '';
    for (;;) {
      const raw = await node.call('condenser_api.get_vesting_delegations', [name, from, DELEGATIONS_PAGE]);
      const parsed = DelegationsSchema.safeParse(raw);
      if (!parsed.success) throw new ProviderError(node.service, 'invalid-response', 'vesting delegations');
      // Pages after the first start with the last delegatee of the previous one.
      const page = from === '' ? parsed.data : parsed.data.slice(1);
      for (const d of page) {
        out.push({
          name: d.delegatee,
          assetId: chain.power,
          amount: parseAsset(d.vesting_shares, 'VESTS', VESTS_DECIMALS),
        });
      }
      const last = parsed.data.at(-1)?.delegatee;
      if (parsed.data.length < DELEGATIONS_PAGE || last === undefined) break;
      from = last;
    }
    return out.toSorted((a, b) => byAmountDesc(a.amount.raw, b.amount.raw));
  }
}
