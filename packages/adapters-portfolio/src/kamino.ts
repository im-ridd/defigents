import {
  compareDecimals,
  decimal,
  divideDecimals,
  parseUnits,
  sumDecimals,
  type AssetInfo,
  type BalanceRequest,
  type ChainId,
  type DecimalString,
  type Position,
  type PositionHealth,
  type PositionLine,
  type PositionProvider,
  type PositionReport,
  type PositionRole,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { SOLANA_MAINNET } from '@defigents/solana';
import { z } from 'zod';
import {
  DecimalText,
  FACTOR_PLACES,
  percentOf,
  readSolana,
  solanaAsset,
  tokenAmount,
  usdAmount,
} from './solana-defi.ts';

export const KAMINO_BASE_URL = 'https://api.kamino.finance';
/** Rates move slowly: one reading per market or vault this often, shared by every wallet. */
const RATES_MS = 30 * 60_000;
const ZERO = decimal('0');

const TokenSchema = z.object({
  mint: z.string(),
  symbol: z.string().nullish(),
  amount: DecimalText,
});
type Token = z.infer<typeof TokenSchema>;
const ReserveTokenSchema = TokenSchema.extend({ reserve: z.string(), farmRewardsApy: DecimalText.nullish() });

const LoanSchema = z.object({
  obligation: z.string(),
  market: z.string(),
  ltv: DecimalText,
  liquidationLtv: DecimalText,
  totalDepositValue: DecimalText,
  totalBorrowValue: DecimalText,
  netApy: DecimalText.nullish(),
  deposits: z.array(ReserveTokenSchema),
  borrows: z.array(ReserveTokenSchema),
});
type Loan = z.infer<typeof LoanSchema>;

const VaultSchema = z.object({
  vault: z.string(),
  tokenMint: z.string(),
  symbol: z.string().nullish(),
  name: z.string().nullish(),
  amount: DecimalText,
});
type Vault = z.infer<typeof VaultSchema>;

const LiquiditySchema = z.object({ strategy: z.string(), tokenA: TokenSchema, tokenB: TokenSchema });
const StakeSchema = TokenSchema.extend({ farm: z.string() });
const TicketSchema = z.object({
  ticket: z.string(),
  tokenMint: z.string().nullable(),
  symbol: z.string().nullish(),
  amount: DecimalText.nullable(),
});

/** The sections holding positions; open withdrawal tickets are apart: their errors lose no position. */
const PRODUCTS = ['lending', 'multiply', 'leverage', 'liquidity', 'earn', 'privateCredit', 'staking'] as const;
const SectionSchema = z.object({ errors: z.array(z.unknown()) });
const PortfolioSchema = z.object({
  sections: z.record(z.string(), SectionSchema),
  lending: z.array(LoanSchema),
  multiply: z.array(LoanSchema),
  leverage: z.array(LoanSchema),
  liquidity: z.array(LiquiditySchema),
  earn: z.array(VaultSchema),
  privateCredit: z.array(VaultSchema),
  staking: z.array(StakeSchema),
  withdrawTickets: z.array(TicketSchema),
});
type Portfolio = z.infer<typeof PortfolioSchema>;

const ReserveRateSchema = z.object({ reserve: z.string(), supplyApy: DecimalText, borrowApy: DecimalText });
type ReserveRate = z.infer<typeof ReserveRateSchema>;
const VaultRateSchema = z.object({
  apy: DecimalText,
  apyFarmRewards: DecimalText.nullish(),
  apyIncentives: DecimalText.nullish(),
  apyReservesIncentives: DecimalText.nullish(),
});

const held = (token: { readonly amount: DecimalString }): boolean => compareDecimals(token.amount, ZERO) > 0;
const line = (role: PositionRole, token: Token, apr?: DecimalString): PositionLine => ({
  role,
  assetId: solanaAsset(token.mint),
  amount: tokenAmount(token.amount),
  ...(apr === undefined ? {} : { apr }),
});

/** A loan's own figures: below 1 it can be liquidated. */
function healthOf(loan: Loan): PositionHealth {
  const factor =
    compareDecimals(loan.ltv, ZERO) > 0 ? divideDecimals(loan.liquidationLtv, loan.ltv, FACTOR_PLACES) : undefined;
  return {
    collateralUsd: usdAmount(loan.totalDepositValue),
    debtUsd: usdAmount(loan.totalBorrowValue),
    factor: factor === undefined ? undefined : parseUnits(factor, FACTOR_PLACES),
  };
}

/** What a deposit in a reserve earns, or what a loan from it costs, in percent. */
function reserveApr(rate: ReserveRate | undefined, token: Loan['deposits'][number], borrowed: boolean) {
  if (rate === undefined) return undefined;
  const rewards = token.farmRewardsApy ?? ZERO;
  // Rewards add to what a deposit earns and take from what a loan costs.
  const signed = borrowed
    ? sumDecimals([rate.borrowApy, decimal(negated(rewards))])
    : sumDecimals([rate.supplyApy, rewards]);
  return percentOf(signed);
}
const negated = (value: DecimalString): string => (value.startsWith('-') ? value.slice(1) : `-${value}`);

function loanPosition(label: string, loan: Loan, rates: ReadonlyMap<string, ReserveRate>): Position[] {
  const lines = [
    ...loan.deposits.filter(held).map((t) => line('supplied', t, reserveApr(rates.get(t.reserve), t, false))),
    ...loan.borrows.filter(held).map((t) => line('borrowed', t, reserveApr(rates.get(t.reserve), t, true))),
  ];
  if (lines.length === 0) return [];
  return [
    {
      chainId: SOLANA_MAINNET,
      key: `kamino-lend/${loan.obligation}`,
      kind: 'lending',
      protocol: 'kamino-lend',
      label,
      lines,
      entries: [],
      health: healthOf(loan),
      // Kamino's own net rate also counts what the tokens earn by themselves (JLP, staked SOL).
      ...(loan.netApy ? { apr: percentOf(loan.netApy) } : {}),
    },
  ];
}

function vaultPosition(vault: Vault, apr: DecimalString | undefined): Position[] {
  if (!held(vault)) return [];
  return [
    {
      chainId: SOLANA_MAINNET,
      key: `kamino-earn/${vault.vault}`,
      kind: 'lending',
      protocol: 'kamino-earn',
      label: vault.name ? `Kamino ${vault.name}` : 'Kamino Earn',
      lines: [line('supplied', { ...vault, mint: vault.tokenMint }, apr)],
      entries: [],
    },
  ];
}

function liquidityPosition({ strategy, tokenA, tokenB }: z.infer<typeof LiquiditySchema>): Position[] {
  const tokens = [tokenA, tokenB].filter(held);
  if (tokens.length === 0) return [];
  const pair = [tokenA.symbol, tokenB.symbol].filter(Boolean).join('-');
  return [
    {
      chainId: SOLANA_MAINNET,
      key: `kamino-liquidity/${strategy}`,
      kind: 'liquidity',
      protocol: 'kamino-liquidity',
      label: `Kamino ${pair}`.trim(),
      lines: tokens.map((t) => line('supplied', t)),
      entries: [],
    },
  ];
}

function stakePosition(stake: z.infer<typeof StakeSchema>): Position[] {
  if (!held(stake)) return [];
  return [
    {
      chainId: SOLANA_MAINNET,
      key: `kamino-staking/${stake.farm}`,
      kind: 'staking',
      protocol: 'kamino-staking',
      label: `Kamino ${stake.symbol ?? ''} staking`.replace('  ', ' '),
      lines: [line('staked', stake)],
      entries: [],
    },
  ];
}

/** Deposits waiting to be paid back when a market has no liquidity: still the wallet's. */
function queuedPosition(tickets: Portfolio['withdrawTickets']): Position[] {
  const lines = tickets.flatMap(({ tokenMint, amount }) =>
    tokenMint === null || amount === null || !held({ amount }) ? [] : [line('unstaking', { mint: tokenMint, amount })],
  );
  if (lines.length === 0) return [];
  return [
    {
      chainId: SOLANA_MAINNET,
      key: 'kamino-withdrawals',
      kind: 'lending',
      protocol: 'kamino-withdrawals',
      label: 'Kamino withdrawals in queue',
      lines,
      entries: [],
    },
  ];
}

/** The tokens of the positions, with their symbols: a wallet may hold none of them outside Kamino. */
function assetsOf(portfolio: Portfolio, fetchedAt: Date): AssetInfo[] {
  const loans = [...portfolio.lending, ...portfolio.multiply, ...portfolio.leverage];
  const tokens = [
    ...loans.flatMap((l) => [...l.deposits, ...l.borrows]),
    ...portfolio.liquidity.flatMap((l) => [l.tokenA, l.tokenB]),
    ...portfolio.staking,
    ...[...portfolio.earn, ...portfolio.privateCredit].map((v) => ({ mint: v.tokenMint, symbol: v.symbol })),
    ...portfolio.withdrawTickets.flatMap((t) =>
      t.tokenMint === null ? [] : [{ mint: t.tokenMint, symbol: t.symbol }],
    ),
  ];
  const byAsset = new Map(tokens.map((t) => [solanaAsset(t.mint), t.symbol ?? undefined]));
  return [...byAsset].map(([assetId, symbol]) => ({ assetId, symbol, provenance: { source: 'kamino', fetchedAt } }));
}

export interface KaminoPositionsOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Everything a wallet has on Kamino (ADR 0046), from its public API without a key: loans, Multiply
 * and leverage with their health, Earn vaults, liquidity vaults, staking and queued withdrawals.
 * The rates come from the market or the vault itself; without them the positions are still shown.
 */
export class KaminoPositions implements PositionProvider {
  readonly id = 'kamino';
  readonly protocols = [
    'kamino-lend',
    'kamino-earn',
    'kamino-liquidity',
    'kamino-staking',
    'kamino-withdrawals',
  ] as const;
  readonly #http: HttpClient;
  readonly #clock: Clock;
  readonly #rates = new Map<string, { at: number; answer: unknown }>();

  constructor(options: KaminoPositionsOptions) {
    this.#http = options.http;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  getPositions(request: BalanceRequest): Promise<PositionReport> {
    return readSolana(this.id, request, async (address) => {
      const portfolio = await this.#portfolio(address);
      return { positions: await this.#positions(portfolio), assets: assetsOf(portfolio, new Date(this.#clock.now())) };
    });
  }

  async #portfolio(address: string): Promise<Portfolio> {
    const parsed = PortfolioSchema.safeParse(await this.#http.json({ url: `${KAMINO_BASE_URL}/portfolio/${address}` }));
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', 'portfolio');
    // A section that did not load looks empty: the last complete reading is better.
    if (PRODUCTS.some((p) => (parsed.data.sections[p]?.errors.length ?? 0) > 0)) {
      throw new ProviderError(this.#http.service, 'transient', 'portfolio incomplete');
    }
    return parsed.data;
  }

  async #positions(portfolio: Portfolio): Promise<Position[]> {
    const out: Position[] = [];
    const loans = [
      ...portfolio.lending.map((loan) => ({ label: 'Kamino Lend', loan })),
      ...portfolio.multiply.map((loan) => ({ label: 'Kamino Multiply', loan })),
      ...portfolio.leverage.map((loan) => ({ label: 'Kamino Leverage', loan })),
    ];
    for (const { label, loan } of loans) out.push(...loanPosition(label, loan, await this.#reserves(loan.market)));
    for (const vault of [...portfolio.earn, ...portfolio.privateCredit]) {
      out.push(...vaultPosition(vault, await this.#vaultApr(vault.vault)));
    }
    return [
      ...out,
      ...portfolio.liquidity.flatMap(liquidityPosition),
      ...portfolio.staking.flatMap(stakePosition),
      ...queuedPosition(portfolio.withdrawTickets),
    ];
  }

  async #reserves(market: string): Promise<ReadonlyMap<string, ReserveRate>> {
    const answer = await this.#rate(`/kamino-market/${encodeURIComponent(market)}/reserves/metrics`);
    const list = z.array(z.unknown()).safeParse(answer).data ?? [];
    const rates = list.flatMap((item) => ReserveRateSchema.safeParse(item).data ?? []);
    return new Map(rates.map((r) => [r.reserve, r]));
  }

  async #vaultApr(vault: string): Promise<DecimalString | undefined> {
    const rate = VaultRateSchema.safeParse(await this.#rate(`/kvaults/vaults/${encodeURIComponent(vault)}/metrics`));
    if (!rate.success) return undefined;
    const { apy, apyFarmRewards, apyIncentives, apyReservesIncentives } = rate.data;
    return percentOf(sumDecimals([apy, apyFarmRewards ?? ZERO, apyIncentives ?? ZERO, apyReservesIncentives ?? ZERO]));
  }

  /** Rates of a market or vault, kept for a while; undefined when the provider does not answer. */
  async #rate(path: string): Promise<unknown> {
    const now = this.#clock.now();
    const known = this.#rates.get(path);
    if (known && now - known.at < RATES_MS) return known.answer;
    try {
      const answer = await this.#http.json({ url: `${KAMINO_BASE_URL}${path}` });
      this.#rates.set(path, { at: now, answer });
      return answer;
    } catch (error) {
      if (error instanceof ProviderError) return undefined;
      throw error;
    }
  }
}
