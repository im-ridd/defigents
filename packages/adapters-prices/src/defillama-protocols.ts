import {
  compareDecimals,
  decimalFromNumber,
  type DecimalString,
  type ProtocolInfo,
  type ProtocolInfoProvider,
} from '@defigents/core';
import { ProviderError, type HttpClient } from '@defigents/providers';
import { z } from 'zod';

export const DEFILLAMA_PROTOCOLS_URL = 'https://api.llama.fi/protocols';
export const DEFILLAMA_HACKS_URL = 'https://api.llama.fi/hacks';

const ProtocolSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  slug: z.string().min(1),
  name: z.string().min(1),
  category: z.string().nullish(),
  tvl: z.number().nullish(),
  change_7d: z.number().nullish(),
  listedAt: z.number().int().positive().nullish(),
  audits: z.union([z.string(), z.number()]).nullish(),
  url: z.string().nullish(),
});
type RawProtocol = z.infer<typeof ProtocolSchema>;

const HackSchema = z.object({
  date: z.number().int().positive(),
  amount: z.number().nonnegative().nullish(),
  defillamaId: z.union([z.string(), z.number()]).nullish(),
});

const ListSchema = z.array(z.unknown());

const finite = (value: number | null | undefined): DecimalString | null =>
  value === null || value === undefined || !Number.isFinite(value) ? null : decimalFromNumber(value);

function audits(value: string | number | null | undefined): number | null {
  const count = Number(value);
  return value === null || value === undefined || !Number.isInteger(count) || count < 0 ? null : count;
}

/** The latest hack of each protocol id DefiLlama links it to. */
function latestHacks(items: readonly unknown[]): Map<string, ProtocolInfo['lastHack']> {
  const latest = new Map<string, NonNullable<ProtocolInfo['lastHack']>>();
  for (const item of items) {
    const hack = HackSchema.safeParse(item).data;
    if (hack?.defillamaId === undefined || hack.defillamaId === null) continue;
    const id = String(hack.defillamaId);
    const at = new Date(hack.date * 1000);
    const known = latest.get(id);
    if (!known || known.at < at) latest.set(id, { at, lostUsd: finite(hack.amount) });
  }
  return latest;
}

function toInfo(raw: RawProtocol, hacks: ReadonlyMap<string, ProtocolInfo['lastHack']>): ProtocolInfo {
  return {
    slug: raw.slug,
    name: raw.name,
    category: raw.category ?? null,
    tvlUsd: finite(raw.tvl),
    tvlChange7d: finite(raw.change_7d),
    listedAt: raw.listedAt ? new Date(raw.listedAt * 1000) : null,
    audits: audits(raw.audits),
    url: raw.url ?? null,
    lastHack: hacks.get(raw.id) ?? null,
  };
}

/**
 * Facts about DeFi protocols from DefiLlama (free, no key, ADR 0020): the protocol list (about
 * 9,000, 10 MB) and the hacks list, two calls. Protocols that do not match the schema are skipped
 * one by one; a malformed list fails the reading.
 */
export class DefiLlamaProtocols implements ProtocolInfoProvider {
  readonly id = 'defillama-protocols';
  readonly #http: HttpClient;

  constructor(options: { readonly http: HttpClient }) {
    this.#http = options.http;
  }

  async getProtocols(minTvlUsd: DecimalString): Promise<readonly ProtocolInfo[]> {
    const protocols = await this.#list(DEFILLAMA_PROTOCOLS_URL, 'protocols');
    const hacks = latestHacks(await this.#list(DEFILLAMA_HACKS_URL, 'hacks'));
    const out = new Map<string, ProtocolInfo>();
    for (const item of protocols) {
      const raw = ProtocolSchema.safeParse(item).data;
      if (!raw || out.has(raw.slug)) continue;
      const info = toInfo(raw, hacks);
      if (info.tvlUsd === null || compareDecimals(info.tvlUsd, minTvlUsd) < 0) continue;
      out.set(raw.slug, info);
    }
    return [...out.values()];
  }

  async #list(url: string, what: string): Promise<readonly unknown[]> {
    const parsed = ListSchema.safeParse(await this.#http.json({ url }));
    if (!parsed.success) throw new ProviderError(this.#http.service, 'invalid-response', what);
    return parsed.data;
  }
}
