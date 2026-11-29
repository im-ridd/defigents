import { z } from 'zod';
import { chainByChainId, chainById, EVM_CHAINS, normalizeEvmToken } from '../chains.ts';
import { env } from '../env.ts';
import { errorText, fetchJson } from '../http.ts';
import { NATIVE, newRun, type DefiPosition, type Holding, type ProviderRun } from '../types.ts';
import { toBigInt } from '../util.ts';

export const ZERION_BASE_URL = 'https://api.zerion.io/v1';
const SOLANA_NATIVE_ALIASES = new Set(['11111111111111111111111111111111']);

const ChainsSchema = z.object({
  data: z.array(z.object({ id: z.string(), attributes: z.object({ external_id: z.string().nullish() }) })),
});

const PositionSchema = z.object({
  attributes: z.object({
    quantity: z.object({ int: z.string(), decimals: z.number() }),
    value: z.number().nullish(),
    position_type: z.string().nullish(),
    protocol: z.string().nullish(),
    flags: z.object({ is_trash: z.boolean().nullish() }).nullish(),
    application_metadata: z.object({ name: z.string().nullish() }).nullish(),
    fungible_info: z
      .object({
        symbol: z.string().nullish(),
        implementations: z
          .array(z.object({ chain_id: z.string(), address: z.string().nullable() }))
          .nullish(),
      })
      .nullish(),
  }),
  relationships: z.object({ chain: z.object({ data: z.object({ id: z.string() }) }) }),
});

const PositionsSchema = z.object({ data: z.array(PositionSchema) });

type Position = z.infer<typeof PositionSchema>;
type Family = 'evm' | 'solana';

export interface ZerionResult {
  run: ProviderRun;
  defi: DefiPosition[];
}

export function zerionHeaders(key: string): Record<string, string> {
  return { accept: 'application/json', authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}` };
}

let chainMap: Promise<Map<string, string>> | undefined;

/** Maps Zerion chain ids to registry ids through the EIP-155 id Zerion publishes. */
export function zerionChainMap(key: string): Promise<Map<string, string>> {
  chainMap ??= loadChainMap(key);
  return chainMap;
}

async function loadChainMap(key: string): Promise<Map<string, string>> {
  const response = ChainsSchema.parse(await fetchJson('zerion', `${ZERION_BASE_URL}/chains/`, { headers: zerionHeaders(key) }));
  const map = new Map<string, string>([['solana', 'solana']]);
  for (const item of response.data) {
    const chainId = item.attributes.external_id ? Number.parseInt(item.attributes.external_id, 16) : Number.NaN;
    const registry = Number.isFinite(chainId) ? chainByChainId(chainId) : undefined;
    if (registry) map.set(item.id, registry.id);
  }
  return map;
}

async function fetchPositions(key: string, address: string, filter: 'only_simple' | 'only_complex'): Promise<Position[]> {
  const query = new URLSearchParams({ 'filter[positions]': filter, 'filter[trash]': 'no_filter', currency: 'usd' });
  const url = `${ZERION_BASE_URL}/wallets/${address}/positions/?${query.toString()}`;
  return PositionsSchema.parse(await fetchJson('zerion', url, { headers: zerionHeaders(key) })).data;
}

export async function zerionWallet(address: string, family: Family): Promise<ZerionResult> {
  const run = newRun('zerion');
  const key = env('ZERION_API_KEY');
  if (!key) {
    run.notes.push('saltato: ZERION_API_KEY mancante');
    return { run, defi: [] };
  }
  const map = await resolveChainMap(run, key);
  await readSimple(run, key, address, family, map);
  if (family === 'solana') {
    run.notes.push('posizioni DeFi non supportate da Zerion per indirizzi Solana');
    return { run, defi: [] };
  }
  const defi = await readComplex(run, key, address, map);
  return { run, defi };
}

async function resolveChainMap(run: ProviderRun, key: string): Promise<Map<string, string>> {
  try {
    return await zerionChainMap(key);
  } catch (error) {
    run.errors.push(`chains: ${errorText(error)}`);
    return new Map([['solana', 'solana']]);
  }
}

async function readSimple(
  run: ProviderRun,
  key: string,
  address: string,
  family: Family,
  map: Map<string, string>,
): Promise<void> {
  try {
    const positions = await fetchPositions(key, address, 'only_simple');
    markCoveredChains(run, family, map);
    for (const position of positions) {
      const holding = toHolding(position, family, map);
      if (holding) run.holdings.push(holding);
    }
  } catch (error) {
    run.errors.push(`positions: ${errorText(error)}`);
  }
}

function markCoveredChains(run: ProviderRun, family: Family, map: Map<string, string>): void {
  if (family === 'solana') {
    run.chainsOk.add('solana');
    return;
  }
  const known = new Set(map.values());
  for (const c of EVM_CHAINS) if (known.has(c.id)) run.chainsOk.add(c.id);
  const missing = EVM_CHAINS.filter((c) => !known.has(c.id)).map((c) => c.id);
  if (missing.length > 0) run.notes.push(`chain non supportate da Zerion: ${missing.join(', ')}`);
}

function toHolding(position: Position, family: Family, map: Map<string, string>): Holding | undefined {
  const zerionChain = position.relationships.chain.data.id;
  const chain = map.get(zerionChain) ?? `zerion:${zerionChain}`;
  const raw = toBigInt(position.attributes.quantity.int);
  if (raw === undefined || raw === 0n) return undefined;
  const info = position.attributes.fungible_info;
  const address = info?.implementations?.find((i) => i.chain_id === zerionChain)?.address ?? null;
  return {
    chain,
    token: family === 'solana' ? solanaToken(address) : normalizeEvmToken(chainById(chain), address),
    raw,
    decimals: position.attributes.quantity.decimals,
    symbol: info?.symbol ?? undefined,
    usd: position.attributes.value ?? undefined,
    spam: position.attributes.flags?.is_trash ?? undefined,
  };
}

function solanaToken(address: string | null): string {
  return !address || SOLANA_NATIVE_ALIASES.has(address) ? NATIVE : address;
}

async function readComplex(
  run: ProviderRun,
  key: string,
  address: string,
  map: Map<string, string>,
): Promise<DefiPosition[]> {
  try {
    const positions = await fetchPositions(key, address, 'only_complex');
    return positions.map((p) => toDefiPosition(p, map));
  } catch (error) {
    run.errors.push(`posizioni DeFi: ${errorText(error)}`);
    return [];
  }
}

function toDefiPosition(position: Position, map: Map<string, string>): DefiPosition {
  const attributes = position.attributes;
  const zerionChain = position.relationships.chain.data.id;
  return {
    chain: map.get(zerionChain) ?? `zerion:${zerionChain}`,
    protocol: attributes.protocol ?? attributes.application_metadata?.name ?? 'sconosciuto',
    type: attributes.position_type ?? 'sconosciuto',
    symbol: attributes.fungible_info?.symbol ?? '?',
    usd: attributes.value ?? 0,
  };
}
