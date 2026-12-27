/**
 * Records what the app reads of orders on Arch (ADR 0060): markets, candles, prices, and the orders,
 * trades and positions of two public accounts, written under made-up names: every key in the answers is
 * replaced. One order with a false signature is sent, to record how the exchange refuses it.
 * Run by hand, with a file that holds the two accounts as a JSON list (one with limit orders that have
 * exits, one with an isolated position): `node scripts/record-order-fixtures.ts <file>`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { ARCH_API_URL, ARCH_WS_URL } from '../src/network.ts';
import { SUBSCRIBE } from '../src/stream.ts';
import { ISOLATED_TRADER, NO_ACCOUNT, TRADER } from '../src/test-addresses.ts';

const accounts = JSON.parse(readFileSync(process.argv[2] ?? '', 'utf8')) as [string, string];
if (!accounts.every((a) => /^[0-9a-f]{64}$/.test(a))) throw new Error('two accounts, please');
const names = new Map([
  [accounts[0], TRADER],
  [accounts[1], ISOLATED_TRADER],
]);

const recorder = recordingFetch([]);
const http = new HttpClient(new ProviderGate('arch', { ...DEFAULT_GATE_POLICY, maxAttempts: 1 }), {
  fetch: recorder.fetch,
  answeredStatuses: [400, 403, 404, 409, 422],
  preciseIntegers: true,
});
const get = (path: string): Promise<unknown> => http.json({ url: `${ARCH_API_URL}${path}` });

/** Rows of each list: enough, and no more. */
const ROWS = 60;
/** The markets the tests name, besides those of the accounts. */
const NAMED = new Set(['BTC-PERP', 'ETH-PERP', 'DOGE-PERP', 'XAU-PERP']);
const KEY = /^[0-9a-f]{64}$/;
const HIDDEN = '0'.repeat(63);

/** The two accounts under their made-up names, any other key as a zero. */
const anonymous = (value: unknown): unknown =>
  JSON.parse(preciseJson(value), (_key, field: unknown, context?: { source?: string }) => {
    if (typeof field === 'string' && KEY.test(field)) return names.get(field) ?? `${HIDDEN}1`;
    const unsafe = typeof field === 'number' && !Number.isSafeInteger(field) && /^-?\d+$/.test(context?.source ?? '');
    return unsafe ? BigInt(context?.source ?? 0) : field;
  });

function prices(): Promise<string[]> {
  return new Promise((done, failed) => {
    const socket = new WebSocket(ARCH_WS_URL);
    const messages: string[] = [];
    const timer = setTimeout(() => {
      failed(new Error('no prices'));
    }, 20_000);
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify(SUBSCRIBE));
    });
    socket.addEventListener('message', (event) => {
      messages.push(String(event.data));
      if (messages.length < 2) return;
      clearTimeout(timer);
      socket.close();
      done(messages);
    });
  });
}

const recordedAt = new Date();
await get('/markets');
await get(`/candles?market=0&interval=1h&limit=1000&before=${String(recordedAt.getTime())}`);
for (const account of accounts) {
  for (const path of ['/account', '/orders/history', '/fills', '/funding/payments', '/api-keys']) {
    await get(`${path}?account=${account}`);
  }
}
const order = { account: NO_ACCOUNT, market: 0, side: 'buy', lots: 100, kind: { type: 'market' }, limit_price: 1 };
await http.json({
  url: `${ARCH_API_URL}/orders`,
  method: 'POST',
  body: {
    ...order,
    ...{ reduce_only: false, expires_at_ms: recordedAt.getTime() + 60_000, nonce: recordedAt.getTime() * 1000 },
    ...{ isolated_margin: 0, signer: NO_ACCOUNT, signature: '00'.repeat(64) },
  },
});

const used = new Set<number>();
for (const { request, response } of recorder.exchanges) {
  if (!/\/(?:account|fills|orders\/history|funding\/payments)\?/.test(request.url)) continue;
  const body = response.body as { positions?: { market: number }[] } | { market: number }[];
  const rows = Array.isArray(body) ? body.slice(0, ROWS) : (body.positions ?? []);
  for (const row of rows) used.add(row.market);
}
function trimmed(body: unknown, url: string): unknown {
  if (url.endsWith('/markets')) {
    return (body as { market: number; symbol: string }[]).filter((m) => used.has(m.market) || NAMED.has(m.symbol));
  }
  if (!Array.isArray(body)) return body;
  return url.includes('/candles') ? body.slice(-ROWS) : body.slice(0, ROWS);
}
const exchanges = recorder.exchanges.map(({ request, response }): RecordedExchange => {
  let { url } = request;
  for (const [account, name] of names) url = url.replace(account, name);
  return { request: { ...request, url }, response: { ...response, body: anonymous(trimmed(response.body, url)) } };
});

const stream = (await prices()).map((text) => {
  const { type, markets } = JSON.parse(text) as { type: string; markets: { market: number }[] };
  return JSON.stringify({ type, markets: markets.filter((m) => m.market < 6) });
});
const text = `${preciseJson({ recordedAt, stream, exchanges }, 1)}\n`;
if (accounts.some((a) => text.includes(a))) throw new Error('an account is still named');
writeFileSync(resolve(import.meta.dirname, '../fixtures/arch-orders.json'), text);
console.warn(`saved fixtures/arch-orders.json: ${String(text.length)} characters`);
