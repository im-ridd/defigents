import { decimal, type DecimalString } from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import type { WeightBudget } from './weight.ts';

export type HyperliquidNetwork = 'mainnet' | 'testnet';

/** The venue's API per network: the testnet has its own (fake USDC, same rules). */
export const HYPERLIQUID_API_URLS: Readonly<Record<HyperliquidNetwork, string>> = {
  mainnet: 'https://api.hyperliquid.xyz',
  testnet: 'https://api.hyperliquid-testnet.xyz',
};
export const HYPERLIQUID_INFO_URL = `${HYPERLIQUID_API_URLS.mainnet}/info`;
/** Not documented: the file the leaderboard page of the app loads (ADR 0032). */
export const HYPERLIQUID_LEADERBOARD_URL = 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard';
/** Not documented either: the file the vaults page of the app loads (~14 MB, every vault ever made). */
export const HYPERLIQUID_VAULTS_URL = 'https://stats-data.hyperliquid.xyz/Mainnet/vaults';

/** Weights from the venue's docs: most info requests weigh 20, a few light ones 2. */
const WEIGHT_LIGHT = 2;
const WEIGHT_DEFAULT = 20;
/** Fill lists add 1 weight per 20 items returned. */
const ITEMS_PER_EXTRA_WEIGHT = 20;

const DECIMAL_TEXT = /^-?\d+(?:\.\d+)?$/;
/** Hyperliquid sends numbers as decimal strings; some fields come as JSON numbers. */
const Dec = z
  .union([z.string().regex(DECIMAL_TEXT), z.number().int()])
  .transform((v): DecimalString => decimal(String(v)));

const PositionSchema = z.object({
  position: z.object({
    coin: z.string(),
    szi: Dec,
    entryPx: Dec.nullish(),
    positionValue: Dec,
    unrealizedPnl: Dec,
    liquidationPx: Dec.nullish(),
    leverage: z.object({ value: z.number() }).nullish(),
  }),
});
const ClearinghouseSchema = z.object({
  marginSummary: z.object({ accountValue: Dec, totalMarginUsed: Dec.nullish() }),
  /** What can be withdrawn now (USDC). */
  withdrawable: Dec.nullish(),
  assetPositions: z.array(PositionSchema),
});
export type RawClearinghouse = z.infer<typeof ClearinghouseSchema>;

/** The API wallets an account approved (`extraAgents`): who may trade for it. */
const AgentsSchema = z.array(
  z.object({
    name: z.string().max(200),
    address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    validUntil: z.number().int().nonnegative().nullish(),
  }),
);
export type RawAgent = z.infer<typeof AgentsSchema>[number];

const SpotStateSchema = z.object({
  balances: z.array(z.object({ coin: z.string(), total: Dec, hold: Dec.nullish() })),
});
export type RawSpotState = z.infer<typeof SpotStateSchema>;

const FillSchema = z.object({
  coin: z.string(),
  px: Dec,
  sz: Dec,
  side: z.enum(['A', 'B']),
  time: z.number().int(),
  startPosition: Dec,
  closedPnl: Dec,
  fee: Dec,
  oid: z.number().int(),
  hash: z.string(),
  crossed: z.boolean(),
});
export type RawFill = z.infer<typeof FillSchema>;
const FillsSchema = z.array(FillSchema);

const HistorySchema = z.array(z.tuple([z.number().int(), Dec]));
const PortfolioSchema = z.array(
  z.tuple([z.string(), z.object({ accountValueHistory: HistorySchema, pnlHistory: HistorySchema })]),
);
export type RawPortfolio = z.infer<typeof PortfolioSchema>;

const WindowSchema = z.object({ pnl: Dec, roi: Dec, vlm: Dec });
/** Rows are checked one by one: one odd row never drops the whole leaderboard. */
const LeaderboardRowSchema = z.object({
  ethAddress: z.string(),
  accountValue: Dec,
  displayName: z.string().nullish(),
  windowPerformances: z.array(z.tuple([z.string(), WindowSchema])),
});
export type RawLeaderboardRow = z.infer<typeof LeaderboardRowSchema>;
const LeaderboardSchema = z.object({ leaderboardRows: z.array(z.unknown()) });

/** Vaults are checked one by one too; their daily PnL series are not read. */
const VaultRowSchema = z.object({
  apr: z.number(),
  summary: z.object({
    name: z.string(),
    vaultAddress: z.string(),
    leader: z.string(),
    tvl: Dec,
    isClosed: z.boolean(),
    /** `child` vaults are the strategies of a parent (HLP): deposits go to the parent. */
    relationship: z.object({ type: z.string() }).nullish(),
  }),
});
export type RawVaultRow = z.infer<typeof VaultRowSchema>;

/** Market state of a perp (metaAndAssetCtxs); checked one by one, a delisted coin may lack prices. */
const AssetCtxSchema = z.object({
  funding: Dec,
  openInterest: Dec,
  prevDayPx: Dec,
  dayNtlVlm: Dec,
  markPx: Dec,
});
export type RawAssetCtx = z.infer<typeof AssetCtxSchema>;
const MetaAndCtxsSchema = z.tuple([
  z.object({ universe: z.array(z.object({ name: z.string(), isDelisted: z.boolean().nullish() })) }),
  z.array(z.unknown()),
]);
export interface RawCoinCtx {
  readonly coin: string;
  readonly ctx: RawAssetCtx;
}

