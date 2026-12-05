import { z } from 'zod';
import { fetchJson, postJsonInit, sleep } from '../http.ts';

/**
 * Hyperliquid public data for the smart-money spike. No key: everything is read by address.
 * The info API allows 1200 weight per minute per IP; most calls weigh 20, and fills and candles
 * add 1 per 20 (fills) or 60 (candles) items returned. We stay under 1000 to leave room.
 */
const INFO_URL = 'https://api.hyperliquid.xyz/info';
const LEADERBOARD_URL = 'https://stats-data.hyperliquid.xyz/Mainnet/leaderboard';
const WEIGHT_PER_MINUTE = 1000;

const used: { at: number; weight: number }[] = [];
let totalWeight = 0;

async function reserve(weight: number): Promise<void> {
  for (;;) {
    const now = Date.now();
    while (used.length > 0 && now - (used[0]?.at ?? now) > 60_000) used.shift();
    const inWindow = used.reduce((s, u) => s + u.weight, 0);
    if (inWindow + weight <= WEIGHT_PER_MINUTE) {
      used.push({ at: now, weight });
      totalWeight += weight;
      return;
    }
    await sleep(1000);
  }
}

function charge(weight: number): void {
  if (weight <= 0) return;
  used.push({ at: Date.now(), weight });
  totalWeight += weight;
}

export function hlWeightUsed(): number {
  return totalWeight;
}

async function info(body: Record<string, unknown>, baseWeight = 20): Promise<unknown> {
  await reserve(baseWeight);
  return fetchJson('hyperliquid', INFO_URL, postJsonInit(body), 60_000);
}

const num = z.union([z.string(), z.number()]).transform((v) => Number(v));

const WindowSchema = z.object({ pnl: num, roi: num, vlm: num });
const LeaderboardSchema = z.object({
  leaderboardRows: z.array(
    z.object({
      ethAddress: z.string(),
      accountValue: num,
      displayName: z.string().nullable(),
      windowPerformances: z.array(z.tuple([z.string(), WindowSchema])),
    }),
  ),
});

export interface LeaderboardRow {
  address: string;
  displayName: string | null;
  accountValue: number;
  windows: Record<'day' | 'week' | 'month' | 'allTime', { pnl: number; roi: number; vlm: number }>;
}

export async function fetchLeaderboard(): Promise<LeaderboardRow[]> {
  const raw = LeaderboardSchema.parse(await fetchJson('hyperliquid-stats', LEADERBOARD_URL, {}, 180_000));
  const empty = { pnl: 0, roi: 0, vlm: 0 };
  return raw.leaderboardRows.map((r) => {
    const w = Object.fromEntries(r.windowPerformances);
    return {
      address: r.ethAddress.toLowerCase(),
      displayName: r.displayName,
      accountValue: r.accountValue,
      windows: {
        day: w['day'] ?? empty,
        week: w['week'] ?? empty,
        month: w['month'] ?? empty,
        allTime: w['allTime'] ?? empty,
      },
    };
  });
}

const FillSchema = z.object({
  coin: z.string(),
  px: num,
  sz: num,
  side: z.enum(['A', 'B']),
  time: z.number(),
  startPosition: num,
  dir: z.string(),
  closedPnl: num,
  fee: num,
  feeToken: z.string(),
  crossed: z.boolean(),
  cloid: z.string().nullish(),
  twapId: z.number().nullish(),
});
export type Fill = z.infer<typeof FillSchema>;

const MAX_FILLS_PER_PAGE = 2000;
/** Hyperliquid serves only the 10000 most recent fills of an address. */
const MAX_FILLS = 10_000;

export interface FillsResult {
  fills: Fill[];
  /** True when the address has more fills in the window than Hyperliquid serves. */
  truncated: boolean;
}

/** Fills since `startTime`, oldest first, merging partial fills of the same order (aggregateByTime). */
export async function fetchFills(user: string, startTime: number): Promise<FillsResult> {
  const fills: Fill[] = [];
  let from = startTime;
  for (;;) {
    const raw = await info({ type: 'userFillsByTime', user, startTime: from, aggregateByTime: true });
    const page = z.array(FillSchema).parse(raw);
    charge(Math.floor(page.length / 20));
    fills.push(...page);
    if (page.length < MAX_FILLS_PER_PAGE) return { fills: dedupe(fills), truncated: false };
    if (fills.length >= MAX_FILLS) return { fills: dedupe(fills), truncated: true };
    from = Math.max(...page.map((f) => f.time)) + 1;
  }
}

function dedupe(fills: Fill[]): Fill[] {
  const seen = new Set<string>();
  return fills
    .filter((f) => {
      const key = `${f.time}:${f.coin}:${f.px}:${f.sz}:${f.side}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.time - b.time);
}

const HistorySchema = z.array(z.tuple([z.number(), num]));
const PortfolioSchema = z.array(
  z.tuple([z.string(), z.object({ accountValueHistory: HistorySchema, pnlHistory: HistorySchema, vlm: num })]),
);
export type PortfolioWindow = { accountValueHistory: [number, number][]; pnlHistory: [number, number][]; vlm: number };

export async function fetchPortfolio(user: string): Promise<Map<string, PortfolioWindow>> {
  return new Map(PortfolioSchema.parse(await info({ type: 'portfolio', user })));
}

const ClearinghouseSchema = z.object({
  marginSummary: z.object({ accountValue: num, totalNtlPos: num }),
  assetPositions: z.array(z.object({ position: z.object({ coin: z.string(), szi: num, positionValue: num }) })),
});

export async function fetchOpenPositions(user: string): Promise<z.infer<typeof ClearinghouseSchema>> {
  return ClearinghouseSchema.parse(await info({ type: 'clearinghouseState', user }, 2));
}

const RoleSchema = z.object({ role: z.string() });

export async function fetchRole(user: string): Promise<string> {
  return RoleSchema.parse(await info({ type: 'userRole', user }, 60)).role;
}

const CandleSchema = z.object({ t: z.number(), T: z.number(), o: num, c: num });
export type Candle = z.infer<typeof CandleSchema>;

/** 5-minute candles: Hyperliquid keeps the last 5000, about 17 days. */
export async function fetchCandles(coin: string, startTime: number, endTime: number): Promise<Candle[]> {
  const raw = await info({ type: 'candleSnapshot', req: { coin, interval: '5m', startTime, endTime } });
  const candles = z.array(CandleSchema).parse(raw);
  charge(Math.floor(candles.length / 60));
  return candles.sort((a, b) => a.t - b.t);
}
