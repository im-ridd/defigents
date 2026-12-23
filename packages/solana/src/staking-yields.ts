import {
  amount,
  decimal,
  decimalFromNumber,
  divideDecimals,
  multiplyDecimals,
  roundDecimal,
  valueOf,
  type AssetId,
  type DecimalString,
  type YieldPool,
  type YieldPoolProvider,
} from '@defigents/core';
import { jsonRpc, ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { SOL, SOL_DECIMALS, SOLANA_MAINNET } from './chain.ts';

/** Lamports can exceed 2^53: with `preciseIntegers` they arrive as bigint. */
const Integer = z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]);
const InflationSchema = z.object({ validator: z.number().nonnegative() });
const SupplySchema = z.object({ value: z.object({ total: Integer }) });
const VoteAccount = z.object({ activatedStake: Integer });
const VoteAccountsSchema = z.object({ current: z.array(VoteAccount), delinquent: z.array(VoteAccount) });

export interface SolanaStakingYieldsOptions {
  /** Must be created with `preciseIntegers: true`. */
  readonly http: HttpClient;
  readonly url: string;
  readonly nativePrice: (asset: AssetId) => Promise<DecimalString | undefined>;
}

/**
 * The yearly rate of staking SOL, in percent: the inflation paid to stakers spread over the SOL
 * staked (inflation for validators ÷ the staked share of the supply). Before the validator's
 * commission and without MEV tips. Undefined when nothing is staked.
 */
export function solanaStakingApr(
  validatorInflation: number,
  staked: bigint,
  supply: bigint,
): DecimalString | undefined {
  if (staked <= 0n || supply <= 0n) return undefined;
  const share = divideDecimals(decimal(staked.toString()), decimal(supply.toString()), 12);
  if (share === undefined) return undefined;
  const rate = divideDecimals(decimalFromNumber(validatorInflation), share, 12);
  return rate === undefined ? undefined : roundDecimal(multiplyDecimals(rate, decimal('100')), 2);
}

/**
 * Yearly rate of native SOL staking (ADR 0026), read from the chain: one "pool" next to the DeFi
 * pools, so the staking position gets its rate as Cosmos staking does.
 */
export class SolanaStakingYields implements YieldPoolProvider {
  readonly id = 'solana-staking';
  readonly #options: SolanaStakingYieldsOptions;

  constructor(options: SolanaStakingYieldsOptions) {
    this.#options = options;
  }

  async getPools(): Promise<readonly YieldPool[]> {
    const { http, url } = this.#options;
    const inflation = InflationSchema.safeParse(await jsonRpc(http, url, 'getInflationRate', []));
    const supply = SupplySchema.safeParse(
      await jsonRpc(http, url, 'getSupply', [{ excludeNonCirculatingAccountsList: true }]),
    );
    const votes = VoteAccountsSchema.safeParse(await jsonRpc(http, url, 'getVoteAccounts', []));
    if (!inflation.success || !supply.success || !votes.success) {
      throw new ProviderError(http.service, 'invalid-response', 'staking figures');
    }
    const staked = [...votes.data.current, ...votes.data.delinquent].reduce(
      (total, v) => total + BigInt(v.activatedStake),
      0n,
    );
    const apr = solanaStakingApr(inflation.data.validator, staked, BigInt(supply.data.value.total));
    if (apr === undefined) return [];
    const price = await this.#options.nativePrice(SOL);
    return [
      {
        poolId: 'solana-staking',
        chainId: SOLANA_MAINNET,
        project: 'solana-staking',
        symbol: 'SOL',
        underlying: [SOL],
        underlyingSymbols: ['SOL'],
        underlyingPrices: [price ?? null],
        tvlUsd: price === undefined ? decimal('0') : roundDecimal(valueOf(amount(staked, SOL_DECIMALS), price), 2),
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
      },
    ];
  }
}
