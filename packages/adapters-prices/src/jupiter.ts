import {
  decimalFromNumber,
  parseAssetId,
  type AssetId,
  type AssetInfo,
  type ChainId,
  type Price,
  type PriceProvider,
  type PriceReport,
  type PriceRequest,
  type Provenance,
} from '@defigents/core';
import { ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { SOL, SOLANA_MAINNET } from '@defigents/solana';
import { z } from 'zod';

export const JUPITER_TOKENS_URL = 'https://lite-api.jup.ag/tokens/v2/search';
/** The search takes a comma-separated list of mints. */
const MINTS_PER_REQUEST = 100;
/** Native SOL is priced and described through its wrapped mint. */
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';
/**
 * Pool liquidity under which Jupiter's price is not trusted: a thin pool lets anyone print a
 * price for a token nobody can actually sell. The metadata is kept anyway.
 */
const MIN_LIQUIDITY_USD = 1000;

/** The envelope is checked as a whole, each token on its own: one bad token must not hide the others. */
const ResponseSchema = z.array(z.unknown());
const TokenSchema = z.object({
  id: z.string(),
  name: z.string().nullish(),
  symbol: z.string().nullish(),
  icon: z.string().nullish(),
  decimals: z.number().int().min(0).max(255).nullish(),
  usdPrice: z.number().nonnegative().nullish(),
  liquidity: z.number().nullish(),
  isVerified: z.boolean().nullish(),
});
type Token = z.infer<typeof TokenSchema>;

function mintOf(asset: AssetId): string | undefined {
  if (asset === SOL) return WRAPPED_SOL;
  const parts = parseAssetId(asset);
  return parts.chainId === SOLANA_MAINNET && parts.assetNamespace === 'token' ? parts.assetReference : undefined;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function describeToken(asset: AssetId, token: Token, provenance: Provenance): AssetInfo {
  const logoUrl = token.icon ?? undefined;
  // The native coin is not "Wrapped SOL", and its decimals are set by the chain, not by the mint.
  if (asset === SOL) return { assetId: asset, symbol: 'SOL', name: 'Solana', logoUrl, provenance };
  return {
    assetId: asset,
    symbol: token.symbol ?? undefined,
    name: token.name ?? undefined,
    decimals: token.decimals ?? undefined,
    logoUrl,
    // Jupiter's verified list is a "not spam" verdict; an unverified token is not judged.
    spam: token.isVerified === true ? false : undefined,
    provenance,
  };
}

export interface JupiterOptions {
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * Solana prices and token metadata (name, ticker, logo) from Jupiter's token API (free, no key).
 * First choice for Solana: it knows the long tail of SPL tokens and their logos (ADR 0012).
 */
export class JupiterPrices implements PriceProvider {
  readonly id = 'jupiter';
  readonly #options: JupiterOptions;
  readonly #clock: Clock;

  constructor(options: JupiterOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  async getPrices(request: PriceRequest): Promise<PriceReport> {
    const byMint = new Map<string, AssetId[]>();
    for (const asset of new Set(request.assets)) {
      const mint = mintOf(asset);
      if (mint !== undefined) byMint.set(mint, [...(byMint.get(mint) ?? []), asset]);
    }
    const report: { prices: Price[]; assets: AssetInfo[] } = { prices: [], assets: [] };
    for (const mints of chunk([...byMint.keys()], MINTS_PER_REQUEST)) {
      await this.#readMints(mints, byMint, report);
    }
    return report;
  }

  async #readMints(
    mints: readonly string[],
    byMint: ReadonlyMap<string, AssetId[]>,
    report: { prices: Price[]; assets: AssetInfo[] },
  ): Promise<void> {
    const provenance: Provenance = { source: this.id, fetchedAt: new Date(this.#clock.now()) };
    const query = new URLSearchParams({ query: mints.join(',') });
    const raw = await this.#options.http.json({ url: `${JUPITER_TOKENS_URL}?${query.toString()}` });
    const parsed = ResponseSchema.safeParse(raw);
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'invalid tokens');
    for (const item of parsed.data) {
      const token = TokenSchema.safeParse(item).data;
      if (token === undefined) continue;
      const trusted = token.usdPrice !== null && token.usdPrice !== undefined;
      const liquid = (token.liquidity ?? 0) >= MIN_LIQUIDITY_USD;
      for (const asset of byMint.get(token.id) ?? []) {
        if (trusted && liquid)
          report.prices.push({ assetId: asset, usd: decimalFromNumber(token.usdPrice ?? 0), provenance });
        report.assets.push(describeToken(asset, token, provenance));
      }
    }
  }
}
