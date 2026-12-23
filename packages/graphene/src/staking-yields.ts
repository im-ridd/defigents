import {
  amount,
  decimal,
  formatUnits,
  roundDecimal,
  valueOf,
  type AssetId,
  type DecimalString,
  type YieldPool,
  type YieldPoolProvider,
} from '@defigents/core';
import { ProviderError } from '@defigents/providers';
import { parseAsset, type GrapheneNode } from './accounts.ts';
import { GRAPHENE_DECIMALS, type GrapheneChain } from './chains.ts';

/**
 * Inflation of both chains (same consensus constants): 9.78% a year at block 0, one hundredth of
 * a percent less every 250,000 blocks, never below 0.95%. In hundredths of a percent.
 */
const INFLATION_START = 978n;
const NARROWING_BLOCKS = 250_000n;
const INFLATION_FLOOR = 95n;
/** 100% in the chain's own unit (hundredths of a percent). */
const FULL = 10_000n;
/** Decimals kept before rounding the yearly rate to two. */
const RATE_DECIMALS = 6;

const integer = (value: unknown): bigint | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : undefined;

/**
 * Base yearly rate of Steem/Hive Power in percent: the share of the new coins every block pays to
 * the vesting fund (`vesting_reward_percent`), over the fund. It is what power earns by itself,
 * without curating or delegating. Inflation is paid on the virtual supply (coins plus dollar
 * tokens at the feed price, which the chain gives as `virtual_supply - current_supply`), minus
 * the treasury's dollar tokens on chains that leave them out. Undefined when a figure is missing.
 */
export function vestingApr(
  chain: GrapheneChain,
  globals: Record<string, unknown>,
  treasuryDollar = 0n,
): DecimalString | undefined {
  const head = integer(globals.head_block_number);
  const share = integer(globals.vesting_reward_percent);
  if (head === undefined || share === undefined) return undefined;
  const coins = (field: string): bigint => parseAsset(globals[field], chain.nativeSymbol, GRAPHENE_DECIMALS).raw;
  const virtual = coins('virtual_supply');
  const fund = coins(chain.fields.vestingFund);
  const dollars = parseAsset(globals[chain.fields.dollarSupply], chain.dollarSymbol, GRAPHENE_DECIMALS).raw;
  const treasury = dollars > 0n ? (treasuryDollar * (virtual - coins('current_supply'))) / dollars : 0n;
  const base = virtual - treasury;
  const rate = INFLATION_START - head / NARROWING_BLOCKS;
  const inflation = rate > INFLATION_FLOOR ? rate : INFLATION_FLOOR;
  if (fund <= 0n || base <= 0n) return undefined;
  const scaled = (base * inflation * share * 100n * 10n ** BigInt(RATE_DECIMALS)) / (FULL * FULL * fund);
  return roundDecimal(decimal(formatUnits(amount(scaled, RATE_DECIMALS))), 2);
}

export interface GrapheneStakingYieldsOptions {
  readonly chains: readonly { readonly chain: GrapheneChain; readonly nodes: readonly GrapheneNode[] }[];
  /** Current USD price of the native coin, for the value staked (unknown: 0). */
  readonly nativePrice: (asset: AssetId) => Promise<DecimalString | undefined>;
}

/** The treasury's dollar tokens, liquid and in savings (0 on chains without one). */
async function treasuryDollars(chain: GrapheneChain, node: GrapheneNode): Promise<bigint> {
  if (chain.treasury === undefined) return 0n;
  const account = await node.account(chain.treasury);
  if (!account) throw new ProviderError(node.service, 'invalid-response', 'treasury account missing');
  const read = (field: string): bigint =>
    account[field] === undefined ? 0n : parseAsset(account[field], chain.dollarSymbol, GRAPHENE_DECIMALS).raw;
  return read(chain.fields.dollar) + read(chain.fields.savingsDollar);
}

/**
 * Base yield of Steem and Hive Power, read from the chain itself (Fase 3, block 3d): one "pool"
 * per chain next to the DeFi pools, so a Power position gets its yearly rate like any other. The
 * chain's own staking is always listed, whatever the minimum TVL asked.
 */
export class GrapheneStakingYields implements YieldPoolProvider {
  readonly id = 'graphene-staking';
  readonly #options: GrapheneStakingYieldsOptions;

  constructor(options: GrapheneStakingYieldsOptions) {
    this.#options = options;
  }

  async getPools(): Promise<readonly YieldPool[]> {
    const pools: YieldPool[] = [];
    for (const { chain, nodes } of this.#options.chains) {
      pools.push(await this.#pool(chain, nodes));
    }
    return pools;
  }

  /** The first node that answers wins; every node failing fails the reading (the previous one stays). */
  async #pool(chain: GrapheneChain, nodes: readonly GrapheneNode[]): Promise<YieldPool> {
    let last: Error = new ProviderError(`${chain.family}-nodes`, 'transient', 'no node answered');
    for (const node of nodes) {
      try {
        return await this.#read(chain, node);
      } catch (error) {
        if (error instanceof Error) last = error;
      }
    }
    throw last;
  }

  async #read(chain: GrapheneChain, node: GrapheneNode): Promise<YieldPool> {
    const globals = await node.globals();
    const apr = vestingApr(chain, globals, await treasuryDollars(chain, node));
    if (apr === undefined) throw new ProviderError(node.service, 'invalid-response', 'global properties');
    const fund = parseAsset(globals[chain.fields.vestingFund], chain.nativeSymbol, GRAPHENE_DECIMALS);
    const price = await this.#options.nativePrice(chain.native);
    return {
      poolId: `${chain.family}-power`,
      chainId: chain.chainId,
      project: `${chain.family}-power`,
      symbol: chain.nativeSymbol,
      underlying: [chain.power, chain.native],
      // The power (VESTS) is not a coin of its own; the native coin is.
      underlyingSymbols: [null, chain.nativeSymbol],
      underlyingPrices: [null, price ?? null],
      tvlUsd: price === undefined ? decimal('0') : roundDecimal(valueOf(fund, price), 2),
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
