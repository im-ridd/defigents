import {
  compareDecimals,
  CURVE_WINDOWS,
  decimal,
  decimalFromNumber,
  HYPERLIQUID,
  InvalidIdentifierError,
  multiplyDecimals,
  perpAssetId,
  traderAddress,
  type ChainId,
  type CurvePoint,
  type CurveWindow,
  type DecimalString,
  type LeaderboardEntry,
  type PerpAccount,
  type PerpAccountReader,
  type PerpCurves,
  type PerpFill,
  type PerpFillPage,
  type PerpPosition,
  type PerpVault,
  type TraderAddress,
  type TraderLeaderboardProvider,
  type VaultListProvider,
  type WindowStats,
} from '@defigents/core';
import { systemClock, type Clock } from '@defigents/providers';
import {
  FILLS_PER_PAGE,
  MAX_FILLS,
  type HyperliquidApi,
  type RawClearinghouse,
  type RawFill,
  type RawLeaderboardRow,
  type RawPortfolio,
  type RawVaultRow,
} from './api.ts';

export interface HyperliquidOptions {
  /** Adapter id, e.g. `hyperliquid`. */
  readonly id: string;
  readonly api: HyperliquidApi;
  readonly clock?: Clock | undefined;
}

const ZERO = decimal('0');

/** Spot pairs are `@107` or `PURR/USDC`: everything else is a perp market, HIP-3 included. */
export function isPerpCoin(coin: string): boolean {
  return !coin.startsWith('@') && !coin.includes('/');
}

/** A coin whose name CAIP-19 cannot hold is left out rather than failing the whole answer. */
export function assetOf(coin: string): ReturnType<typeof perpAssetId> | undefined {
  try {
    return perpAssetId(HYPERLIQUID, coin);
  } catch (error) {
    if (error instanceof InvalidIdentifierError) return undefined;
    throw error;
  }
}

function abs(value: DecimalString): DecimalString {
  return compareDecimals(value, ZERO) < 0 ? multiplyDecimals(value, decimal('-1')) : value;
}

function toFill(raw: RawFill): PerpFill | undefined {
  const asset = isPerpCoin(raw.coin) ? assetOf(raw.coin) : undefined;
  if (!asset) return undefined;
  return {
    asset,
    time: new Date(raw.time),
    side: raw.side === 'B' ? 'buy' : 'sell',
    size: raw.sz,
    price: raw.px,
    startPosition: raw.startPosition,
    closedPnl: raw.closedPnl,
    fee: raw.fee,
    orderId: String(raw.oid),
    hash: raw.hash,
    taker: raw.crossed,
  };
}

/** The venue's window names for perps only (the plain ones include spot). */
const PERP_WINDOWS: Readonly<Record<CurveWindow, string>> = {
  day: 'perpDay',
  week: 'perpWeek',
  month: 'perpMonth',
  allTime: 'perpAllTime',
};

function curve(raw: RawPortfolio, window: CurveWindow): CurvePoint[] {
  const entry = raw.find(([name]) => name === PERP_WINDOWS[window])?.[1];
  if (!entry) return [];
  const values = new Map(entry.accountValueHistory.map(([time, value]) => [time, value]));
  return entry.pnlHistory.flatMap(([time, pnl]) => {
    const accountValue = values.get(time);
    return accountValue === undefined ? [] : [{ time: new Date(time), accountValue, pnl }];
  });
}

/** A trader's perp account on Hyperliquid, read by address from the public `info` API. */
/** The open positions of the main perp market; closed ones (size 0) and odd coins left out. */
export function positionsOf(raw: RawClearinghouse): PerpPosition[] {
  return raw.assetPositions.flatMap(({ position: p }): PerpPosition[] => {
    const asset = assetOf(p.coin);
    const side = compareDecimals(p.szi, ZERO);
    if (!asset || side === 0) return [];
    return [
      {
        asset,
        side: side < 0 ? 'short' : 'long',
        size: abs(p.szi),
        entryPrice: p.entryPx ?? undefined,
        value: p.positionValue,
        unrealizedPnl: p.unrealizedPnl,
        leverage: p.leverage?.value,
        liquidationPrice: p.liquidationPx ?? undefined,
      },
    ];
  });
}

export class HyperliquidAccounts implements PerpAccountReader {
  readonly id: string;
  readonly venue: ChainId = HYPERLIQUID;
  readonly #api: HyperliquidApi;
  readonly #clock: Clock;

  constructor(options: HyperliquidOptions) {
    this.id = options.id;
    this.#api = options.api;
    this.#clock = options.clock ?? systemClock;
  }

