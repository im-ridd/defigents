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
import { toHoldings, type GrapheneNode } from './accounts.ts';
import { VESTS_DECIMALS, type GrapheneChain } from './chains.ts';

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
