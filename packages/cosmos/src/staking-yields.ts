import {
  amount,
  decimal,
  roundDecimal,
  valueOf,
  type AssetId,
  type DecimalString,
  type YieldPool,
  type YieldPoolProvider,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import type { CosmosLcd } from './lcd.ts';

export interface CosmosStakingYieldsOptions {
  /** Endpoints of the staking chains, in order of preference: the first that answers wins per chain. */
  readonly lcds: readonly CosmosLcd[];
  readonly nativePrice: (asset: AssetId) => Promise<DecimalString | undefined>;
}

/**
 * Yearly rate of staking on each Cosmos chain (ADR 0024), read from the chain: one "pool" per chain
 * next to the DeFi pools, so a staking position gets its rate like Steem/Hive Power does. The rate
 * is before the validator's commission (usually 5-10% of the rewards).
 */
export class CosmosStakingYields implements YieldPoolProvider {
  readonly id = 'cosmos-staking';
  readonly #options: CosmosStakingYieldsOptions;

  constructor(options: CosmosStakingYieldsOptions) {
    this.#options = options;
  }

  async getPools(): Promise<readonly YieldPool[]> {
    const chains = Map.groupBy(
      this.#options.lcds.filter((l) => l.chain.staking),
      (l) => l.chain.chainId,
    );
    // One chain whose endpoints all fail does not hide the others' rates.
    const pools: YieldPool[] = [];
    let failure: Error | undefined;
    for (const lcds of chains.values()) {
      try {
        pools.push(await this.#pool(lcds));
      } catch (error) {
        failure = error instanceof Error ? error : new ProviderError('cosmos-staking', 'transient', 'no rate');
      }
    }
    if (pools.length === 0 && failure !== undefined) throw failure;
    return pools;
  }

  async #pool(lcds: readonly CosmosLcd[]): Promise<YieldPool> {
    let last: Error = new ProviderError('cosmos-staking', 'transient', 'no endpoint answered');
    for (const lcd of lcds) {
      try {
        return await this.#read(lcd);
      } catch (error) {
        if (error instanceof Error) last = error;
      }
    }
    throw last;
  }

  async #read(lcd: CosmosLcd): Promise<YieldPool> {
    const { chain } = lcd;
    const { apr, bonded } = await lcd.stakingApr();
    const price = await this.#options.nativePrice(chain.native);
    return {
      poolId: `${chain.prefix}-staking`,
      chainId: chain.chainId,
      project: `${chain.prefix}-staking`,
      symbol: chain.symbol,
      underlying: [chain.native],
      underlyingSymbols: [chain.symbol],
      underlyingPrices: [price ?? null],
      tvlUsd: price === undefined ? decimal('0') : roundDecimal(valueOf(amount(bonded, chain.decimals), price), 2),
      apy: apr,
      apyBase: apr,
      apyReward: null,
      apyBorrow: null,
      stablecoin: false,
      ilRisk: false,
      poolMeta: null,
      // Read from the chain now: no history of rates, no page to link.
      apyMean30d: null,
      apyDays: null,
      outlier: false,
      rewardSymbols: [],
      url: null,
    };
  }
}
