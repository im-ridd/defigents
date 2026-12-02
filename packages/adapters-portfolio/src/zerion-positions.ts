import {
  amount,
  assetId,
  type AssetId,
  type ChainId,
  type Position,
  type PositionKind,
  type PositionLine,
  type PositionProvider,
  type PositionReport,
  type PositionRole,
  type BalanceRequest,
} from '@defigents/core';
import { evmChainByEvmId, findEvmChain, isNativeAlias, type EvmChain } from '@defigents/evm';
import { failureReason, ProviderError, systemClock, type Clock, type HttpClient } from '@defigents/providers';
import { z } from 'zod';
import { toBigInt } from './util.ts';
import { ZERION_BASE_URL } from './zerion.ts';

/** Positions change slowly and the free tier allows ~300 calls a day: one reading per wallet this often. */
const REFRESH_MS = 6 * 3_600_000;
const MAX_PAGES = 5;

const ChainsSchema = z.object({
  data: z.array(z.object({ id: z.string(), attributes: z.object({ external_id: z.string().nullish() }) })),
});

const ComplexSchema = z.object({
  attributes: z.object({
    position_type: z.string(),
    protocol: z.string().nullish(),
    name: z.string().nullish(),
    quantity: z.object({ int: z.string(), decimals: z.number().int().min(0).max(255) }),
    application_metadata: z.object({ name: z.string().nullish() }).nullish(),
    fungible_info: z
      .object({ implementations: z.array(z.object({ chain_id: z.string(), address: z.string().nullish() })).nullish() })
      .nullish(),
  }),
  relationships: z.object({ chain: z.object({ data: z.object({ id: z.string() }) }) }),
});
type Complex = z.infer<typeof ComplexSchema>;
const PageSchema = z.object({
  data: z.array(ComplexSchema),
  links: z.object({ next: z.string().nullish() }).nullish(),
});

/** Zerion's position types as roles: what the wallet put in, owes, or can claim. */
const ROLE: Readonly<Record<string, PositionRole>> = {
  deposit: 'supplied',
  loan: 'borrowed',
  staked: 'staked',
  locked: 'staked',
  reward: 'unclaimed',
  margin: 'supplied',
};

function kindOf(lines: readonly PositionLine[], name: string): PositionKind {
  if (lines.some((l) => l.role === 'borrowed') || /lend|borrow|money market/i.test(name)) return 'lending';
  if (lines.some((l) => l.role === 'staked')) return 'staking';
  return 'liquidity';
}

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '');

export interface ZerionPositionsOptions {
  readonly apiKey: string;
  readonly http: HttpClient;
  readonly clock?: Clock | undefined;
}

/**
 * DeFi positions of an EVM wallet from Zerion (Fase 3, block 3c): deposits, loans, staking,
 * liquidity and rewards to claim, grouped per protocol position, with exact quantities. One call
 * for every chain, at most every 6 hours per wallet (in-memory, per process).
 */
export class ZerionPositions implements PositionProvider {
  readonly id = 'zerion-positions';
  readonly #options: ZerionPositionsOptions;
  readonly #clock: Clock;
  readonly #cache = new Map<string, { at: number; positions: Position[] }>();
  #chains: Promise<Map<string, EvmChain>> | undefined;

  constructor(options: ZerionPositionsOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
  }

  supportsChain(chain: ChainId): boolean {
    return findEvmChain(chain) !== undefined;
  }

  async getPositions(request: BalanceRequest): Promise<PositionReport> {
    if (request.wallet.namespace !== 'eip155') {
      return {
        positions: [],
        covered: [],
        failed: request.chains.map((chainId) => ({ chainId, reason: `${this.id}: wallet not supported` })),
      };
    }
    try {
      const all = await this.#read(request.wallet.address.toLowerCase());
      const wanted = new Set(request.chains);
      return { positions: all.filter((p) => wanted.has(p.chainId)), covered: [...request.chains], failed: [] };
    } catch (error) {
      const reason = failureReason(error);
      return { positions: [], covered: [], failed: request.chains.map((chainId) => ({ chainId, reason })) };
    }
  }

