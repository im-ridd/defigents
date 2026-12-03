/**
 * Records the Merkl fixture (no key needed): the first pages of live opportunities ONCE, then a
 * sample as a single short page (the adapter stops there): campaigns on our networks, one paying
 * points, one for borrowing and one on a network we do not read, with only the fields it reads.
 * Run manually: `pnpm --filter @defigents/adapters-prices record-fixtures:merkl`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RecordedExchange } from '@defigents/providers/testing';
import { MERKL_OPPORTUNITIES_URL } from '../src/index.ts';

type Json = Record<string, unknown>;
const OURS = new Set([1, 10, 56, 137, 8453, 42161, 43114]);
const FIELDS = [
  'id',
  'chainId',
  'name',
  'status',
  'action',
  'tvl',
  'apr',
  'nativeApr',
  'latestCampaignEnd',
  'depositUrl',
];

const pages: Json[] = [];
for (let page = 0; page < 3; page++) {
  const url = `${MERKL_OPPORTUNITIES_URL}?status=LIVE&items=100&page=${String(page)}`;
  pages.push(...((await (await fetch(url)).json()) as Json[]));
}
const rewardTypes = (o: Json): string[] =>
  ((o.rewardsRecord as { breakdowns?: { token?: { type?: string } }[] } | null)?.breakdowns ?? []).map(
    (b) => b.token?.type ?? '',
  );
const pick = (o: Json): Json => ({
  ...Object.fromEntries(FIELDS.filter((f) => f in o).map((f) => [f, o[f]])),
  tokens: (o.tokens as Json[]).map((t) => ({ symbol: t.symbol, price: t.price, type: t.type })),
  protocol: o.protocol
    ? { id: (o.protocol as Json).id, name: (o.protocol as Json).name, url: (o.protocol as Json).url }
    : null,
  rewardsRecord: {
    breakdowns: ((o.rewardsRecord as { breakdowns?: { token: Json }[] } | null)?.breakdowns ?? []).map((b) => ({
      token: { symbol: b.token.symbol, price: b.token.price, type: b.token.type },
    })),
  },
});
const ours = pages.filter(
  (o) => OURS.has(Number(o.chainId)) && o.action !== 'BORROW' && !rewardTypes(o).includes('POINT'),
);
const sample = [
  ...ours.slice(0, 12),
  ...pages.filter((o) => rewardTypes(o).includes('POINT')).slice(0, 1),
  ...pages.filter((o) => o.action === 'BORROW').slice(0, 1),
  ...pages.filter((o) => !OURS.has(Number(o.chainId)) && Number(o.chainId) > 100_000).slice(0, 1),
].map(pick);

const exchange: RecordedExchange = {
  request: { method: 'GET', url: `${MERKL_OPPORTUNITIES_URL}?status=LIVE&items=100&page=0` },
  response: { status: 200, body: sample },
};
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, 'merkl-campaigns.json'), `${JSON.stringify([exchange], null, 2)}\n`);
console.warn(`saved fixtures/merkl-campaigns.json (${String(sample.length)} opportunities)`);
