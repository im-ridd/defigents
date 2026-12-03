import {
  amount,
  type ActivityReport,
  type ActivityRequest,
  type AssetInfo,
  type BalanceProvider,
  type BalanceReport,
  type BalanceRequest,
  type ChainActivityProvider,
  type ChainFailure,
  type ChainId,
  type Position,
  type PositionLine,
  type PositionProvider,
  type PositionReport,
  type WalletAddress,
} from '@defigents/core';
import { failureReason, systemClock, type Clock } from '@defigents/providers';
import { cosmosChainOf } from './address.ts';
import type { CosmosChain } from './chain.ts';
import type { CosmosLcd, Delegation } from './lcd.ts';
import type { BondReader } from './thorchain.ts';

export interface CosmosAdapterOptions {
  /** Adapter id, e.g. `cosmoshub-polkachu`: one adapter per chain and endpoint. */
  readonly id: string;
  readonly lcd: CosmosLcd;
  /** Coins bonded outside the staking module (THORChain nodes). */
  readonly bonds?: BondReader | undefined;
  readonly clock?: Clock | undefined;
}

const sum = (items: readonly { amount: bigint }[]): bigint => items.reduce((t, i) => t + i.amount, 0n);

export function coinInfo(chain: CosmosChain, source: string, fetchedAt: Date): AssetInfo {
  return {
    assetId: chain.native,
    decimals: chain.decimals,
    symbol: chain.symbol,
    name: chain.coinName,
    logoUrl: chain.logoUrl,
    provenance: { source, fetchedAt },
  };
}

/** Shared by the adapters: one chain, read through one LCD endpoint, for addresses of that chain. */
abstract class CosmosAdapter {
  readonly id: string;
  protected readonly lcd: CosmosLcd;
  protected readonly chain: CosmosChain;
  protected readonly clock: Clock;
  protected readonly bonds: BondReader | undefined;

  constructor(options: CosmosAdapterOptions) {
    this.id = options.id;
    this.lcd = options.lcd;
    this.bonds = options.bonds;
    this.chain = options.lcd.chain;
    this.clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === this.chain.chainId;
  }

  protected scope(request: { wallet: WalletAddress; chains: readonly ChainId[] }): {
    read: boolean;
    failed: ChainFailure[];
  } {
    const mine =
      request.wallet.namespace === 'cosmos' && cosmosChainOf(request.wallet.address)?.chainId === this.chain.chainId;
    const failed = request.chains
      .filter((c) => !mine || c !== this.chain.chainId)
      .map((chainId) => ({ chainId, reason: `${this.id}: chain or wallet not supported` }));
    return { read: failed.length < request.chains.length, failed };
  }

  protected failure(error: unknown): ChainFailure {
    return { chainId: this.chain.chainId, reason: failureReason(error) };
  }
}

/**
 * The chain's coin held by the address (ADR 0024): free, delegated to validators, unbonding and
 * bonded to THORChain nodes.
 * Rewards not claimed yet are left out (they are in the staking position) until claimed: the
 * history then explains every change of the total.
 */
export class CosmosBalances extends CosmosAdapter implements BalanceProvider {
  async getBalances(request: BalanceRequest): Promise<BalanceReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { balances: [], assets: [], covered: [], failed };
    try {
      const address = request.wallet.address;
      let total = await this.lcd.liquid(address);
      if (this.chain.staking) {
        total += sum(await this.lcd.delegations(address)) + sum(await this.lcd.unbondings(address));
      }
      if (this.bonds) total += sum(await this.bonds.bondsOf(address));
      const fetchedAt = new Date(this.clock.now());
      const held = total > 0n;
      return {
        balances: held
          ? [
              {
                chainId: this.chain.chainId,
                assetId: this.chain.native,
                amount: amount(total, this.chain.decimals),
                provenance: { source: this.id, fetchedAt },
              },
            ]
          : [],
        assets: held ? [coinInfo(this.chain, this.id, fetchedAt)] : [],
        covered: [this.chain.chainId],
        failed,
      };
    } catch (error) {
      return { balances: [], assets: [], covered: [], failed: [...failed, this.failure(error)] };
    }
  }
}

