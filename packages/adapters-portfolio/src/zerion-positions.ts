import { createHash } from 'node:crypto';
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
import { findEvmChain, isNativeAlias, type EvmChain } from '@defigents/evm';
import {
  failureReason,
  MemoryReadingStore,
  ProviderError,
  systemClock,
  type Clock,
  type ReadingStore,
} from '@defigents/providers';
import { z } from 'zod';
import { toBigInt } from './util.ts';
import { ZerionApi, type ZerionOptions } from './zerion-api.ts';

/**
 * One reading per wallet this often. Zerion counts these calls apart from the others: a quarter of
 * the plan (developers.zerion.io/rate-limits), so 75 a day on the demo plan, enough for 18 wallets.
 */
const REFRESH_MS = 6 * 3_600_000;
/** Once Zerion refuses, no wallet asks for this long: the allowance used up is the account's. */
const REFUSED_MS = 3_600_000;
/** Deposits, loans and rewards in protocols, spam left out. */
const IN_PROTOCOLS = { 'filter[positions]': 'only_complex', 'filter[trash]': 'only_non_trash' };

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
const ReadingSchema = z.array(ComplexSchema);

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

/** Where a wallet's reading is kept: by a digest, so that the store holds no list of addresses. */
const readingKey = (address: string): string =>
  `zerion:positions:${createHash('sha256').update(address).digest('hex')}`;

/**
 * DeFi positions of an EVM wallet from Zerion (Fase 3, block 3c): deposits, loans, staking,
 * liquidity and rewards to claim, grouped per protocol position, with exact quantities. One call
 * for every chain, at most every 6 hours per wallet, also across restarts: the reading is kept.
 */
export class ZerionPositions implements PositionProvider {
  readonly id = 'zerion-positions';
  readonly #service: string;
  readonly #clock: Clock;
  readonly #readings: ReadingStore;
  readonly #api: ZerionApi;
  #refusedUntil = 0;

  constructor(options: ZerionOptions) {
    this.#service = options.http.service;
    this.#clock = options.clock ?? systemClock;
    this.#readings = options.readings ?? new MemoryReadingStore(this.#clock);
    this.#api = new ZerionApi({ ...options, readings: this.#readings });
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
    const chains = await this.#api.chains();
    const key = readingKey(address);
    const kept = ReadingSchema.safeParse(await this.#readings.get(key));
    if (kept.success) return group(kept.data, chains);
    const rows = await this.#ask(address);
    await this.#readings.keep(key, rows, REFRESH_MS);
    return group(rows, chains);
  }

  async #ask(address: string): Promise<Complex[]> {
    if (this.#clock.now() < this.#refusedUntil) {
      throw new ProviderError(this.#service, 'rate-limited', 'positions refused, not asked again yet');
    }
    try {
      return await this.#api.rows(address, IN_PROTOCOLS, ComplexSchema);
    } catch (error) {
      if (error instanceof ProviderError && error.kind === 'rate-limited') {
        this.#refusedUntil = this.#clock.now() + REFUSED_MS;
      }
      throw error;
    }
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
