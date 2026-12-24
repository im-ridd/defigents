import {
  compareDecimals,
  decimal,
  decimalFromNumber,
  type BalanceRequest,
  type ChainId,
  type DecimalString,
  type Position,
  type PositionProvider,
  type PositionReport,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { SOLANA_MAINNET } from '@defigents/solana';
import { z } from 'zod';
import { averageRate, poolPosition, yearOfDailyRate, type PoolAmount, type PoolShare } from './pool-position.ts';
import {
  DecimalText,
  describeTokens,
  readSolana,
  solanaAsset,
  tokenAmount,
  tokenSymbol,
  type TokenDescription,
} from './solana-defi.ts';

export const METEORA_DLMM_URL = 'https://dlmm.datapi.meteora.ag';
const PROTOCOL = 'meteora-dlmm';
const POOLS_PER_PAGE = 50;
const POSITIONS_PER_PAGE = 100;
/** More than anyone has: past it the answers are not to be trusted. */
const MAX_PAGES = 50;

const PageSchema = z.object({ hasNext: z.boolean() });
const PoolSchema = z.object({
  poolAddress: z.string(),
  tokenXMint: z.string(),
  tokenYMint: z.string(),
  tokenX: z.string().nullish(),
  tokenY: z.string().nullish(),
  tokenXIcon: z.string().nullish(),
  tokenYIcon: z.string().nullish(),
});
type Pool = z.infer<typeof PoolSchema>;
const PortfolioSchema = PageSchema.extend({ pools: z.array(PoolSchema) });

const AmountSchema = z.object({ amount: DecimalText });
const OpenPositionSchema = z.object({
  isOutOfRange: z.boolean().nullish(),
  /** What the position earned in the last 24 hours over what it holds, in percent. */
  feePerTvl24h: DecimalText,
  unrealizedPnl: z.object({
    balances: z.number().nonnegative(),
    balanceTokenX: AmountSchema,
    balanceTokenY: AmountSchema,
    unclaimedFeeTokenX: AmountSchema,
    unclaimedFeeTokenY: AmountSchema,
    unclaimedRewardTokenX: AmountSchema,
    unclaimedRewardTokenY: AmountSchema,
  }),
});
type OpenPosition = z.infer<typeof OpenPositionSchema>;
const PositionsSchema = PageSchema.extend({
  rewardTokenX: z.string().nullish(),
  rewardTokenY: z.string().nullish(),
  positions: z.array(OpenPositionSchema),
});
type Positions = z.infer<typeof PositionsSchema>;

const some = (mint: string | null | undefined, { amount }: { amount: DecimalString }): PoolAmount[] =>
  mint && compareDecimals(amount, decimal('0')) > 0
    ? [{ assetId: solanaAsset(mint), amount: tokenAmount(amount) }]
    : [];

function share(pool: Pool, page: Positions, position: OpenPosition): PoolShare {
  const held = position.unrealizedPnl;
  return {
    inRange: position.isOutOfRange !== true,
    holds: [...some(pool.tokenXMint, held.balanceTokenX), ...some(pool.tokenYMint, held.balanceTokenY)],
    unclaimed: [
      ...some(pool.tokenXMint, held.unclaimedFeeTokenX),
      ...some(pool.tokenYMint, held.unclaimedFeeTokenY),
      ...some(page.rewardTokenX, held.unclaimedRewardTokenX),
      ...some(page.rewardTokenY, held.unclaimedRewardTokenY),
    ],
  };
}

const tokensOf = (pool: Pool): TokenDescription[] => [
  { mint: pool.tokenXMint, symbol: pool.tokenX, logoUrl: pool.tokenXIcon },
  { mint: pool.tokenYMint, symbol: pool.tokenY, logoUrl: pool.tokenYIcon },
];

export interface MeteoraPositionsOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Open positions in Meteora's DLMM pools (ADR 0046), from its public API without a key: what each
 * one holds, the fees and rewards to collect, whether it is in range. The rate is the one of the
 * wallet's own positions in range over the last 24 hours, not the pool's average.
 */
export class MeteoraPositions implements PositionProvider {
  readonly id = 'meteora';
  readonly protocols = [PROTOCOL] as const;
  readonly #http: HttpClient;
  readonly #clock: Clock;

  constructor(options: MeteoraPositionsOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  getPositions(request: BalanceRequest): Promise<PositionReport> {
    return readSolana(this.id, request, async (address) => {
      const user = encodeURIComponent(address);
      const pools = await this.#pages(`/portfolio/open?user=${user}`, POOLS_PER_PAGE, PortfolioSchema);
      const open = pools.flatMap((page) => page.pools);
      const positions: Position[] = [];
      for (const pool of open) positions.push(...(await this.#pool(user, pool)));
      const provenance = { source: this.id, fetchedAt: new Date(this.#clock.now()) };
      return { positions, assets: describeTokens(open.flatMap(tokensOf), provenance) };
    });
  }

  async #pool(user: string, pool: Pool): Promise<Position[]> {
    const path = `/positions/${encodeURIComponent(pool.poolAddress)}/pnl?user=${user}&status=open`;
    const pages = await this.#pages(path, POSITIONS_PER_PAGE, PositionsSchema);
    const inRange = pages.flatMap((page) => page.positions).filter((p) => p.isOutOfRange !== true);
    const daily = averageRate(
      inRange.map((p) => ({ value: decimalFromNumber(p.unrealizedPnl.balances), rate: p.feePerTvl24h })),
    );
    return poolPosition({
      dex: 'Meteora',
      protocol: PROTOCOL,
      pool: pool.poolAddress,
      symbols: tokensOf(pool).map(tokenSymbol),
      shares: pages.flatMap((page) => page.positions.map((position) => share(pool, page, position))),
      apr: daily === undefined ? undefined : yearOfDailyRate(daily),
    });
  }

  async #pages<T extends z.infer<typeof PageSchema>>(path: string, size: number, schema: z.ZodType<T>): Promise<T[]> {
    const out: T[] = [];
    while (out.length < MAX_PAGES) {
      const url = `${METEORA_DLMM_URL}${path}&page=${String(out.length + 1)}&page_size=${String(size)}`;
      const parsed = schema.safeParse(await this.#http.json({ url }));
      if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'positions');
      out.push(parsed.data);
      if (!parsed.data.hasNext) return out;
    }
    throw new ProviderError(this.#http.service, 'invalid-response', 'too many pages');
  }
}