/** An address is active once it has an account on the chain (it received coins at least once). */
export class CosmosActivity extends CosmosAdapter implements ChainActivityProvider {
  async getActivity(request: ActivityRequest): Promise<ActivityReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { active: [], checked: [], failed };
    try {
      const used = await this.lcd.hasAccount(request.wallet.address);
      return { active: used ? [this.chain.chainId] : [], checked: [this.chain.chainId], failed };
    } catch (error) {
      return { active: [], checked: [], failed: [...failed, this.failure(error)] };
    }
  }
}

/**
 * Staking with validators as an Earn position (ADR 0024): delegated coins with the validators'
 * names, rewards to claim, unbonding coins and when the first of them is free again.
 */
export class CosmosPositions extends CosmosAdapter implements PositionProvider {
  async getPositions(request: BalanceRequest): Promise<PositionReport> {
    const { read, failed } = this.scope(request);
    if (!read) return { positions: [], covered: [], failed };
    try {
      const address = request.wallet.address;
      const staking = this.chain.staking ? await this.#staking(address) : undefined;
      const bonded = this.bonds ? this.#bond(await this.bonds.bondsOf(address)) : undefined;
      const positions = [staking, bonded].filter((p) => p !== undefined);
      return { positions, covered: [this.chain.chainId], failed };
    } catch (error) {
      return { positions: [], covered: [], failed: [...failed, this.failure(error)] };
    }
  }

  #entries(items: readonly Delegation[], names: ReadonlyMap<string, string>): Position['entries'] {
    const { native, decimals } = this.chain;
    return items
      .toSorted((a, b) => (b.amount > a.amount ? 1 : -1))
      .map((d) => ({
        name: names.get(d.validator) ?? d.validator,
        assetId: native,
        amount: amount(d.amount, decimals),
      }));
  }

  /** RUNE bonded to THORChain nodes, the nodes as counterparties. */
  #bond(bonds: readonly Delegation[]): Position | undefined {
    if (bonds.length === 0) return undefined;
    const { native, decimals } = this.chain;
    return {
      chainId: this.chain.chainId,
      key: 'bond',
      kind: 'staking',
      protocol: `${this.chain.prefix}-bond`,
      label: `${this.chain.symbol} bonded to nodes`,
      lines: [{ role: 'staked', assetId: native, amount: amount(sum(bonds), decimals) }],
      entries: this.#entries(bonds, new Map()),
    };
  }

  async #staking(address: string): Promise<Position | undefined> {
    const delegations = await this.lcd.delegations(address);
    const unbondings = await this.lcd.unbondings(address);
    if (delegations.length === 0 && unbondings.length === 0) return undefined;
    const rewards = delegations.length > 0 ? await this.lcd.rewards(address) : [];
    const names = delegations.length > 0 ? await this.lcd.validatorNames(address) : new Map<string, string>();
    const { native, decimals } = this.chain;
    const line = (role: PositionLine['role'], raw: bigint): PositionLine => ({
      role,
      assetId: native,
      amount: amount(raw, decimals),
    });
    const lines = [
      line('staked', sum(delegations)),
      line('unclaimed', sum(rewards)),
      line('unstaking', sum(unbondings)),
    ];
    const first = unbondings.toSorted((a, b) => a.completesAt.getTime() - b.completesAt.getTime())[0];
    return {
      chainId: this.chain.chainId,
      key: 'staking',
      kind: 'staking',
      protocol: `${this.chain.prefix}-staking`,
      label: `${this.chain.symbol} staking`,
      lines: lines.filter((l) => l.role === 'staked' || l.amount.raw > 0n),
      entries: this.#entries(delegations, names),
      next: first ? { at: first.completesAt, assetId: native, amount: amount(first.amount, decimals) } : undefined,
    };
  }
}
