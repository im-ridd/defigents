/**
 * Records the pool links fixture (no key needed): DefiLlama's details of a few well-known pools
 * (their full answer has about 40 fields, only the ones that name the pool are kept) and of a
 * pool that does not exist. Run manually: `pnpm --filter @defigents/adapters-prices record-fixtures:pool-links`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { DefiLlamaPoolLinks } from '../src/index.ts';

const POOLS = {
  // A deposit page with the asset in its query.
  aaveWeeth: 'db678df9-3281-4bc2-a8bb-01160ffd6d48',
  // A link with raw JSON in its query, normalized by the adapter.
  uniswapWethUsdc: 'b99bcdf5-1350-4269-981e-0e9b5cccb007',
  // Only the protocol's earn page.
  gmx: '5b8c0691-b9ff-4d82-97e4-19a1247e6dbf',
  unknown: '00000000-0000-0000-0000-000000000000',
} as const;
const FIELDS = ['pool', 'project', 'chain', 'symbol', 'url'];

const recorder = recordingFetch([]);
const links = new DefiLlamaPoolLinks({
  http: new HttpClient(new ProviderGate('defillama-pool-links', DEFAULT_GATE_POLICY), { fetch: recorder.fetch }),
});
for (const poolId of Object.values(POOLS)) console.warn(poolId, await links.getDepositUrl(poolId));

const trim = (exchange: RecordedExchange): RecordedExchange => {
  const body = exchange.response.body as { status?: unknown; data?: Record<string, unknown>[] };
  const data = (body.data ?? []).map((pool) =>
    Object.fromEntries(FIELDS.filter((f) => f in pool).map((f) => [f, pool[f]])),
  );
  return { ...exchange, response: { ...exchange.response, body: { status: body.status, data } } };
};

const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'defillama-pool-links.json'), `${JSON.stringify(recorder.exchanges.map(trim), null, 2)}\n`);
console.warn('saved fixtures/defillama-pool-links.json');
