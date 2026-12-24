import {
  decimal,
  decimalFromNumber,
  multiplyDecimals,
  sumDecimals,
  type BalanceRequest,
  type ChainId,
  type DecimalString,
  type PositionProvider,
  type PositionReport,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import {
  SOLANA_MAINNET,
  whirlpoolPositions,
  type PoolToken,
  type SolanaAccounts,
  type WhirlpoolPosition,
} from '@defigents/solana';
import { z } from 'zod';
import { poolPosition, yearOf, type PoolAmount } from './pool-position.ts';
import {
  DecimalText,
  describeTokens,
  readSolana,
  solanaAsset,
  tokenSymbol,
  type TokenDescription,
} from './solana-defi.ts';
import { chunk } from './util.ts';

export const ORCA_API_URL = 'https://api.orca.so/v2/solana';
const PROTOCOL = 'orca-dex';
/** Pools asked in one call: their addresses are in the URL. */
const POOLS_PER_CALL = 50;
const ZERO = decimal('0');

const TokenSchema = z.object({
  address: z.string(),
  symbol: z.string().nullish(),
  name: z.string().nullish(),
  decimals: z.number().int().min(0).max(255),
  imageUrl: z.string().nullish(),
});
const PoolSchema = z.object({
  address: z.string(),
  tokenA: TokenSchema,
  tokenB: TokenSchema,
  /** The protocol's part of the fees, in hundredths of a percent. */
  protocolFeeRate: z.number().int().min(0).max(10_000),
  tvlUsdc: DecimalText,
  stats: z.object({ '24h': z.object({ fees: DecimalText.nullish(), rewards: DecimalText.nullish() }) }),
});
type Pool = z.infer<typeof PoolSchema>;
/** Read one by one: a pool with an odd figure does not take away the names of the others. */
const PoolsSchema = z.object({ data: z.array(z.unknown()) });

/** The last day's fees left to who provides the liquidity, and the rewards, over a year. */
function poolApr(pool: Pool): DecimalString | undefined {
  const { fees, rewards } = pool.stats['24h'];
  const kept = multiplyDecimals(decimalFromNumber(10_000 - pool.protocolFeeRate), decimal('0.0001'));
  return yearOf(sumDecimals([multiplyDecimals(fees ?? ZERO, kept), rewards ?? ZERO]), pool.tvlUsdc);
}

const tokensOf = (pool: Pool): TokenDescription[] =>
  [pool.tokenA, pool.tokenB].map((t) => ({ ...t, mint: t.address, logoUrl: t.imageUrl }));

const held = ({ mint, amount }: PoolToken): PoolAmount => ({ assetId: solanaAsset(mint), amount });

/** What the chain alone says of the tokens of a position, rewards included: Orca's API adds the names. */
const chainTokens = ({ holds, unclaimed }: WhirlpoolPosition): TokenDescription[] =>
  [...holds, ...unclaimed].map(({ mint, amount }) => ({ mint, decimals: amount.decimals }));

export interface OrcaPositionsOptions {
  /** The chain: Orca's API does not tell what a wallet has. */
  readonly accounts: SolanaAccounts;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Positions in Orca's pools (ADR 0046): amounts and fees to collect computed from the chain's
 * accounts, names and rates of the pools from Orca's public API. Without the API the positions are
 * still shown.
 */
export class OrcaPositions implements PositionProvider {
  readonly id = 'orca';
  readonly protocols = [PROTOCOL] as const;
  readonly #options: OrcaPositionsOptions;
  readonly #clock: Clock;

  constructor(options: OrcaPositionsOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  getPositions(request: BalanceRequest): Promise<PositionReport> {
    return readSolana(this.id, request, async (address) => {
      const found = await whirlpoolPositions(this.#options.accounts, address);
      const pools = await this.#pools([...new Set(found.map((p) => p.pool))]);
      const byPool = Map.groupBy(found, (p) => p.pool);
      const provenance = { source: this.id, fetchedAt: new Date(this.#clock.now()) };
      return {
        positions: [...byPool].flatMap(([address, positions]) => {
          const pool = pools.get(address);
          return poolPosition({
            dex: 'Orca',
            protocol: PROTOCOL,
            pool: address,
            symbols: pool ? tokensOf(pool).map(tokenSymbol) : [],
            shares: positions.map(({ inRange, holds, unclaimed }) => ({
              inRange,
              holds: holds.map(held),
              unclaimed: unclaimed.map(held),
            })),
            apr: pool && poolApr(pool),
          });
        }),
        assets: describeTokens([...found.flatMap(chainTokens), ...[...pools.values()].flatMap(tokensOf)], provenance),
      };
    });
  }

  /** The pools as Orca describes them; none when it does not answer. */
  async #pools(addresses: readonly string[]): Promise<ReadonlyMap<string, Pool>> {
    const { http } = this.#options;
    const out = new Map<string, Pool>();
    try {
      for (const part of chunk(addresses, POOLS_PER_CALL)) {
        const answer = await http.json({ url: `${ORCA_API_URL}/pools?addresses=${part.join(',')}` });
        for (const item of PoolsSchema.safeParse(answer).data?.data ?? []) {
          const pool = PoolSchema.safeParse(item).data;
          if (pool) out.set(pool.address, pool);
        }
      }
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
    }
    return out;
  }
}
