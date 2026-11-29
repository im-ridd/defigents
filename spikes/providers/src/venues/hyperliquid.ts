import { z } from 'zod';
import { errorText, fetchJson, postJsonInit } from '../http.ts';

const INFO_URL = 'https://api.hyperliquid.xyz/info';
const VOLUME_DAYS = 14;

const num = z.union([z.string(), z.number()]).transform((v) => Number(v));

const ClearinghouseSchema = z.object({
  marginSummary: z.object({ accountValue: num, totalNtlPos: num, totalMarginUsed: num }),
  withdrawable: num,
  assetPositions: z.array(
    z.object({
      position: z.object({
        coin: z.string(),
        szi: num,
        entryPx: num.nullish(),
        positionValue: num,
        unrealizedPnl: num,
        liquidationPx: num.nullish(),
        leverage: z.object({ type: z.string(), value: z.number() }).nullish(),
      }),
    }),
  ),
});

const SpotSchema = z.object({ balances: z.array(z.object({ coin: z.string(), total: num, hold: num })) });
const RoleSchema = z.object({ role: z.string() });
const PerpDexsSchema = z.array(z.object({ name: z.string() }).nullable());
const FeesSchema = z.object({
  dailyUserVlm: z.array(z.object({ date: z.string(), userCross: num, userAdd: num })).nullish(),
  userCrossRate: num.nullish(),
  userAddRate: num.nullish(),
});

export interface PerpPosition {
  dex: string;
  coin: string;
  size: number;
  entryPrice: number | undefined;
  valueUsd: number;
  unrealizedPnl: number;
  liquidationPrice: number | undefined;
  leverage: string | undefined;
}

export interface DexAccount {
  dex: string;
  accountValue: number;
  withdrawable: number;
  marginUsed: number;
}

export interface HyperliquidReport {
  address: string;
  role: string | undefined;
  accounts: DexAccount[];
  positions: PerpPosition[];
  spot: { coin: string; total: number; hold: number }[];
  volume14dUsd: number | undefined;
  takerFeeRate: number | undefined;
  makerFeeRate: number | undefined;
  /** Number of HIP-3 (builder-deployed) perp dexes checked besides the main one. */
  hip3DexesChecked: number;
  errors: string[];
}

function info(body: Record<string, unknown>): Promise<unknown> {
  return fetchJson('hyperliquid', INFO_URL, postJsonInit(body));
}

/** Read-only view of a Hyperliquid account: no key needed, only the master address. */
export async function readHyperliquid(address: string): Promise<HyperliquidReport> {
  const report: HyperliquidReport = {
    address,
    role: undefined,
    accounts: [],
    positions: [],
    spot: [],
    volume14dUsd: undefined,
    takerFeeRate: undefined,
    makerFeeRate: undefined,
    hip3DexesChecked: 0,
    errors: [],
  };
  await attempt(report, 'userRole', async () => {
    report.role = RoleSchema.parse(await info({ type: 'userRole', user: address })).role;
  });
  await attempt(report, 'spot', async () => {
    report.spot = SpotSchema.parse(await info({ type: 'spotClearinghouseState', user: address })).balances;
  });
  await attempt(report, 'fees', () => readFees(report, address));
  await readClearinghouse(report, address, '');
  await attempt(report, 'perpDexs', () => readHip3(report, address));
  return report;
}

async function attempt(report: HyperliquidReport, label: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (error) {
    report.errors.push(`${label}: ${errorText(error)}`);
  }
}

async function readFees(report: HyperliquidReport, address: string): Promise<void> {
  const fees = FeesSchema.parse(await info({ type: 'userFees', user: address }));
  const recent = (fees.dailyUserVlm ?? []).slice(-VOLUME_DAYS);
  report.volume14dUsd = recent.reduce((sum, d) => sum + d.userCross + d.userAdd, 0);
  report.takerFeeRate = fees.userCrossRate ?? undefined;
  report.makerFeeRate = fees.userAddRate ?? undefined;
}

async function readHip3(report: HyperliquidReport, address: string): Promise<void> {
  const dexes = PerpDexsSchema.parse(await info({ type: 'perpDexs' }));
  const names = dexes.flatMap((d) => (d ? [d.name] : []));
  report.hip3DexesChecked = names.length;
  for (const name of names) await readClearinghouse(report, address, name);
}

/** `dex` empty = main Hyperliquid perps; otherwise a HIP-3 dex (e.g. trade.xyz). */
async function readClearinghouse(report: HyperliquidReport, address: string, dex: string): Promise<void> {
  const label = dex || 'hyperliquid';
  await attempt(report, `clearinghouse ${label}`, async () => {
    const body = dex ? { type: 'clearinghouseState', user: address, dex } : { type: 'clearinghouseState', user: address };
    const state = ClearinghouseSchema.parse(await info(body));
    const hasFunds = state.marginSummary.accountValue !== 0 || state.assetPositions.length > 0;
    if (dex === '' || hasFunds) {
      report.accounts.push({
        dex: label,
        accountValue: state.marginSummary.accountValue,
        withdrawable: state.withdrawable,
        marginUsed: state.marginSummary.totalMarginUsed,
      });
    }
    for (const { position } of state.assetPositions) report.positions.push(toPosition(label, position));
  });
}

function toPosition(
  dex: string,
  p: z.infer<typeof ClearinghouseSchema>['assetPositions'][number]['position'],
): PerpPosition {
  return {
    dex,
    coin: p.coin,
    size: p.szi,
    entryPrice: p.entryPx ?? undefined,
    valueUsd: p.positionValue,
    unrealizedPnl: p.unrealizedPnl,
    liquidationPrice: p.liquidationPx ?? undefined,
    leverage: p.leverage ? `${p.leverage.value}x ${p.leverage.type}` : undefined,
  };
}
