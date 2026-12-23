import {
  addDecimals,
  amount,
  decimal,
  divideDecimals,
  multiplyDecimals,
  roundDecimal,
  valueOf,
  type AssetId,
  type DecimalString,
  type YieldPool,
  type YieldPoolProvider,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { TRON_MAINNET, TRONGRID_API, TRX, TRX_DECIMALS } from './chain.ts';

/** A block every 3 seconds. */
const BLOCKS_PER_YEAR = BigInt(Math.round((365.25 * 86_400) / 3));
/** Super Representatives that produce blocks (and share the block reward). */
const PRODUCERS = 27;

const ParametersSchema = z.object({
  // Some parameters are negative or missing; only the two rewards are read.
  chainParameter: z.array(z.object({ key: z.string(), value: z.union([z.number().int(), z.bigint()]).nullish() })),
});
const WitnessesSchema = z.object({
  witnesses: z.array(z.object({ voteCount: z.union([z.number().int().nonnegative(), z.bigint()]).nullish() })),
});

export interface TronStakingFigures {
  /** Sun paid per block to the voters of the 127 Super Representatives and partners, by votes. */
  readonly votePayPerBlock: bigint;
  /** Sun paid per block to the 27 producers, by their votes. */
  readonly blockPayPerBlock: bigint;
  /** Votes (one per TRX staked) of every Super Representative and candidate. */
  readonly votes: readonly bigint[];
}

const percent = (sunPerYear: bigint, votes: bigint): DecimalString | undefined => {
  if (votes <= 0n) return undefined;
  // Votes are whole TRX: sun per year ÷ 10^6 ÷ votes.
  return divideDecimals(decimal(sunPerYear.toString()), decimal((votes * 10n ** BigInt(TRX_DECIMALS)).toString()), 12);
};

/**
 * The yearly rate of staking TRX and voting, in percent: the voting reward spread over every vote,
 * plus the block reward spread over the votes of the 27 producers. Before the representative's
 * brokerage (the share it keeps). Undefined without votes.
 */
export function tronStakingApr(figures: TronStakingFigures): DecimalString | undefined {
  const sorted = figures.votes.toSorted((a, b) => (a > b ? -1 : 1));
  const all = sorted.reduce((t, v) => t + v, 0n);
  const producers = sorted.slice(0, PRODUCERS).reduce((t, v) => t + v, 0n);
  const voting = percent(figures.votePayPerBlock * BLOCKS_PER_YEAR, all);
  const blocks = percent(figures.blockPayPerBlock * BLOCKS_PER_YEAR, producers);
  if (voting === undefined || blocks === undefined) return undefined;
  return roundDecimal(multiplyDecimals(addDecimals(voting, blocks), decimal('100')), 2);
}

export interface TronStakingYieldsOptions {
  readonly apiKey?: string | undefined;
  /** Must be created with `preciseIntegers: true`. */
  readonly http: HttpClient;
  readonly nativePrice: (asset: AssetId) => Promise<DecimalString | undefined>;
}

/**
 * Yearly rate of TRX staking (ADR 0026), from the chain's parameters and the votes of the Super
 * Representatives: one "pool" next to the DeFi pools, so the staking position gets its rate.
 */
export class TronStakingYields implements YieldPoolProvider {
  readonly id = 'tron-staking';
  readonly #options: TronStakingYieldsOptions;

  constructor(options: TronStakingYieldsOptions) {
    this.#options = options;
  }

  async getPools(): Promise<readonly YieldPool[]> {
    const { http, apiKey } = this.#options;
    const headers = apiKey ? { 'TRON-PRO-API-KEY': apiKey } : {};
    const parameters = ParametersSchema.safeParse(
      await http.json({ url: `${TRONGRID_API}/wallet/getchainparameters`, headers }),
    );
    const witnesses = WitnessesSchema.safeParse(
      await http.json({ url: `${TRONGRID_API}/wallet/listwitnesses`, headers }),
    );
    if (!parameters.success || !witnesses.success) {
      throw new ProviderError(http.service, 'invalid-response', 'staking figures');
    }
    const parameter = (key: string): bigint => {
      const value = parameters.data.chainParameter.find((p) => p.key === key)?.value;
      return value === null || value === undefined ? 0n : BigInt(value);
    };
    const votes = witnesses.data.witnesses.map((w) => BigInt(w.voteCount ?? 0));
    const apr = tronStakingApr({
      votePayPerBlock: parameter('getWitness127PayPerBlock'),
      blockPayPerBlock: parameter('getWitnessPayPerBlock'),
      votes,
    });
    if (apr === undefined) return [];
    const staked = votes.reduce((t, v) => t + v, 0n) * 10n ** BigInt(TRX_DECIMALS);
    const price = await this.#options.nativePrice(TRX);
    return [
      {
        poolId: 'tron-staking',
        chainId: TRON_MAINNET,
        project: 'tron-staking',
        symbol: 'TRX',
        underlying: [TRX],
        underlyingSymbols: ['TRX'],
        underlyingPrices: [price ?? null],
        tvlUsd: price === undefined ? decimal('0') : roundDecimal(valueOf(amount(staked, TRX_DECIMALS), price), 2),
        apy: apr,
        apyBase: apr,
        apyReward: null,
        apyBorrow: null,
        stablecoin: false,
        ilRisk: false,
        poolMeta: null,
        apyMean30d: null,
        apyDays: null,
        outlier: false,
        rewardSymbols: [],
        url: null,
      },
    ];
  }
}
