/**
 * Records what the app reads from Imperial (ADR 0057), from its public API, its price stream and the
 * chain: the markets, a public account with positions, orders, trades, funding and deposits, and an
 * address without an account. The list of markets is cut to those that matter. Nothing is sent, and
 * no key is used. Run by hand: `pnpm --filter @defigents/imperial record-fixtures`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import { SOLANA_PUBLIC_RPC, SolanaAccounts } from '@defigents/solana';
import {
  IMPERIAL_READ_STATUSES,
  IMPERIAL_REFUSAL_STATUSES,
  IMPERIAL_WS_URL,
  ImperialApi,
  ImperialChain,
  ImperialExchange,
  ImperialVenue,
  ImperialVenueAccounts,
} from '../src/index.ts';
import { SUBSCRIBE } from '../src/stream.ts';
import { NO_ACCOUNT, TRADING_ACCOUNT } from '../src/test-addresses.ts';

const HOUR_MS = 3_600_000;
const NEVER_PLACED = NO_ACCOUNT;
/** Kept besides those of the account: large coins, a stock, a coin nobody trades. */
const MARKETS = ['BTC', 'ETH', 'SOL', 'HYPE', 'ZEC', 'NVDA', 'XAU', 'WIF'];

const recorder = recordingFetch([]);
const http = (name: string, answeredStatuses: readonly number[], preciseIntegers = false): HttpClient =>
  new HttpClient(new ProviderGate(name, { ...DEFAULT_GATE_POLICY, minIntervalMs: 250, maxAttempts: 1 }), {
    fetch: recorder.fetch,
    answeredStatuses,
    preciseIntegers,
  });
const api = new ImperialApi({ http: http('imperial', IMPERIAL_READ_STATUSES) });
const chain = new ImperialChain(new SolanaAccounts({ http: http('solana', [], true), url: SOLANA_PUBLIC_RPC }));
const venue = new ImperialVenue({
  id: 'imperial-venue',
  api,
  chain,
  exchange: new ImperialExchange({ http: http('imperial', IMPERIAL_REFUSAL_STATUSES) }),
});
const accounts = new ImperialVenueAccounts({ id: 'imperial-accounts', api, chain });

/** Two messages with the prices of every market, as they come. */
async function streamFrames(): Promise<string[]> {
  const frames: string[] = [];
  const socket = new WebSocket(IMPERIAL_WS_URL);
  await new Promise<void>((done, fail) => {
    const timer = setTimeout(() => {
      fail(new Error('no prices in 30 seconds'));
    }, 30_000);
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify(SUBSCRIBE));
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
const since = new Date(recordedAt.getTime() - 12 * HOUR_MS);
const depositsSince = new Date(recordedAt.getTime() - 720 * HOUR_MS);
await venue.instruments();
const overview = await accounts.overview(TRADING_ACCOUNT);
const open = await venue.openOrders(TRADING_ACCOUNT);
await accounts.overview(NO_ACCOUNT);
await accounts.deposits(TRADING_ACCOUNT, depositsSince);
const fills = await venue.fills(TRADING_ACCOUNT, since);
const funding = await venue.funding(TRADING_ACCOUNT, since);
const past = await api.pastOrders(TRADING_ACCOUNT, Math.floor(since.getTime() / 1000));
const resting = past.find((o) => o.status === 'pending');
const stopped = past.find((o) => o.status === 'executed' && o.orderType === 'stop_limit');
if (!resting || !stopped) throw new Error('the account has no such orders now');
await api.order(resting.orderPda);
await api.order(stopped.orderPda);
await api.order(NEVER_PLACED);

const symbols = new Set(MARKETS);
const isKept = (row: { readonly symbol: string }): boolean => symbols.has(row.symbol);
/** Only the markets kept, and the positions that traded since then. */
function trimmed(exchange: RecordedExchange): RecordedExchange {
  const { url } = exchange.request;
  const answered = (body: unknown): RecordedExchange => ({ ...exchange, response: { ...exchange.response, body } });
  if (url.endsWith('/armada/markets')) return answered((exchange.response.body as { symbol: string }[]).filter(isKept));
  if (!url.includes('/trades?')) return exchange;
  const { dataList } = exchange.response.body as { dataList: { lastActionAt: number }[] };
  return answered({ dataList: dataList.filter((t) => t.lastActionAt * 1000 >= since.getTime()) });
}
/** The last answer to each request. */
const answers = new Map(recorder.exchanges.map((e) => [JSON.stringify(e.request), trimmed(e)]));
function trimmedFrame(frame: string): string {
  const message = JSON.parse(frame) as { tickers?: { symbol: string }[] };
  return message.tickers === undefined
    ? frame
    : JSON.stringify({ ...message, tickers: message.tickers.filter(isKept) });
}

const stream = (await streamFrames()).map(trimmedFrame);
const folder = resolve(import.meta.dirname, '../fixtures');
mkdirSync(folder, { recursive: true });
const saved = { recordedAt, since, depositsSince, exchanges: [...answers.values()], stream };
writeFileSync(resolve(folder, 'imperial.json'), `${preciseJson(saved, 2)}\n`);
console.warn(
  `saved fixtures/imperial.json: ${String(overview.positions.length)} positions, ${String(open.length)} orders, ` +
    `${String(fills.length)} fills, ${String(funding.length)} funding payments`,
);
