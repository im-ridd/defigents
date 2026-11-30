import {
  amount,
  assetId,
  type AssetId,
  type AssetInfo,
  type Balance,
  type BalanceProvider,
  type BalanceReport,
  type BalanceRequest,
  type ChainFailure,
  type ChainId,
  type Provenance,
} from '@defigents/core';
import { EVM_CHAINS, findEvmChain, isNativeAlias, type EvmChain } from '@defigents/evm';
import { failureReason, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { chunk, toBigInt } from './util.ts';

/** Portfolio API limit: at most 5 networks per address in one request. */
const MAX_NETWORKS_PER_REQUEST = 5;
/** Spam-heavy wallets have many pages; beyond this the chains go to the next adapter. */
const MAX_PAGES = 10;
/** Slugs Alchemy returns in responses that differ from the request slug. */
const RESPONSE_ALIASES: Readonly<Record<string, string>> = { 'matic-mainnet': 'polygon-mainnet' };

const TokenSchema = z.object({
  network: z.string(),
  tokenAddress: z.string().nullish(),
  tokenBalance: z.string().nullish(),
  tokenMetadata: z
    .object({
      decimals: z.number().int().min(0).max(255).nullish(),
      symbol: z.string().nullish(),
      name: z.string().nullish(),
      logo: z.string().nullish(),
    })
    .nullish(),
  error: z.string().nullish(),
});

const ResponseSchema = z.object({
  data: z.object({ tokens: z.array(TokenSchema), pageKey: z.string().nullish() }),
  error: z
    .object({ partialErrors: z.array(z.object({ network: z.string(), message: z.string() })).nullish() })
    .nullish(),
});

type AlchemyToken = z.infer<typeof TokenSchema>;
type AlchemyResponse = z.infer<typeof ResponseSchema>;

export interface AlchemyPortfolioOptions {
  readonly apiKey: string;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

const BY_SLUG = new Map(EVM_CHAINS.filter((c) => c.alchemy).map((c) => [c.alchemy ?? '', c]));

function chainBySlug(slug: string): EvmChain | undefined {
  return BY_SLUG.get(RESPONSE_ALIASES[slug] ?? slug);
}

interface GroupResult {
  balances: Balance[];
  assets: AssetInfo[];
  failed: ChainFailure[];
}

/** Balances of EVM wallets from the Alchemy Portfolio API ("Tokens by wallet"). First choice for EVM (ADR 0005). */
export class AlchemyPortfolioBalances implements BalanceProvider {
  readonly id = 'alchemy-portfolio';
  readonly #options: AlchemyPortfolioOptions;
  readonly #clock: Clock;

  constructor(options: AlchemyPortfolioOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return findEvmChain(chain)?.alchemy !== undefined;
  }

  async getBalances(request: BalanceRequest): Promise<BalanceReport> {
    const chains = request.chains.map((id) => ({ id, evm: findEvmChain(id) }));
    const readable = chains.flatMap((c) => (c.evm?.alchemy && request.wallet.namespace === 'eip155' ? [c.evm] : []));
    const readableIds = new Set(readable.map((c) => c.chainId));
    const result: GroupResult = {
      balances: [],
      assets: [],
      failed: chains
        .filter((c) => !readableIds.has(c.id))
        .map((c) => ({ chainId: c.id, reason: `${this.id}: chain o wallet non supportati` })),
    };
    for (const group of chunk(readable, MAX_NETWORKS_PER_REQUEST)) {
      const outcome = await this.#readGroup(request.wallet.address, group);
      result.balances.push(...outcome.balances);
      result.assets.push(...outcome.assets);
      result.failed.push(...outcome.failed);
    }
    const failedIds = new Set(result.failed.map((f) => f.chainId));
    return { ...result, covered: request.chains.filter((c) => !failedIds.has(c)) };
  }

  async #readGroup(address: string, group: readonly EvmChain[]): Promise<GroupResult> {
    const provenance: Provenance = { source: this.id, fetchedAt: new Date(this.#clock.now()) };
    const out: GroupResult = { balances: [], assets: [], failed: [] };
    try {
      const responses = await this.#fetchAllPages(address, group);
      const failedSlugs = new Set(responses.flatMap((r) => r.error?.partialErrors ?? []).map((e) => e.network));
      for (const chain of group) {
        if (failedSlugs.has(chain.alchemy ?? ''))
          out.failed.push({ chainId: chain.chainId, reason: `${this.id}: errore parziale` });
      }
      const failedIds = new Set(out.failed.map((f) => f.chainId));
      for (const token of responses.flatMap((r) => r.data.tokens)) {
        this.#addToken(out, token, provenance, failedIds);
      }
    } catch (error) {
      return {
        balances: [],
        assets: [],
        failed: group.map((c) => ({ chainId: c.chainId, reason: failureReason(error) })),
      };
    }
    return out;
  }

  async #fetchAllPages(address: string, group: readonly EvmChain[]): Promise<AlchemyResponse[]> {
    const url = `https://api.g.alchemy.com/data/v1/${this.#options.apiKey}/assets/tokens/by-address`;
    const base = {
      addresses: [{ address, networks: group.map((c) => c.alchemy) }],
      withMetadata: true,
      withPrices: false,
      includeNativeTokens: true,
      includeErc20Tokens: true,
    };
    const pages: AlchemyResponse[] = [];
    const seen = new Set<string>();
    let pageKey: string | undefined;
    do {
      const raw = await this.#options.http.json({ url, method: 'POST', body: pageKey ? { ...base, pageKey } : base });
      const page = ResponseSchema.safeParse(raw);
      if (!page.success)
        throw new ProviderError(this.#options.http.service, 'invalid-response', 'risposta Portfolio non valida');
      pages.push(page.data);
      pageKey = page.data.data.pageKey ?? undefined;
      if (pageKey !== undefined && (seen.has(pageKey) || pages.length >= MAX_PAGES)) {
        throw new ProviderError(this.#options.http.service, 'rejected', 'troppe pagine di token');
      }
      if (pageKey !== undefined) seen.add(pageKey);
    } while (pageKey !== undefined);
    return pages;
  }

  #addToken(out: GroupResult, token: AlchemyToken, provenance: Provenance, failed: ReadonlySet<ChainId>): void {
    const chain = chainBySlug(token.network);
    if (!chain || failed.has(chain.chainId) || token.error) return;
    const raw = toBigInt(token.tokenBalance);
    if (raw === undefined || raw === 0n) return;
    const native = !token.tokenAddress || isNativeAlias(chain, token.tokenAddress);
    const decimals = native ? 18 : token.tokenMetadata?.decimals;
    // Without decimals the amount cannot be expressed exactly: the RPC truth will read it.
    if (decimals === undefined || decimals === null) return;
    const id: AssetId = native ? chain.nativeAsset : assetId(chain.chainId, 'erc20', token.tokenAddress ?? '');
    out.balances.push({ chainId: chain.chainId, assetId: id, amount: amount(raw, decimals), provenance });
    const meta = token.tokenMetadata;
    out.assets.push({
      assetId: id,
      decimals,
      symbol: native ? chain.nativeSymbol : (meta?.symbol ?? undefined),
      name: meta?.name ?? undefined,
      logoUrl: meta?.logo ?? undefined,
      provenance,
    });
  }
}