  /** Main perp market only: HIP-3 positions need one more request per deployer. */
  async account(address: TraderAddress): Promise<PerpAccount> {
    const raw = await this.#api.clearinghouse(address);
    return {
      venue: HYPERLIQUID,
      address,
      accountValue: raw.marginSummary.accountValue,
      positions: positionsOf(raw),
      provenance: { source: this.id, fetchedAt: new Date(this.#clock.now()) },
    };
  }

  /**
   * Perp fills from `since`, oldest first, page after page. The venue keeps only the 10000 most
   * recent fills of an address: past that the page is marked truncated.
   */
  async fills(address: TraderAddress, since: Date): Promise<PerpFillPage> {
    const raw: RawFill[] = [];
    let from = since.getTime();
    for (;;) {
      const page = await this.#api.fillsPage(address, from);
      raw.push(...page);
      if (page.length < FILLS_PER_PAGE) break;
      if (raw.length >= MAX_FILLS) return { fills: this.#perp(raw), truncated: true };
      from = Math.max(...page.map((f) => f.time)) + 1;
    }
    return { fills: this.#perp(raw), truncated: false };
  }

  #perp(raw: readonly RawFill[]): PerpFill[] {
    return raw.flatMap((f) => toFill(f) ?? []).sort((a, b) => a.time.getTime() - b.time.getTime());
  }

  async curves(address: TraderAddress): Promise<PerpCurves> {
    const raw = await this.#api.portfolio(address);
    const entries = CURVE_WINDOWS.map((window) => [window, curve(raw, window)] as const);
    return Object.fromEntries(entries) as Record<CurveWindow, CurvePoint[]>;
  }
}

const EMPTY_WINDOW: WindowStats = { pnl: ZERO, roi: ZERO, volume: ZERO };

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function toEntry(row: RawLeaderboardRow): LeaderboardEntry | undefined {
  if (!EVM_ADDRESS.test(row.ethAddress)) return undefined;
  const address = traderAddress(row.ethAddress);
  const windows = new Map(row.windowPerformances);
  const stats = (name: CurveWindow): WindowStats => {
    const w = windows.get(name);
    return w ? { pnl: w.pnl, roi: w.roi, volume: w.vlm } : EMPTY_WINDOW;
  };
  return {
    address,
    displayName: row.displayName ?? undefined,
    accountValue: row.accountValue,
    windows: { day: stats('day'), week: stats('week'), month: stats('month'), allTime: stats('allTime') },
  };
}

/** The public Hyperliquid leaderboard: every trader who opted in, with PnL, ROI and volume. */
export class HyperliquidLeaderboard implements TraderLeaderboardProvider {
  readonly id: string;
  readonly venue: ChainId = HYPERLIQUID;
  readonly #api: HyperliquidApi;

  constructor(options: HyperliquidOptions) {
    this.id = options.id;
    this.#api = options.api;
  }

  async leaderboard(): Promise<readonly LeaderboardEntry[]> {
    return (await this.#api.leaderboard()).flatMap((row) => toEntry(row) ?? []);
  }
}

/** The return is a JSON float: kept to four decimals of a fraction (0.01%). */
const APR_UNIT = 10_000;

function toVault(row: RawVaultRow): PerpVault | undefined {
  const { summary } = row;
  if (summary.isClosed || summary.relationship?.type === 'child') return undefined;
  if (!EVM_ADDRESS.test(summary.vaultAddress) || !EVM_ADDRESS.test(summary.leader)) return undefined;
  const name = summary.name.trim();
  if (name === '') return undefined;
  return {
    address: traderAddress(summary.vaultAddress),
    name,
    leader: traderAddress(summary.leader),
    tvl: summary.tvl,
    apr: decimalFromNumber(Math.round(row.apr * APR_UNIT) / APR_UNIT),
  };
}

/** Open Hyperliquid vaults anyone can deposit in; the strategies inside HLP are left out. */
export class HyperliquidVaults implements VaultListProvider {
  readonly id: string;
  readonly venue: ChainId = HYPERLIQUID;
  readonly #api: HyperliquidApi;

  constructor(options: HyperliquidOptions) {
    this.id = options.id;
    this.#api = options.api;
  }

  async vaults(): Promise<readonly PerpVault[]> {
    const seen = new Set<string>();
    return (await this.#api.vaults()).flatMap((row) => {
      const vault = toVault(row);
      if (vault === undefined || seen.has(vault.address)) return [];
      seen.add(vault.address);
      return [vault];
    });
  }
}