/** Funding predicted on each venue for a coin (predictedFundings). */
const VenueFundingSchema = z.object({ fundingRate: Dec, fundingIntervalHours: z.number().positive().nullish() });
const PredictedFundingsSchema = z.array(
  z.tuple([z.string(), z.array(z.tuple([z.string(), VenueFundingSchema.nullable()]))]),
);
export type RawPredictedFundings = z.infer<typeof PredictedFundingsSchema>;

/** The venue serves at most 2000 fills per request and only the 10000 most recent of an address. */
export const FILLS_PER_PAGE = 2000;
export const MAX_FILLS = 10_000;

export interface HyperliquidApiOptions {
  readonly info: HttpClient;
  /** A separate client: the leaderboard file is ~40 MB and needs a longer timeout. */
  readonly stats: HttpClient;
  readonly budget: WeightBudget;
  /** Mainnet unless set; the leaderboard and the vaults exist on the mainnet only. */
  readonly network?: HyperliquidNetwork | undefined;
}

/** Reads of the public Hyperliquid API, each answer checked, within the weight budget. */
export class HyperliquidApi {
  readonly #info: HttpClient;
  readonly #stats: HttpClient;
  readonly #budget: WeightBudget;
  readonly #infoUrl: string;

  constructor(options: HyperliquidApiOptions) {
    this.#info = options.info;
    this.#stats = options.stats;
    this.#budget = options.budget;
    this.#infoUrl = `${HYPERLIQUID_API_URLS[options.network ?? 'mainnet']}/info`;
  }

  get service(): string {
    return this.#info.service;
  }

  async #call<T>(
    body: { readonly type: string } & Record<string, unknown>,
    weight: number,
    schema: z.ZodType<T>,
  ): Promise<T> {
    await this.#budget.reserve(weight);
    const raw = await this.#info.json({ url: this.#infoUrl, method: 'POST', body });
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#info.service, 'invalid-response', body.type);
    return parsed.data;
  }

  clearinghouse(user: string): Promise<RawClearinghouse> {
    return this.#call({ type: 'clearinghouseState', user }, WEIGHT_LIGHT, ClearinghouseSchema);
  }

  agents(user: string): Promise<RawAgent[]> {
    return this.#call({ type: 'extraAgents', user }, WEIGHT_LIGHT, AgentsSchema);
  }

  spotState(user: string): Promise<RawSpotState> {
    return this.#call({ type: 'spotClearinghouseState', user }, WEIGHT_LIGHT, SpotStateSchema);
  }

  /** One page of fills from `startTime`, oldest first; partial fills at the same time merged. */
  async fillsPage(user: string, startTime: number): Promise<RawFill[]> {
    const fills = await this.#call(
      { type: 'userFillsByTime', user, startTime, aggregateByTime: true },
      WEIGHT_DEFAULT,
      FillsSchema,
    );
    this.#budget.charge(Math.floor(fills.length / ITEMS_PER_EXTRA_WEIGHT));
    return fills;
  }

  portfolio(user: string): Promise<RawPortfolio> {
    return this.#call({ type: 'portfolio', user }, WEIGHT_DEFAULT, PortfolioSchema);
  }

  /** Every listed perp with its market state; delisted coins and odd rows are left out. */
  async marketContexts(): Promise<RawCoinCtx[]> {
    const [meta, ctxs] = await this.#call({ type: 'metaAndAssetCtxs' }, WEIGHT_DEFAULT, MetaAndCtxsSchema);
    return meta.universe.flatMap((asset, i) => {
      const ctx = AssetCtxSchema.safeParse(ctxs[i]);
      return asset.isDelisted === true || !ctx.success ? [] : [{ coin: asset.name, ctx: ctx.data }];
    });
  }

  /** Funding predicted on Hyperliquid, Binance and Bybit for each coin. */
  predictedFundings(): Promise<RawPredictedFundings> {
    return this.#call({ type: 'predictedFundings' }, WEIGHT_DEFAULT, PredictedFundingsSchema);
  }

  /** Every ranked trader; rows that do not match the expected shape are left out. */
  async leaderboard(): Promise<RawLeaderboardRow[]> {
    const raw = await this.#stats.json({ url: HYPERLIQUID_LEADERBOARD_URL });
    const parsed = LeaderboardSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#stats.service, 'invalid-response', 'leaderboard');
    return parsed.data.leaderboardRows.flatMap((row) => {
      const checked = LeaderboardRowSchema.safeParse(row);
      return checked.success ? [checked.data] : [];
    });
  }

  /** Every vault ever made, open or closed; rows that do not match the expected shape are left out. */
  async vaults(): Promise<RawVaultRow[]> {
    const raw = await this.#stats.json({ url: HYPERLIQUID_VAULTS_URL });
    const parsed = z.array(z.unknown()).safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#stats.service, 'invalid-response', 'vaults');
    return parsed.data.flatMap((row) => {
      const checked = VaultRowSchema.safeParse(row);
      return checked.success ? [checked.data] : [];
    });
  }
}