  async #read(address: string): Promise<Position[]> {
    const now = this.#clock.now();
    const cached = this.#cache.get(address);
    if (cached && now - cached.at < REFRESH_MS) return cached.positions;
    const chains = await this.#chainMap();
    const positions = group(await this.#complex(address), chains);
    this.#cache.set(address, { at: now, positions });
    return positions;
  }

  #headers(): Record<string, string> {
    const credentials = Buffer.from(this.#options.apiKey + ':').toString('base64');
    return { authorization: `Basic ${credentials}` };
  }

  #chainMap(): Promise<Map<string, EvmChain>> {
    this.#chains ??= this.#loadChains().catch((error: unknown) => {
      this.#chains = undefined;
      throw error;
    });
    return this.#chains;
  }

  async #loadChains(): Promise<Map<string, EvmChain>> {
    const parsed = ChainsSchema.safeParse(
      await this.#options.http.json({ url: `${ZERION_BASE_URL}/chains/`, headers: this.#headers() }),
    );
    if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'chain list');
    const map = new Map<string, EvmChain>();
    for (const item of parsed.data.data) {
      const evmId = item.attributes.external_id ? Number.parseInt(item.attributes.external_id, 16) : Number.NaN;
      const chain = Number.isSafeInteger(evmId) ? evmChainByEvmId(evmId) : undefined;
      if (chain) map.set(item.id, chain);
    }
    return map;
  }

  async #complex(address: string): Promise<Complex[]> {
    const query = new URLSearchParams({
      'filter[positions]': 'only_complex',
      'filter[trash]': 'only_non_trash',
      currency: 'usd',
    });
    let url: string | undefined = `${ZERION_BASE_URL}/wallets/${address}/positions/?${query.toString()}`;
    const pages: Complex[][] = [];
    while (url !== undefined) {
      if (pages.length >= MAX_PAGES) throw new ProviderError(this.#options.http.service, 'rejected', 'too many pages');
      const parsed = PageSchema.safeParse(await this.#options.http.json({ url, headers: this.#headers() }));
      if (!parsed.success) throw new ProviderError(this.#options.http.service, 'invalid-response', 'positions');
      pages.push(parsed.data.data);
      url = parsed.data.links?.next ?? undefined;
    }
    return pages.flat();
  }
}

/** The asset of a Zerion position on its chain; undefined when Zerion does not say which token it is. */
function assetOf(item: Complex, zerionChain: string, chain: EvmChain): AssetId | undefined {
  const implementation = item.attributes.fungible_info?.implementations?.find((i) => i.chain_id === zerionChain);
  if (!implementation) return undefined;
  const address = implementation.address ?? undefined;
  return address === undefined || isNativeAlias(chain, address)
    ? chain.nativeAsset
    : assetId(chain.chainId, 'erc20', address.toLowerCase());
}

/** Zerion lists one row per token of a position: rows of the same named position become one. */
export function group(items: readonly Complex[], chains: ReadonlyMap<string, EvmChain>): Position[] {
  const byKey = new Map<string, { chain: EvmChain; name: string; protocol: string; lines: PositionLine[] }>();
  for (const item of items) {
    const zerionChain = item.relationships.chain.data.id;
    const chain = chains.get(zerionChain);
    const role = ROLE[item.attributes.position_type];
    const raw = toBigInt(item.attributes.quantity.int);
    if (!chain || !role || raw === undefined || raw === 0n) continue;
    const asset = assetOf(item, zerionChain, chain);
    if (!asset) continue;
    const app = item.attributes.application_metadata?.name ?? item.attributes.protocol ?? 'DeFi';
    const name = item.attributes.name ?? app;
    // By name, not by Zerion's group: Aave lists each deposit and each loan as a group of its own,
    // while "Aave V3 Lending" on a chain is one position (its health factor covers all of them).
    const key = `${chain.chainId}|${slug(app)}|${slug(name)}`;
    const entry = byKey.get(key) ?? { chain, name, protocol: slug(app), lines: [] };
    entry.lines.push({ role, assetId: asset, amount: amount(raw, item.attributes.quantity.decimals) });
    byKey.set(key, entry);
  }
  return [...byKey].map(([key, p]) => ({
    chainId: p.chain.chainId,
    key: key.slice(p.chain.chainId.length + 1),
    kind: kindOf(p.lines, p.name),
    protocol: p.protocol,
    label: p.name,
    lines: p.lines,
    entries: [],
  }));
}
