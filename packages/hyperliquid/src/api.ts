import { decimal, type DecimalString } from '@defigents/core';
import { ProviderError, type HttpClient, type WeightBudget } from '@defigents/providers';
import { z } from 'zod';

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
/** Candle lists add 1 weight per 60 items returned. */
const CANDLES_PER_EXTRA_WEIGHT = 60;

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

/** One candle: its start (`t`, milliseconds), its prices and its volume (`v`, in coins) as decimal strings. */
const CandleSchema = z.object({
  t: z.number().int().nonnegative(),
  o: Dec,
  h: Dec,
  l: Dec,
  c: Dec,
  v: Dec,
});
export type RawCandle = z.infer<typeof CandleSchema>;

/** One hourly funding of a perp, as settled (`time`, milliseconds, a little after the hour). */
const MarketFundingSchema = z.object({ coin: z.string(), fundingRate: Dec, time: z.number().int().nonnegative() });
export type RawMarketFunding = z.infer<typeof MarketFundingSchema>;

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

/** The first 20 prices of each side of a book (l2Book), the best first. */
const BookLevelSchema = z.object({ px: Dec, sz: Dec }).transform((l) => ({ price: l.px, size: l.sz }));
const BookSchema = z.object({ levels: z.tuple([z.array(BookLevelSchema), z.array(BookLevelSchema)]) });
export type RawBook = z.infer<typeof BookSchema>['levels'];

/** Funding predicted on each venue for a coin (predictedFundings). */
const VenueFundingSchema = z.object({ fundingRate: Dec, fundingIntervalHours: z.number().positive().nullish() });
const PredictedFundingsSchema = z.array(
  z.tuple([z.string(), z.array(z.tuple([z.string(), VenueFundingSchema.nullable()]))]),
);
export type RawPredictedFundings = z.infer<typeof PredictedFundingsSchema>;

/** The perp markets: an asset's index in `universe` is its id in actions. */
const MetaSchema = z.object({
  universe: z.array(
    z.object({
      name: z.string().min(1).max(40),
      szDecimals: z.number().int().min(0).max(10),
      maxLeverage: z.number().int().min(1).max(200),
      onlyIsolated: z.boolean().nullish(),
      isDelisted: z.boolean().nullish(),
    }),
  ),
});
export type RawMeta = z.infer<typeof MetaSchema>;

const CLOID = /^0x[0-9a-fA-F]{32}$/;
const OpenOrderSchema = z.object({
  coin: z.string(),
  side: z.enum(['A', 'B']),
  limitPx: Dec,
  sz: Dec,
  origSz: Dec,
  oid: z.number().int().nonnegative(),
  timestamp: z.number().int(),
  isTrigger: z.boolean().nullish(),
  triggerPx: Dec.nullish(),
  reduceOnly: z.boolean().nullish(),
  orderType: z.string().nullish(),
  triggerCondition: z.string().nullish(),
  cloid: z.string().regex(CLOID).nullish(),
});
export type RawOpenOrder = z.infer<typeof OpenOrderSchema>;

/** An order of the account in its last state, or in one it went through. */
const PastOrderSchema = z.object({
  order: OpenOrderSchema,
  status: z.string(),
  statusTimestamp: z.number().int(),
});
export type RawPastOrder = z.infer<typeof PastOrderSchema>;

/** `orderStatus` by client id: the order and its state, or `unknownOid`. */
const OrderStatusSchema = z.union([
  z.object({ status: z.literal('unknownOid') }),
  z.object({
    status: z.literal('order'),
    order: z.object({
      order: z.object({ oid: z.number().int().nonnegative(), coin: z.string(), cloid: z.string().nullish() }),
      status: z.string().min(1).max(60),
      statusTimestamp: z.number().int().nullish(),
    }),
  }),
]);
export type RawOrderStatus = z.infer<typeof OrderStatusSchema>;

/** A fill of the account, one per match (not merged): `tid` is the trade's id. */
const AccountFillSchema = z.object({
  coin: z.string(),
  px: Dec,
  sz: Dec,
  side: z.enum(['A', 'B']),
  time: z.number().int(),
  dir: z.string(),
  closedPnl: Dec,
  fee: Dec,
  oid: z.number().int().nonnegative(),
  tid: z.number().int().nonnegative(),
  cloid: z.string().regex(CLOID).nullish(),
  liquidation: z.object({ liquidatedUser: z.string().nullish() }).nullish(),
});
export type RawAccountFill = z.infer<typeof AccountFillSchema>;

