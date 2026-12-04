import {
  amount,
  decimalFromNumber,
  roundDecimal,
  type DecimalString,
  type BalanceRequest,
  type ChainFailure,
  type ChainId,
  type Position,
  type PositionLine,
  type PositionProvider,
  type PositionReport,
} from '@defigents/core';
import { failureReason, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { TON, TON_DECIMALS, TON_MAINNET, TONAPI_URL, tonRawAddress } from './chain.ts';

const Nano = z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]);
const PoolsSchema = z.object({
  pools: z.array(
    z.object({
      address: z.string(),
      name: z.string(),
      apy: z.number().nullish(),
      liquid_jetton_master: z.string().nullish(),
    }),
  ),
});
const NominationsSchema = z.object({
  pools: z.array(
    z.object({ pool: z.string(), amount: Nano, pending_deposit: Nano, pending_withdraw: Nano, ready_withdraw: Nano }),
  ),
});

/** The pool list (about a thousand pools) changes slowly: read once an hour for every wallet. */
const POOLS_TTL_MS = 3_600_000;

export interface PoolInfo {
  readonly name: string;
  /** The pool's yearly rate in percent, as TonAPI computes it from its last rounds. */
  readonly apy: DecimalString | undefined;
  /** Liquid staking: the wallet holds the pool's jetton instead, already among its balances. */
  readonly liquid: boolean;
}

export interface Nomination {
  readonly pool: string;
  readonly name: string;
  /** Staked and earning (deposits not yet in the round included). */
  readonly staked: bigint;
  /** Asked back, or ready to withdraw. */
  readonly leaving: bigint;
  readonly apy: DecimalString | undefined;
}

export interface TonStakingOptions {
  readonly apiKey?: string | undefined;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * TON in nominator pools (ADR 0026), read from TonAPI. Liquid staking pools are left out: their
 * jettons (tsTON, stTON...) are already in the balances.
 */
export class TonStaking {
  readonly #options: TonStakingOptions;
  readonly #clock: Clock;
  #pools: { at: number; pools: Promise<Map<string, PoolInfo>> } | undefined;

  constructor(options: TonStakingOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  async #get(path: string): Promise<unknown> {
    const headers: Record<string, string> = this.#options.apiKey
      ? { authorization: `Bearer ${this.#options.apiKey}` }
      : {};
    return this.#options.http.json({ url: `${TONAPI_URL}${path}`, headers });
  }

  async nominations(address: string): Promise<Nomination[]> {
    const raw = await this.#get(`/v2/staking/nominator/${encodeURIComponent(tonRawAddress(address))}/pools`);
    const parsed = NominationsSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'nominations');
    if (parsed.data.pools.length === 0) return [];
    const pools = await this.#poolInfo();
    return parsed.data.pools.flatMap((n) => {
      const info = pools.get(n.pool);
      if (info?.liquid === true) return [];
      const withdrawing = BigInt(n.pending_withdraw);
      return [
        {
          pool: n.pool,
          name: info?.name ?? n.pool,
          apy: info?.apy,
          staked: BigInt(n.amount) - withdrawing + BigInt(n.pending_deposit),
          leaving: withdrawing + BigInt(n.ready_withdraw),
        },
      ];
    });
  }

  /** All the wallet's TON in nominator pools. */
  async nano(address: string): Promise<bigint> {
    return (await this.nominations(address)).reduce((t, n) => t + n.staked + n.leaving, 0n);
  }

  #poolInfo(): Promise<Map<string, PoolInfo>> {
    const now = this.#clock.now();
    if (this.#pools && now - this.#pools.at < POOLS_TTL_MS) return this.#pools.pools;
    const pools = this.#readPools();
    this.#pools = { at: now, pools };
    pools.catch(() => {
      this.#pools = undefined;
    });
    return pools;
  }

  async #readPools(): Promise<Map<string, PoolInfo>> {
    const parsed = PoolsSchema.safeParse(await this.#get('/v2/staking/pools'));
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'staking pools');
    return new Map(
      parsed.data.pools.map((p) => [
        p.address,
        {
          name: p.name,
          liquid: !!p.liquid_jetton_master,
          apy: p.apy === null || p.apy === undefined ? undefined : roundDecimal(decimalFromNumber(p.apy), 2),
        },
      ]),
    );
  }
}

/** TON in nominator pools as an Earn position (ADR 0026), the pools as counterparties. */
export class TonPositions implements PositionProvider {
  readonly id = 'tonapi-staking';
  readonly #staking: TonStaking;

  constructor(staking: TonStaking) {
    this.#staking = staking;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === TON_MAINNET;
  }

  async getPositions(request: BalanceRequest): Promise<PositionReport> {
    const failed: ChainFailure[] = request.chains
      .filter((c) => c !== TON_MAINNET || request.wallet.namespace !== 'ton')
      .map((chainId) => ({ chainId, reason: `${this.id}: chain or wallet not supported` }));
    if (failed.length === request.chains.length) return { positions: [], covered: [], failed };
    try {
      const nominations = await this.#staking.nominations(request.wallet.address);
      return {
        positions: nominations.length > 0 ? [staking(nominations)] : [],
        covered: [TON_MAINNET],
        failed,
      };
    } catch (error) {
      return {
        positions: [],
        covered: [],
        failed: [...failed, { chainId: TON_MAINNET, reason: failureReason(error) }],
      };
    }
  }
}

function staking(nominations: readonly Nomination[]): Position {
  const line = (role: PositionLine['role'], raw: bigint): PositionLine => ({
    role,
    assetId: TON,
    amount: amount(raw, TON_DECIMALS),
  });
  const staked = nominations.reduce((t, n) => t + n.staked, 0n);
  const leaving = nominations.reduce((t, n) => t + n.leaving, 0n);
  return {
    chainId: TON_MAINNET,
    key: 'staking',
    kind: 'staking',
    protocol: 'ton-staking',
    label: 'TON staking',
    lines: [line('staked', staked), line('unstaking', leaving)].filter((l) => l.role === 'staked' || l.amount.raw > 0n),
    entries: nominations.map((n) => ({
      name: n.name,
      assetId: TON,
      amount: amount(n.staked + n.leaving, TON_DECIMALS),
      apr: n.apy,
    })),
  };
}
