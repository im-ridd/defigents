import {
  amount,
  decimal,
  decimalFromNumber,
  divideDecimals,
  formatUnits,
  multiplyDecimals,
  roundDecimal,
  sumDecimals,
  type Amount,
  type BalanceRequest,
  type ChainId,
  type DecimalString,
  type PositionProvider,
  type PositionReport,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { SOLANA_MAINNET, type SolanaAccounts, type TokenHolding } from '@defigents/solana';
import { z } from 'zod';
import { poolPosition, type PoolAmount, type PoolShare } from './pool-position.ts';
import {
  describeTokens,
  readSolana,
  solanaAsset,
  tokenAmount,
  tokenSymbol,
  type TokenDescription,
} from './solana-defi.ts';
import { chunk } from './util.ts';

export const RAYDIUM_API_URL = 'https://api-v3.raydium.io';
/** Where Raydium describes a single position, for whoever shows its NFT. */
export const RAYDIUM_POSITION_URL = 'https://dynamic-ipfs.raydium.io';
/** Raydium's concentrated liquidity program. */
export const RAYDIUM_CLMM_PROGRAM = 'CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK';
const PROTOCOL = 'raydium-amm';
/** Tokens asked in one call, as Raydium recommends. */
const TOKENS_PER_CALL = 50;
/** What the oldest pools (AMM v4) leave to who provides the liquidity: 0.22 of the 0.25% they charge. */
const OLDEST_KEPT = decimal('0.88');

const TokenSchema = z.object({
  address: z.string(),
  symbol: z.string().nullish(),
  name: z.string().nullish(),
  decimals: z.number().int().min(0).max(255),
  logoURI: z.string().nullish(),
});
const PoolSchema = z.object({
  id: z.string(),
  mintA: TokenSchema,
  mintB: TokenSchema,
  /** The last day over a year, in percent; the fees include Raydium's part. */
  day: z.object({ feeApr: z.number(), rewardApr: z.array(z.number()).nullish() }),
  /** Raydium's part of the fees, in millionths. */
  config: z.object({ protocolFeeRate: z.number().int(), fundFeeRate: z.number().int() }).nullish(),
});
type Pool = z.infer<typeof PoolSchema>;

/** Full-range pools (AMM v4, CPMM): a share is a token of the wallet. */
const StandardPoolSchema = PoolSchema.extend({
  lpMint: z.object({ address: z.string() }),
  lpAmount: z.number().nonnegative(),
  mintAmountA: z.number().nonnegative(),
  mintAmountB: z.number().nonnegative(),
});
const StandardPoolsSchema = z.object({ data: z.array(StandardPoolSchema.nullable()) });

const PositionSchema = z.object({
  poolInfo: PoolSchema.extend({ rewardDefaultInfos: z.array(z.object({ mint: TokenSchema })).nullish() }),
  positionInfo: z.object({
    amountA: z.number().nonnegative(),
    amountB: z.number().nonnegative(),
    unclaimedFee: z.object({
      amountA: z.number().nonnegative(),
      amountB: z.number().nonnegative(),
      reward: z.array(z.number().nonnegative()).nullish(),
    }),
  }),
});

/** A share of a pool, with the pool and what it pays in a year. */
interface Found {
  readonly pool: Pool;
  readonly share: PoolShare;
  readonly apr: DecimalString;
  readonly rewards: readonly TokenDescription[];
}

/** What the fees leave to who provides the liquidity, in percent a year. */
function feesApr({ day, config }: Pool): DecimalString {
  const kept = config
    ? multiplyDecimals(decimalFromNumber(1_000_000 - config.protocolFeeRate - config.fundFeeRate), decimal('0.000001'))
    : OLDEST_KEPT;
  return roundDecimal(multiplyDecimals(decimalFromNumber(day.feeApr), kept), 2);
}

const describe = (token: z.infer<typeof TokenSchema>): TokenDescription => ({
  ...token,
  mint: token.address,
  logoUrl: token.logoURI,
});
const tokensOf = (pool: Pool): TokenDescription[] => [describe(pool.mintA), describe(pool.mintB)];

const part = (mint: string, value: Amount): PoolAmount => ({ assetId: solanaAsset(mint), amount: value });
const figure = (value: number): Amount => tokenAmount(decimalFromNumber(value));

/** A position with a price range: in it both tokens are held, out of it only one. */
function concentrated({ poolInfo: pool, positionInfo: position }: z.infer<typeof PositionSchema>): Found {
  const { mintA, mintB } = pool;
  const { unclaimedFee: fees } = position;
  const rewards = (pool.rewardDefaultInfos ?? []).map((r) => describe(r.mint));
  return {
    pool,
    share: {
      inRange: position.amountA > 0 && position.amountB > 0,
      holds: [part(mintA.address, figure(position.amountA)), part(mintB.address, figure(position.amountB))],
      unclaimed: [
        part(mintA.address, figure(fees.amountA)),
        part(mintB.address, figure(fees.amountB)),
        ...rewards.map((r, i) => part(r.mint, figure(fees.reward?.[i] ?? 0))),
      ],
    },
    apr: sumDecimals([feesApr(pool), ...(pool.day.rewardApr ?? []).map(decimalFromNumber)]),
    rewards,
  };
}

/** A share of a full-range pool: its fees are already in what the pool holds. */
function standard(pool: z.infer<typeof StandardPoolSchema>, holding: TokenHolding): Found {
  const own = decimal(formatUnits(amount(holding.raw, holding.decimals)));
  const of = (reserve: number): Amount => {
    const total = multiplyDecimals(own, decimalFromNumber(reserve));
    return tokenAmount(divideDecimals(total, decimalFromNumber(pool.lpAmount), 12) ?? decimal('0'));
  };
  return {
    pool,
    share: {
      inRange: true,
      holds: [part(pool.mintA.address, of(pool.mintAmountA)), part(pool.mintB.address, of(pool.mintAmountB))],
      unclaimed: [],
    },
    apr: feesApr(pool),
    rewards: [],
  };
}

export interface RaydiumPositionsOptions {
  /** The chain says which positions and shares a wallet has; Raydium's API what is in them. */
  readonly accounts: SolanaAccounts;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * What a wallet has in Raydium's pools (ADR 0046): positions with a price range, found from their
 * NFTs, and shares of the full-range pools, found among the wallet's tokens. Shares staked in
 * Raydium's old farms and locked positions are not read.
 */
export class RaydiumPositions implements PositionProvider {
  readonly id = 'raydium';
  readonly protocols = [PROTOCOL] as const;
  readonly #options: RaydiumPositionsOptions;
  readonly #clock: Clock;

  constructor(options: RaydiumPositionsOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  getPositions(request: BalanceRequest): Promise<PositionReport> {
    return readSolana(this.id, request, async (address) => {
      const found = [...(await this.#concentrated(address)), ...(await this.#standard(address))];
      const provenance = { source: this.id, fetchedAt: new Date(this.#clock.now()) };
      return {
        positions: [...Map.groupBy(found, (f) => f.pool.id)].flatMap(([id, shares]) =>
          poolPosition({
            dex: 'Raydium',
            protocol: PROTOCOL,
            pool: id,
            symbols: shares.slice(0, 1).flatMap((f) => tokensOf(f.pool).map(tokenSymbol)),
            shares: shares.map((f) => f.share),
            apr: shares[0]?.apr,
          }),
        ),
        assets: describeTokens(
          found.flatMap((f) => [...tokensOf(f.pool), ...f.rewards]),
          provenance,
        ),
      };
    });
  }

  async #concentrated(address: string): Promise<Found[]> {
    const out: Found[] = [];
    for (const nft of await this.#options.accounts.nftPositions(address, RAYDIUM_CLMM_PROGRAM)) {
      const url = `${RAYDIUM_POSITION_URL}/clmm/position?id=${nft.address}`;
      out.push(concentrated(await this.#get(url, PositionSchema)));
    }
    return out;
  }

  /** The tokens of the wallet that are shares of a pool: only Raydium can tell which ones. */
  async #standard(address: string): Promise<Found[]> {
    const tokens = (await this.#options.accounts.holdings(address)).filter((t) => t.decimals > 0);
    const out: Found[] = [];
    for (const asked of chunk(tokens, TOKENS_PER_CALL)) {
      const url = `${RAYDIUM_API_URL}/pools/info/lps?lps=${asked.map((t) => t.mint).join(',')}`;
      const { data } = await this.#get(url, StandardPoolsSchema);
      const pools = new Map(data.filter((p) => p !== null).map((p) => [p.lpMint.address, p]));
      out.push(
        ...asked.flatMap((token) => {
          const pool = pools.get(token.mint);
          return pool === undefined ? [] : [standard(pool, token)];
        }),
      );
    }
    return out;
  }

  async #get<T>(url: string, schema: z.ZodType<T>): Promise<T> {
    const { http } = this.#options;
    const parsed = schema.safeParse(await http.json({ url }));
    if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'pools');
    return parsed.data;
  }
}
