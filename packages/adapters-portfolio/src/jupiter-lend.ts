import {
  compareDecimals,
  decimal,
  divideDecimals,
  isZero,
  multiplyDecimals,
  parseUnits,
  valueOf,
  type AssetInfo,
  type BalanceRequest,
  type ChainId,
  type DecimalString,
  type Position,
  type PositionHealth,
  type PositionProvider,
  type PositionReport,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { SOLANA_MAINNET } from '@defigents/solana';
import { z } from 'zod';
import { baseUnits, DecimalText, FACTOR_PLACES, readSolana, solanaAsset, usdAmount } from './solana-defi.ts';

export const JUPITER_LEND_URL = 'https://api.jup.ag/lend/v1';
/** Loans are listed per market; the deposits of Earn are in one. */
const MARKETS = ['main', 'ethena'] as const;
const PROTOCOL = 'jupiter-lend';

const RawAmount = z.string().regex(/^\d+$/);
const TokenSchema = z.object({
  address: z.string(),
  uiSymbol: z.string().nullish(),
  name: z.string().nullish(),
  decimals: z.number().int().min(0).max(30),
  logoUrl: z.string().nullish(),
  price: DecimalText.nullish(),
});
type Token = z.infer<typeof TokenSchema>;

/** Rates in hundredths of a percent, thresholds in thousandths. */
const Rate = z.union([RawAmount, z.string().regex(/^-\d+$/)]);

const EarnSchema = z.array(
  z.object({ token: z.object({ asset: TokenSchema, totalRate: Rate }), underlyingAssets: RawAmount }),
);
type Earn = z.infer<typeof EarnSchema>;
const LoansSchema = z.array(
  z.object({
    id: z.number().int(),
    vaultId: z.number().int(),
    supply: RawAmount,
    borrow: RawAmount,
    vault: z.object({
      supplyToken: TokenSchema,
      borrowToken: TokenSchema,
      supplyRate: Rate,
      borrowRate: Rate,
      liquidationThreshold: RawAmount,
    }),
  }),
);
type Loan = z.infer<typeof LoansSchema>[number];

const percent = (rate: string): DecimalString => multiplyDecimals(decimal(rate), decimal('0.01'));

function healthOf(loan: Loan): PositionHealth | undefined {
  const { supplyToken, borrowToken, liquidationThreshold } = loan.vault;
  if (!supplyToken.price || !borrowToken.price) return undefined;
  const collateral = valueOf(baseUnits(loan.supply, supplyToken.decimals), supplyToken.price);
  const debt = valueOf(baseUnits(loan.borrow, borrowToken.decimals), borrowToken.price);
  const limit = multiplyDecimals(collateral, multiplyDecimals(decimal(liquidationThreshold), decimal('0.001')));
  const factor = compareDecimals(debt, decimal('0')) > 0 ? divideDecimals(limit, debt, FACTOR_PLACES) : undefined;
  return {
    collateralUsd: usdAmount(collateral),
    debtUsd: usdAmount(debt),
    factor: factor === undefined ? undefined : parseUnits(factor, FACTOR_PLACES),
  };
}

/** Closed loans stay in the list with nothing in them. */
function loanPosition(market: string, loan: Loan): Position[] {
  const { supplyToken, borrowToken, supplyRate, borrowRate } = loan.vault;
  const lines = [
    { role: 'supplied' as const, token: supplyToken, raw: loan.supply, rate: supplyRate },
    { role: 'borrowed' as const, token: borrowToken, raw: loan.borrow, rate: borrowRate },
  ]
    .map(({ role, token, raw, rate }) => ({
      role,
      assetId: solanaAsset(token.address),
      amount: baseUnits(raw, token.decimals),
      apr: percent(rate),
    }))
    .filter((l) => !isZero(l.amount));
  if (lines.length === 0) return [];
  return [
    {
      chainId: SOLANA_MAINNET,
      key: `jupiter-lend/${market}/${String(loan.vaultId)}/${String(loan.id)}`,
      kind: 'lending',
      protocol: PROTOCOL,
      label: `Jupiter Lend ${supplyToken.uiSymbol ?? ''}/${borrowToken.uiSymbol ?? ''}`,
      lines,
      entries: [],
      health: healthOf(loan),
    },
  ];
}

/** Every deposit of Jupiter Lend Earn, as one position. */
function earnPosition(earn: Earn): Position[] {
  const deposits = earn.filter((e) => BigInt(e.underlyingAssets) > 0n);
  if (deposits.length === 0) return [];
  return [
    {
      chainId: SOLANA_MAINNET,
      key: 'jupiter-lend/earn',
      kind: 'lending',
      protocol: PROTOCOL,
      label: 'Jupiter Lend Earn',
      lines: deposits.map(({ token, underlyingAssets }) => ({
        role: 'supplied',
        assetId: solanaAsset(token.asset.address),
        amount: baseUnits(underlyingAssets, token.asset.decimals),
        apr: percent(token.totalRate),
      })),
      entries: [],
    },
  ];
}

export interface JupiterLendPositionsOptions {
  readonly http: HttpClient;
  /** Optional: without a key the API answers more slowly. */
  readonly apiKey?: string | undefined;
  readonly clock?: Clock | undefined;
}

/**
 * Deposits and loans on Jupiter Lend (ADR 0046), from Jupiter's API: exact amounts, the rates of
 * each vault, and the health of each loan from the vault's liquidation threshold.
 */
export class JupiterLendPositions implements PositionProvider {
  readonly id = 'jupiter-lend';
  readonly protocols = [PROTOCOL] as const;
  readonly #options: JupiterLendPositionsOptions;
  readonly #clock: Clock;

  constructor(options: JupiterLendPositionsOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  getPositions(request: BalanceRequest): Promise<PositionReport> {
    return readSolana(this.id, request, async (address) => {
      const user = encodeURIComponent(address);
      const earn = await this.#get(`/earn/positions?users=${user}`, EarnSchema);
      const positions = earnPosition(earn);
      const tokens = earn.filter((e) => BigInt(e.underlyingAssets) > 0n).map((e) => e.token.asset);
      for (const market of MARKETS) {
        for (const loan of await this.#get(`/borrow/positions?users=${user}&market=${market}`, LoansSchema)) {
          const position = loanPosition(market, loan);
          positions.push(...position);
          if (position.length > 0) tokens.push(loan.vault.supplyToken, loan.vault.borrowToken);
        }
      }
      return { positions, assets: tokens.map((t) => this.#asset(t)) };
    });
  }

  #asset(token: Token): AssetInfo {
    return {
      assetId: solanaAsset(token.address),
      decimals: token.decimals,
      symbol: token.uiSymbol ?? undefined,
      name: token.name ?? undefined,
      logoUrl: token.logoUrl ?? undefined,
      provenance: { source: this.id, fetchedAt: new Date(this.#clock.now()) },
    };
  }

  async #get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const { http, apiKey } = this.#options;
    const headers: Record<string, string> = apiKey === undefined ? {} : { 'x-api-key': apiKey };
    const parsed = schema.safeParse(await http.json({ url: `${JUPITER_LEND_URL}${path}`, headers }));
    if (!parsed.success) throw new ProviderError(http.service, 'invalid-response', 'lend positions');
    return parsed.data;
  }
}
