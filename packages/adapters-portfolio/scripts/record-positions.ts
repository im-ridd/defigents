/**
 * Records the Zerion positions fixture, ONCE (key from the root .env; headers are not recorded):
 * the DeFi positions of a public, well-known address (Vitalik's), never the user's wallets.
 * Run manually: `pnpm --filter @defigents/adapters-portfolio record-fixtures:positions`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { walletAddress } from '@defigents/core';
import { EVM_CHAINS } from '@defigents/evm';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { ZerionPositions } from '../src/index.ts';

type Json = Record<string, unknown>;
const KEPT_ITEMS = 60;

/** Only the fields the adapter reads: Zerion answers are large (prices, icons, flags...). */
function trimItem(item: Json): Json {
  const a = (item.attributes ?? {}) as Json;
  const fungible = (a.fungible_info ?? {}) as Json;
  const app = (a.application_metadata ?? {}) as Json;
  const pick = (o: Json, keys: string[]) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
  return {
    ...(item.id === undefined ? {} : { id: item.id }),
    attributes: {
      ...pick(a, ['position_type', 'protocol', 'name', 'group_id', 'pool_address', 'quantity', 'external_id']),
      ...(a.application_metadata ? { application_metadata: pick(app, ['name']) } : {}),
      // Implementations on the position's own chain only: the others are never read.
      ...(a.fungible_info
        ? {
            fungible_info: {
              implementations: ((fungible.implementations ?? []) as Json[]).filter(
                (i) =>
                  i.chain_id ===
                  ((item.relationships as Json | undefined)?.chain as { data?: { id?: string } } | undefined)?.data?.id,
              ),
            },
          }
        : {}),
    },
    ...(item.relationships ? { relationships: { chain: (item.relationships as Json).chain } } : {}),
  };
}

function trim(exchange: RecordedExchange): RecordedExchange {
  const body = exchange.response.body as Json | null;
  if (!body || !Array.isArray(body.data)) return exchange;
  // A sample of positions is enough for the tests.
  const data = (body.data as Json[]).slice(0, KEPT_ITEMS).map(trimItem);
  return { ...exchange, response: { ...exchange.response, body: { ...body, data } } };
}

const key = process.env.ZERION_API_KEY;
if (!key) throw new Error('ZERION_API_KEY missing in .env');
const recorder = recordingFetch([key]);
const positions = new ZerionPositions({
  apiKey: key,
  http: new HttpClient(new ProviderGate('zerion', { ...DEFAULT_GATE_POLICY, minIntervalMs: 1100 }), {
    fetch: recorder.fetch,
  }),
});
const report = await positions.getPositions({
  wallet: walletAddress('eip155', '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'),
  chains: EVM_CHAINS.map((c) => c.chainId),
});
console.warn(`positions: ${String(report.positions.length)}, failed: ${String(report.failed.length)}`);
for (const p of report.positions)
  console.warn(`  ${p.chainId} ${p.protocol} ${p.kind} ${p.label} ${String(p.lines.length)}`);
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'zerion-positions.json'), `${JSON.stringify(recorder.exchanges.map(trim), null, 2)}\n`);
console.warn('saved fixtures/zerion-positions.json');
