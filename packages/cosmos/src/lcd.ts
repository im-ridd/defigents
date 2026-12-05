import {
  addDecimals,
  decimal,
  divideDecimals,
  multiplyDecimals,
  roundDecimal,
  type DecimalString,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import type { CosmosChain } from './chain.ts';

const Integer = z.string().regex(/^\d+$/);
/** SDK decimals (`35833.913281163394000000`): rewards and rates. */
const Decimal = z.string().regex(/^\d+(\.\d+)?$/);
const Coin = z.object({ denom: z.string(), amount: Integer });
const DecCoin = z.object({ denom: z.string(), amount: Decimal });

const BalanceSchema = z.object({ balance: Coin.nullish() });
const DelegationsSchema = z.object({
  delegation_responses: z.array(z.object({ delegation: z.object({ validator_address: z.string() }), balance: Coin })),
});
const UnbondingsSchema = z.object({
  unbonding_responses: z.array(
    z.object({
      validator_address: z.string(),
      entries: z.array(z.object({ completion_time: z.iso.datetime({ offset: true }), balance: Integer })),
    }),
  ),
});
const RewardsSchema = z.object({
  rewards: z.array(z.object({ validator_address: z.string(), reward: z.array(DecCoin) })).nullish(),
});
const ValidatorsSchema = z.object({
  validators: z.array(z.object({ operator_address: z.string(), description: z.object({ moniker: z.string() }) })),
});
const AccountSchema = z.object({ account: z.object({ '@type': z.string() }) });

const Attribute = z.object({ key: z.string(), value: z.string().nullish() });
const TxResponseSchema = z.object({
  height: Integer,
  txhash: z.string().regex(/^[0-9A-F]{64}$/),
  timestamp: z.iso.datetime({ offset: true }),
  code: z.number().int(),
  tx: z.object({
    body: z.object({ messages: z.array(z.object({ '@type': z.string() })) }),
  }),
  events: z.array(z.object({ type: z.string(), attributes: z.array(Attribute) })),
});
export type CosmosTx = z.infer<typeof TxResponseSchema>;
const TxSearchSchema = z.object({ tx_responses: z.array(TxResponseSchema).nullish() });
const TxByHashSchema = z.object({ tx_response: TxResponseSchema });

const YieldSchemas = {
  provisions: z.object({ annual_provisions: Decimal }),
  pool: z.object({ pool: z.object({ bonded_tokens: Integer }) }),
  params: z.object({ params: z.object({ community_tax: Decimal }) }),
};

export interface Delegation {
  readonly validator: string;
  readonly amount: bigint;
}

export interface Unbonding {
  readonly validator: string;
  readonly amount: bigint;
  readonly completesAt: Date;
}

/** The whole-unit part of an SDK decimal: rewards are paid in whole base units. */
export function wholeUnits(value: string): bigint {
  return BigInt(value.split('.')[0] ?? '0');
}

/** Reads of one LCD (REST) endpoint of a Cosmos SDK chain, each answer checked. */
export class CosmosLcd {
  readonly chain: CosmosChain;
  readonly http: HttpClient;
  readonly #baseUrl: string;

  constructor(chain: CosmosChain, http: HttpClient, baseUrl: string) {
    this.chain = chain;
    this.http = http;
    this.#baseUrl = baseUrl;
  }

  async #get<T>(path: string, schema: z.ZodType<T>, what: string): Promise<T> {
    const raw = await this.http.json({ url: `${this.#baseUrl}${path}` });
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.http.service, 'invalid-response', what);
    return parsed.data;
  }

  /** Coins of the chain's denomination held freely by the address. */
  async liquid(address: string): Promise<bigint> {
    const denom = encodeURIComponent(this.chain.denom);
    const data = await this.#get(
      `/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=${denom}`,
      BalanceSchema,
      'balance',
    );
    return BigInt(data.balance?.amount ?? '0');
  }

  async delegations(address: string): Promise<Delegation[]> {
    const data = await this.#get(
      `/cosmos/staking/v1beta1/delegations/${address}?pagination.limit=200`,
      DelegationsSchema,
      'delegations',
    );
    return data.delegation_responses
      .filter((d) => d.balance.denom === this.chain.denom)
      .map((d) => ({ validator: d.delegation.validator_address, amount: BigInt(d.balance.amount) }));
  }

  async unbondings(address: string): Promise<Unbonding[]> {
    const data = await this.#get(
      `/cosmos/staking/v1beta1/delegators/${address}/unbonding_delegations?pagination.limit=200`,
      UnbondingsSchema,
      'unbonding delegations',
    );
    return data.unbonding_responses.flatMap((u) =>
      u.entries.map((e) => ({
        validator: u.validator_address,
        amount: BigInt(e.balance),
        completesAt: new Date(e.completion_time),
      })),
    );
  }

  /** Rewards not claimed yet, per validator, in whole base units of the chain's coin. */
  async rewards(address: string): Promise<Delegation[]> {
    const data = await this.#get(
      `/cosmos/distribution/v1beta1/delegators/${address}/rewards`,
      RewardsSchema,
      'rewards',
    );
    return (data.rewards ?? []).map((r) => ({
      validator: r.validator_address,
      amount: r.reward.filter((c) => c.denom === this.chain.denom).reduce((t, c) => t + wholeUnits(c.amount), 0n),
    }));
  }

  /** Names (monikers) of the validators the address delegates to. */
  async validatorNames(address: string): Promise<Map<string, string>> {
    const data = await this.#get(
      `/cosmos/staking/v1beta1/delegators/${address}/validators?pagination.limit=200`,
      ValidatorsSchema,
      'validators',
    );
    return new Map(data.validators.map((v) => [v.operator_address, v.description.moniker.trim()]));
  }

  /** True once the address has an account: it received coins at least once. */
  async hasAccount(address: string): Promise<boolean> {
    try {
      await this.#get(`/cosmos/auth/v1beta1/accounts/${address}`, AccountSchema, 'account');
      return true;
    } catch (error) {
      // An address nobody ever paid is "not found" (HTTP 404): unused, not a failure.
      if (error instanceof ProviderError && error.kind === 'rejected') return false;
      throw error;
    }
  }

  /** One transaction by hash; undefined when the node does not keep it (any more). */
  async getTx(hash: string): Promise<CosmosTx | undefined> {
    try {
      const data = await this.#get(`/cosmos/tx/v1beta1/txs/${hash}`, TxByHashSchema, 'transaction');
      return data.tx_response;
    } catch (error) {
      if (error instanceof ProviderError && error.kind === 'rejected') return undefined;
      throw error;
    }
  }

  /**
   * Transactions matching an event query (`transfer.sender='…'`), newest or oldest first. Height
   * ranges in the query need an endpoint that accepts them (see COSMOS_HUB_LCDS).
   */
  async searchTxs(query: string, options: { limit: number; page: number; order: 'asc' | 'desc' }): Promise<CosmosTx[]> {
    const params = new URLSearchParams({
      query,
      limit: String(options.limit),
      page: String(options.page),
      order_by: options.order === 'asc' ? 'ORDER_BY_ASC' : 'ORDER_BY_DESC',
    });
    const data = await this.#get(`/cosmos/tx/v1beta1/txs?${params.toString()}`, TxSearchSchema, 'transactions');
    return data.tx_responses ?? [];
  }

  /**
   * Yearly rate of staking in percent, before the validator's commission: new coins of the year,
   * less the community tax, shared by the bonded coins.
   */
  async stakingApr(): Promise<{ apr: DecimalString; bonded: bigint }> {
    const [provisions, pool, params] = await Promise.all([
      this.#get('/cosmos/mint/v1beta1/annual_provisions', YieldSchemas.provisions, 'annual provisions'),
      this.#get('/cosmos/staking/v1beta1/pool', YieldSchemas.pool, 'staking pool'),
      this.#get('/cosmos/distribution/v1beta1/params', YieldSchemas.params, 'distribution params'),
    ]);
    const share = divideDecimals(decimal(provisions.annual_provisions), decimal(pool.pool.bonded_tokens), 8);
    if (share === undefined) throw new ProviderError(this.http.service, 'invalid-response', 'nothing bonded');
    const kept = addDecimals(decimal('1'), decimal(`-${params.params.community_tax}`));
    const net = multiplyDecimals(share, kept);
    return { apr: roundDecimal(multiplyDecimals(net, decimal('100')), 2), bonded: BigInt(pool.pool.bonded_tokens) };
  }
}
