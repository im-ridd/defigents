/**
 * Records what the engine reads from Pacifica (Agents 8-4), from the public API and stream: the
 * markets and prices, a public account with orders, positions, trades and funding, three lookups of
 * its orders (by its own id, one that triggered, one that does not exist) and two messages of the
 * price stream. Lists of every market are cut to those that matter. Nothing is sent. Run by hand:
 * `pnpm --filter @defigents/pacifica record-engine-fixtures`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decimal, PACIFICA, perpAssetId, type OrderIntent, type OrderToFind } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import {
  PACIFICA_READ_STATUSES,
  PACIFICA_REFUSAL_STATUSES,
  PACIFICA_WS_URLS,
  PacificaApi,
  PacificaExchange,
  PacificaOrdersApi,
  PacificaVenue,
} from '../src/index.ts';
import { TRADING_ACCOUNT, TRAILING_ACCOUNT } from '../src/test-addresses.ts';

const HOUR_MS = 3_600_000;
/** Markets kept besides those of the account: coins with much and with little volume, a stock, gold. */
const MARKETS = ['BTC', 'ETH', 'SOL', 'DOGE', 'NVDA', 'XAU', 'SOL-USDC'];
const NEVER_PLACED = '00000000-0000-4000-8000-000000000000';

const recorder = recordingFetch([]);
const http = (answeredStatuses: readonly number[]): HttpClient =>
  new HttpClient(new ProviderGate('pacifica', { ...DEFAULT_GATE_POLICY, minIntervalMs: 1000, maxAttempts: 1 }), {
    fetch: recorder.fetch,
    answeredStatuses,
  });
const reads = { http: http(PACIFICA_READ_STATUSES), network: 'mainnet' } as const;
const orders = new PacificaOrdersApi(reads);
const venue = new PacificaVenue({
  id: 'pacifica-venue',
  network: 'mainnet',
  api: new PacificaApi(reads),
  orders,
  exchange: new PacificaExchange({ http: http(PACIFICA_REFUSAL_STATUSES), network: 'mainnet' }),
});

/** Two messages with the prices of every market, as they come. */
async function streamFrames(): Promise<string[]> {
  const frames: string[] = [];
  const socket = new WebSocket(PACIFICA_WS_URLS.mainnet);
  await new Promise<void>((done, fail) => {
    const timer = setTimeout(() => {
      fail(new Error('no prices in 30 seconds'));
    }, 30_000);
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ method: 'subscribe', params: { source: 'prices' } }));
    });
    socket.addEventListener('message', (event) => {
      frames.push(String(event.data));
      if (frames.length < 3) return;
      clearTimeout(timer);
      done();
    });
  });
  socket.close();
  return frames;
}

const recordedAt = new Date();
await venue.instruments();
const account = await venue.account(TRADING_ACCOUNT);
await venue.openOrders(TRADING_ACCOUNT);
// A trailing stop of the venue's that closed a position (ADR 0058).
await orders.pastTrailingStops(TRAILING_ACCOUNT);
const since = new Date(recordedAt.getTime() - 24 * HOUR_MS);
const fills = await venue.fills(TRADING_ACCOUNT, since);
const fundingSince = new Date(recordedAt.getTime() - 3 * HOUR_MS);
await venue.funding(TRADING_ACCOUNT, fundingSince);

const { items: past } = await orders.past(TRADING_ACCOUNT, recordedAt.getTime());
const known = past.find((o) => o.client_order_id && o.order_status === 'filled' && !o.stop_price);
const triggered = past.find((o) => o.client_order_id && o.reason === 'stop_triggered');
if (!known?.client_order_id || !triggered?.client_order_id) throw new Error('the account has no such orders now');

const lookup = (row: typeof known, id: string): Omit<OrderToFind, 'sendBy'> & { sendBy: string } => {
  const market = perpAssetId(PACIFICA, row.symbol);
  const intent: OrderIntent = {
    venue: PACIFICA,
    market,
    side: row.side === 'bid' ? 'buy' : 'sell',
    size: row.amount,
    type: { kind: 'market', worstPrice: decimal('1') },
    reduceOnly: row.reduce_only,
    bot: null,
  };
  return { id, venueOrderId: null, intent, sendBy: new Date(row.created_at + 20_000).toISOString() };
};
const lookups = {
  known: lookup(known, known.client_order_id),
  triggered: lookup(triggered, triggered.client_order_id),
  unknown: lookup(known, NEVER_PLACED),
};
// The events of one order, as read when it is not among the last ones.
await orders.events(String(triggered.order_id));

const kept = new Set([...MARKETS, ...account.positions.map((p) => p.market.split(':').at(-1) ?? '')]);
/** Only the markets kept, in answers that list them all. */
function trimmed(exchange: RecordedExchange): RecordedExchange {
  if (!/\/info(?:\/prices)?$/.test(exchange.request.url)) return exchange;
  const body = exchange.response.body as { data: { symbol: string }[] };
  const data = body.data.filter((m) => kept.has(m.symbol));
  return { ...exchange, response: { ...exchange.response, body: { ...body, data } } };
}
const trimmedFrame = (frame: string): string => {
  const message = JSON.parse(frame) as { channel: string; data: unknown };
  if (!Array.isArray(message.data)) return frame;
  return JSON.stringify({ ...message, data: (message.data as { symbol: string }[]).filter((m) => kept.has(m.symbol)) });
};

const stream = (await streamFrames()).map(trimmedFrame);
const exchanges = recorder.exchanges.map(trimmed);
const dir = resolve(import.meta.dirname, '../fixtures');
mkdirSync(dir, { recursive: true });
writeFileSync(
  resolve(dir, 'pacifica-engine.json'),
  `${preciseJson({ recordedAt, since, fundingSince, lookups, exchanges, stream }, 2)}\n`,
);
console.warn(
  `saved fixtures/pacifica-engine.json: ${String(account.positions.length)} positions, ${String(fills.length)} fills, ` +
    `${String(exchanges.length)} exchanges, ${String(stream.length)} frames`,
);