const FundingSchema = z.object({
  time: z.number().int(),
  delta: z.object({
    type: z.string(),
    coin: z.string().optional(),
    usdc: Dec.optional(),
    szi: Dec.optional(),
    fundingRate: Dec.optional(),
  }),
});
export type RawFunding = z.infer<typeof FundingSchema>;

/** A movement of the account that is no trade nor funding: deposits, withdrawals, transfers… */
const LedgerUpdateSchema = z.object({
  time: z.number().int(),
  delta: z.object({ type: z.string(), usdc: Dec.nullish() }),
});
export type RawLedgerUpdate = z.infer<typeof LedgerUpdateSchema>;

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

  /** A perp's candles between two times (milliseconds), oldest first: at most the last 5000. */
  async candles(coin: string, interval: string, startTime: number, endTime: number): Promise<RawCandle[]> {
    const candles = await this.#call(
      { type: 'candleSnapshot', req: { coin, interval, startTime, endTime } },
      WEIGHT_DEFAULT,
      z.array(CandleSchema),
    );
    this.#budget.charge(Math.floor(candles.length / CANDLES_PER_EXTRA_WEIGHT));
    return candles;
  }

  /** A perp's settled hourly fundings between two times (milliseconds), oldest first: at most 500. */
  async fundingHistory(coin: string, startTime: number, endTime: number): Promise<RawMarketFunding[]> {
    const rates = await this.#call(
      { type: 'fundingHistory', coin, startTime, endTime },
      WEIGHT_DEFAULT,
      z.array(MarketFundingSchema),
    );
    this.#budget.charge(Math.floor(rates.length / ITEMS_PER_EXTRA_WEIGHT));
    return rates;
  }

  meta(): Promise<RawMeta> {
    return this.#call({ type: 'meta' }, WEIGHT_DEFAULT, MetaSchema);
  }

  /** Open orders with their trigger, reduce-only and client id. */
  async openOrders(user: string): Promise<RawOpenOrder[]> {
    const orders = await this.#call({ type: 'frontendOpenOrders', user }, WEIGHT_DEFAULT, z.array(OpenOrderSchema));
    this.#budget.charge(Math.floor(orders.length / ITEMS_PER_EXTRA_WEIGHT));
    return orders;
  }

  /** The last orders of the account, open ones too, with what became of them: at most 2000. */
  async pastOrders(user: string): Promise<RawPastOrder[]> {
    const orders = await this.#call({ type: 'historicalOrders', user }, WEIGHT_DEFAULT, z.array(PastOrderSchema));
    this.#budget.charge(Math.floor(orders.length / ITEMS_PER_EXTRA_WEIGHT));
    return orders;
  }

  /** One order by its client id (`0x` and 32 hex digits) or its venue id. */
  orderStatus(user: string, id: string | number): Promise<RawOrderStatus> {
    return this.#call({ type: 'orderStatus', user, oid: id }, WEIGHT_LIGHT, OrderStatusSchema);
  }

  /** One page of the account's own fills from `startTime`, oldest first, each match on its own. */
  async accountFillsPage(user: string, startTime: number): Promise<RawAccountFill[]> {
    const fills = await this.#call(
      { type: 'userFillsByTime', user, startTime, aggregateByTime: false },
      WEIGHT_DEFAULT,
      z.array(AccountFillSchema),
    );
    this.#budget.charge(Math.floor(fills.length / ITEMS_PER_EXTRA_WEIGHT));
    return fills;
  }

  /** One page of the account's funding payments from `startTime` (at most 500), oldest first. */
  async fundingPage(user: string, startTime: number): Promise<RawFunding[]> {
    const payments = await this.#call({ type: 'userFunding', user, startTime }, WEIGHT_DEFAULT, z.array(FundingSchema));
    this.#budget.charge(Math.floor(payments.length / ITEMS_PER_EXTRA_WEIGHT));
    return payments;
  }

  /** What went in and out of the account from `startTime`, trades and funding apart, oldest first. */
  async ledgerUpdates(user: string, startTime: number): Promise<RawLedgerUpdate[]> {
    const updates = await this.#call(
      { type: 'userNonFundingLedgerUpdates', user, startTime },
      WEIGHT_DEFAULT,
      z.array(LedgerUpdateSchema),
    );
    this.#budget.charge(Math.floor(updates.length / ITEMS_PER_EXTRA_WEIGHT));
    return updates;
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

  /** A perp's order book: bids, then asks. */
  async book(coin: string): Promise<RawBook> {
    return (await this.#call({ type: 'l2Book', coin }, WEIGHT_LIGHT, BookSchema)).levels;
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
