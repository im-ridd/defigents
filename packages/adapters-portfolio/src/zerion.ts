import {
  amount,
  assetId,
  type AssetId,
  type AssetInfo,
  type Balance,
  type BalanceProvider,
  type BalanceReport,
  type BalanceRequest,
  type ChainId,
  type Provenance,
} from '@defigents/core';
import { evmChainByEvmId, findEvmChain, isNativeAlias, type EvmChain } from '@defigents/evm';
import { isSolanaNativeAlias, SOL, SOLANA_MAINNET, splToken } from '@defigents/solana';
import { failureReason, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { toBigInt } from './util.ts';

export const ZERION_BASE_URL = 'https://api.zerion.io/v1';
/** Each page costs one call of a small daily budget (~300 on the free tier). */
const MAX_PAGES = 5;

const ChainsSchema = z.object({
  data: z.array(z.object({ id: z.string(), attributes: z.object({ external_id: z.string().nullish() }) })),
});

const PositionSchema = z.object({
  attributes: z.object({
    position_type: z.string().nullish(),
    quantity: z.object({ int: z.string(), decimals: z.number().int().min(0).max(255) }),
    flags: z.object({ is_trash: z.boolean().nullish() }).nullish(),
    fungible_info: z
      .object({
        name: z.string().nullish(),
        symbol: z.string().nullish(),
        icon: z.object({ url: z.string().nullish() }).nullish(),
        implementations: z.array(z.object({ chain_id: z.string(), address: z.string().nullish() })).nullish(),
      })
      .nullish(),
  }),
  relationships: z.object({ chain: z.object({ data: z.object({ id: z.string() }) }) }),
});

const PositionsSchema = z.object({
  data: z.array(PositionSchema),
  links: z.object({ next: z.string().nullish() }).nullish(),
});

type Position = z.infer<typeof PositionSchema>;

/** A chain as Zerion sees it, whatever its family. */
interface ZerionChain {
  readonly chainId: ChainId;
  readonly namespace: string;
  readonly nativeAsset: AssetId;
  readonly nativeSymbol: string;
  isNative(address: string): boolean;
  token(address: string): AssetId;
}

function evmTarget(chain: EvmChain): ZerionChain {
  return {
    chainId: chain.chainId,
    namespace: 'eip155',
    nativeAsset: chain.nativeAsset,
    nativeSymbol: chain.nativeSymbol,
    isNative: (address) => isNativeAlias(chain, address),
    token: (address) => assetId(chain.chainId, 'erc20', address),
  };
}

/** Zerion calls Solana `solana`; it publishes no numeric id for it. */
const SOLANA_TARGET: ZerionChain = {
  chainId: SOLANA_MAINNET,
  namespace: 'solana',
  nativeAsset: SOL,
  nativeSymbol: 'SOL',
  isNative: isSolanaNativeAlias,
  token: splToken,
};

export interface ZerionOptions {
  readonly apiKey: string;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * EVM and Solana balances from Zerion's wallet positions (backup of Alchemy and Helius, ADR 0005).
 * One call returns every chain of the wallet's family; Zerion also flags spam tokens.
 */
export class ZerionBalances implements BalanceProvider {
  readonly id = 'zerion';
  readonly #options: ZerionOptions;
  readonly #clock: Clock;
  #chains: Promise<Map<string, ZerionChain>> | undefined;

  constructor(options: ZerionOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return chain === SOLANA_MAINNET || findEvmChain(chain) !== undefined;
  }

  async getBalances(request: BalanceRequest): Promise<BalanceReport> {
    if (request.wallet.namespace !== 'eip155' && request.wallet.namespace !== 'solana') {
      return this.#allFailed(request.chains, `${this.id}: wallet non supportato`);
    }
    try {
      const chains = await this.#chainMap();
      const positions = await this.#positions(request.wallet.address);
      return this.#report(request.wallet.namespace, request.chains, chains, positions);
    } catch (error) {
      return this.#allFailed(request.chains, failureReason(error));
    }
  }

  #allFailed(chains: readonly ChainId[], reason: string): BalanceReport {
    return { balances: [], assets: [], covered: [], failed: chains.map((chainId) => ({ chainId, reason })) };
  }

  #headers(): Record<string, string> {
    const credentials = Buffer.from(this.#options.apiKey + ':').toString('base64');
    return { authorization: `Basic ${credentials}` };
  }

  /** Zerion chain id -> catalog chain, through the EIP-155 id Zerion publishes (cached per process). */
  #chainMap(): Promise<Map<string, ZerionChain>> {
    this.#chains ??= this.#loadChainMap().catch((error: unknown) => {
      this.#chains = undefined;
      throw error;
    });
    return this.#chains;
  }

  async #loadChainMap(): Promise<Map<string, ZerionChain>> {
    const raw = await this.#options.http.json({ url: `${ZERION_BASE_URL}/chains/`, headers: this.#headers() });
    const parsed = ChainsSchema.safeParse(raw);
    if (!parsed.success)
      throw new ProviderError(this.#options.http.service, 'invalid-response', 'elenco chain non valido');
    const map = new Map<string, ZerionChain>([['solana', SOLANA_TARGET]]);
    for (const item of parsed.data.data) {
      const evmId = item.attributes.external_id ? Number.parseInt(item.attributes.external_id, 16) : Number.NaN;
      const chain = Number.isSafeInteger(evmId) ? evmChainByEvmId(evmId) : undefined;
      if (chain) map.set(item.id, evmTarget(chain));
    }
    return map;
  }

  async #positions(address: string): Promise<Position[]> {
    const query = new URLSearchParams({
      'filter[positions]': 'only_simple',
      'filter[trash]': 'no_filter',
      currency: 'usd',
    });
    let url: string | undefined = `${ZERION_BASE_URL}/wallets/${address}/positions/?${query.toString()}`;
    const positions: Position[][] = [];
    while (url !== undefined) {
      if (positions.length >= MAX_PAGES) {
        throw new ProviderError(this.#options.http.service, 'rejected', 'troppe pagine di posizioni');
      }
      const parsed = PositionsSchema.safeParse(await this.#options.http.json({ url, headers: this.#headers() }));
      if (!parsed.success)
        throw new ProviderError(this.#options.http.service, 'invalid-response', 'posizioni non valide');
      positions.push(parsed.data.data);
      url = parsed.data.links?.next ?? undefined;
    }
    return positions.flat();
  }

  #report(
    namespace: string,
    requested: readonly ChainId[],
    chains: Map<string, ZerionChain>,
    positions: Position[],
  ): BalanceReport {
    const supported = new Set([...chains.values()].filter((c) => c.namespace === namespace).map((c) => c.chainId));
    const wanted = new Set(requested.filter((c) => supported.has(c)));
    const provenance: Provenance = { source: this.id, fetchedAt: new Date(this.#clock.now()) };
    const balances = new Map<string, Balance>();
    const assets = new Map<AssetId, AssetInfo>();
    for (const position of positions) {
      const zerionChain = position.relationships.chain.data.id;
      const chain = chains.get(zerionChain);
      if (!chain || !wanted.has(chain.chainId) || position.attributes.position_type !== 'wallet') continue;
      const holding = this.#holding(position, zerionChain, chain, provenance);
      if (!holding) continue;
      const key = holding.balance.assetId;
      const previous = balances.get(key);
      const raw = (previous?.amount.raw ?? 0n) + holding.balance.amount.raw;
      balances.set(key, { ...holding.balance, amount: amount(raw, holding.balance.amount.decimals) });
      assets.set(holding.info.assetId, holding.info);
    }
    return {
      balances: [...balances.values()],
      assets: [...assets.values()],
      covered: requested.filter((c) => wanted.has(c)),
      failed: requested
        .filter((c) => !wanted.has(c))
        .map((chainId) => ({ chainId, reason: `${this.id}: chain non supportata da Zerion` })),
    };
  }

  #holding(
    position: Position,
    zerionChain: string,
    chain: ZerionChain,
    provenance: Provenance,
  ): { balance: Balance; info: AssetInfo } | undefined {
    const attributes = position.attributes;
    const raw = toBigInt(attributes.quantity.int);
    if (raw === undefined || raw === 0n) return undefined;
    const info = attributes.fungible_info;
    const implementation = info?.implementations?.find((i) => i.chain_id === zerionChain);
    // Without the implementation on this chain the token cannot be identified: better to skip it
    // than to mistake it for the native coin.
    if (!implementation) return undefined;
    const address = implementation.address ?? undefined;
    const native = address === undefined || chain.isNative(address);
    const id = native ? chain.nativeAsset : chain.token(address);
    const decimals = attributes.quantity.decimals;
    return {
      balance: { chainId: chain.chainId, assetId: id, amount: amount(raw, decimals), provenance },
      info: {
        assetId: id,
        decimals,
        symbol: native ? chain.nativeSymbol : (info?.symbol ?? undefined),
        name: info?.name ?? undefined,
        logoUrl: info?.icon?.url ?? undefined,
        spam: attributes.flags?.is_trash ?? undefined,
        provenance,
      },
    };
  }
}
