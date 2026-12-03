import {
  amount,
  type AssetInfo,
  type Balance,
  type BalanceProvider,
  type BalanceReport,
  type BalanceRequest,
  type ChainId,
  type Provenance,
} from '@defigents/core';
import { failureReason, jsonRpc, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { heliusRpcUrl, SOL, SOL_DECIMALS, SOLANA_MAINNET, splToken, type SolanaStakes } from '@defigents/solana';
import { z } from 'zod';

const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
/** Fungible interfaces of the DAS standard; NFTs are left to a later phase. */
const FUNGIBLE = new Set(['FungibleToken', 'FungibleAsset']);

/** Integers may exceed 2^53: the HttpClient delivers them as bigint (`preciseIntegers`). */
const Integer = z.union([z.number().int().nonnegative(), z.bigint().nonnegative()]);

const ItemSchema = z.object({
  id: z.string(),
  interface: z.string(),
  content: z
    .object({
      metadata: z.object({ name: z.string().nullish(), symbol: z.string().nullish() }).nullish(),
      links: z.object({ image: z.string().nullish() }).nullish(),
    })
    .nullish(),
  token_info: z
    .object({
      balance: Integer.nullish(),
      decimals: z.number().int().min(0).max(255).nullish(),
      symbol: z.string().nullish(),
    })
    .nullish(),
});

const PageSchema = z.object({
  items: z.array(ItemSchema),
  nativeBalance: z.object({ lamports: Integer }).nullish(),
});

type Item = z.infer<typeof ItemSchema>;

export interface HeliusDasOptions {
  readonly apiKey: string;
  /** Must be created with `preciseIntegers: true`. */
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
  /** The wallet's stake accounts, whose SOL are added to its own (ADR 0026). */
  readonly stakes?: SolanaStakes | undefined;
}

/** Solana balances from Helius DAS `getAssetsByOwner`: SOL and fungible tokens with metadata. First choice for Solana (ADR 0005). */
export class HeliusDasBalances implements BalanceProvider {
  readonly id = 'helius-das';
  readonly #options: HeliusDasOptions;
  readonly #clock: Clock;

  constructor(options: HeliusDasOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET;
  }

  async getBalances(request: BalanceRequest): Promise<BalanceReport> {
    const others = request.chains.filter((c) => c !== SOLANA_MAINNET || request.wallet.namespace !== 'solana');
    const failed = others.map((chainId) => ({ chainId, reason: `${this.id}: chain o wallet non supportati` }));
    if (others.length === request.chains.length) return { balances: [], assets: [], covered: [], failed };
    try {
      const { balances, assets } = await this.#read(request.wallet.address);
      return { balances, assets, covered: [SOLANA_MAINNET], failed };
    } catch (error) {
      return {
        balances: [],
        assets: [],
        covered: [],
        failed: [...failed, { chainId: SOLANA_MAINNET, reason: failureReason(error) }],
      };
    }
  }

  async #read(owner: string): Promise<{ balances: Balance[]; assets: AssetInfo[] }> {
    const provenance: Provenance = { source: this.id, fetchedAt: new Date(this.#clock.now()) };
    const out: { balances: Balance[]; assets: AssetInfo[] } = { balances: [], assets: [] };
    for (let page = 1; ; page++) {
      if (page > MAX_PAGES) throw new ProviderError(this.#options.http.service, 'rejected', 'troppe pagine di asset');
      const result = await this.#page(owner, page);
      if (page === 1) {
        const staked = this.#options.stakes ? await this.#options.stakes.lamports(owner) : 0n;
        this.#addNative(out, BigInt(result.nativeBalance?.lamports ?? 0) + staked, provenance);
      }
      for (const item of result.items) this.#addToken(out, item, provenance);
      if (result.items.length < PAGE_SIZE) return out;
    }
  }

  async #page(owner: string, page: number): Promise<z.infer<typeof PageSchema>> {
    const raw = await jsonRpc(this.#options.http, heliusRpcUrl(this.#options.apiKey), 'getAssetsByOwner', {
      ownerAddress: owner,
      page,
      limit: PAGE_SIZE,
      displayOptions: { showFungible: true, showNativeBalance: true },
    });
    const parsed = PageSchema.safeParse(raw);
    if (!parsed.success)
      throw new ProviderError(this.#options.http.service, 'invalid-response', 'asset DAS non validi');
    return parsed.data;
  }

  #addNative(out: { balances: Balance[] }, raw: bigint, provenance: Provenance): void {
    if (raw > 0n)
      out.balances.push({ chainId: SOLANA_MAINNET, assetId: SOL, amount: amount(raw, SOL_DECIMALS), provenance });
  }

  #addToken(out: { balances: Balance[]; assets: AssetInfo[] }, item: Item, provenance: Provenance): void {
    const info = item.token_info;
    if (!FUNGIBLE.has(item.interface) || !info) return;
    const raw = info.balance === undefined || info.balance === null ? 0n : BigInt(info.balance);
    const decimals = info.decimals;
    if (raw === 0n || decimals === undefined || decimals === null) return;
    const id = splToken(item.id);
    out.balances.push({ chainId: SOLANA_MAINNET, assetId: id, amount: amount(raw, decimals), provenance });
    out.assets.push({
      assetId: id,
      decimals,
      symbol: info.symbol ?? item.content?.metadata?.symbol ?? undefined,
      name: item.content?.metadata?.name ?? undefined,
      logoUrl: item.content?.links?.image ?? undefined,
      provenance,
    });
  }
}
