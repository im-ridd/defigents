/**
 * Records the protocols fixture (no key needed): DefiLlama's protocol list and hacks list ONCE,
 * then a sample of each (the full answers are about 10 MB and 1 MB): the protocols the tests name,
 * every protocol hacked with a DefiLlama id among the first ones, some small ones, and their hacks.
 * Run manually: `pnpm --filter @defigents/adapters-prices record-fixtures:protocols`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RecordedExchange } from '@defigents/providers/testing';
import { DEFILLAMA_HACKS_URL, DEFILLAMA_PROTOCOLS_URL } from '../src/index.ts';

type Json = Record<string, unknown>;
/** DefiLlama ids are strings or numbers. */
const idOf = (value: unknown): string | undefined =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
const NAMED = new Set(['lido', 'aave-v3', 'euler-v2', 'sky-lending', 'blackrock-buidl', 'usd-ai', 'curve-dex']);
const PROTOCOL_FIELDS = ['id', 'slug', 'name', 'category', 'tvl', 'change_7d', 'listedAt', 'audits', 'url'];
const HACK_FIELDS = ['date', 'name', 'amount', 'defillamaId'];
const HACKED = 5;
const SMALL = 5;

const read = async (url: string): Promise<Json[]> => (await (await fetch(url)).json()) as Json[];
const pick = (item: Json, fields: readonly string[]): Json =>
  Object.fromEntries(fields.filter((f) => f in item).map((f) => [f, item[f]]));

const [protocols, hacks] = await Promise.all([read(DEFILLAMA_PROTOCOLS_URL), read(DEFILLAMA_HACKS_URL)]);
const hackedIds = new Set(hacks.flatMap((h) => idOf(h.defillamaId) ?? []));
const hacked = protocols.filter((p) => hackedIds.has(idOf(p.id) ?? '') && Number(p.tvl) > 10_000_000).slice(0, HACKED);
const small = protocols.filter((p) => Number(p.tvl) > 0 && Number(p.tvl) < 1_000_000).slice(0, SMALL);
const kept = [...protocols.filter((p) => NAMED.has(String(p.slug))), ...hacked, ...small];
const keptIds = new Set(kept.map((p) => idOf(p.id)));
const keptHacks = hacks.filter((h) => keptIds.has(idOf(h.defillamaId))).concat(hacks.slice(0, 3));

const exchange = (url: string, body: Json[]): RecordedExchange => ({
  request: { method: 'GET', url },
  response: { status: 200, body },
});
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(
  resolve(dir, 'defillama-protocols.json'),
  `${JSON.stringify(
    [
      exchange(
        DEFILLAMA_PROTOCOLS_URL,
        kept.map((p) => pick(p, PROTOCOL_FIELDS)),
      ),
      exchange(
        DEFILLAMA_HACKS_URL,
        keptHacks.map((h) => pick(h, HACK_FIELDS)),
      ),
    ],
    null,
    2,
  )}\n`,
);
console.warn(
  `saved fixtures/defillama-protocols.json: ${String(kept.length)} protocols, ${String(keptHacks.length)} hacks`,
);
