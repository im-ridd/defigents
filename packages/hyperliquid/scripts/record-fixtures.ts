/**
 * Records the Hyperliquid fixtures from the public API (no key needed), ONCE: account, the last
 * minute of fills and the account curves of an HLP strategy account (a protocol vault, public),
 * the leaderboard, cut to its first 30 rows (the real file is ~40 MB), and the market context
 * (metaAndAssetCtxs and predictedFundings, cut to their first 60 coins), and the vaults (the
 * open ones from $100k plus a few others, without their PnL series: the real file is ~14 MB).
 * Run manually: `pnpm --filter @defigents/hyperliquid record-fixtures` (everything) or
 * `... record-fixtures market` / `... record-fixtures vaults` (one part only). Only public data is used.
 * `... record-fixtures venue` records the account side of Agents 3-5: the overview of the same HLP
 * account, and a withdrawal with a made-up signature posted to the testnet, which refuses it.
 * `... record-fixtures deposits` records the ledger of a public account that deposited (ADR 0052).
 * `... record-fixtures engine` records what the engine reads (Agents 3-6a): the perp markets (first
 * ones only), the HLP account's open orders, own fills and funding, and a few frames of the mid
 * price stream.
 * `... record-fixtures perps` records the public quotes (first 60 coins) and the book of SOL (ADR 0045).
 * `... record-fixtures candles` records a day of BTC in 15-minute candles (Agents 3-10c).
 * `... record-fixtures funding` records three days of BTC's settled hourly funding (Agents 4-4).
 * `... record-fixtures execution <run.json>` records the VenueAdapter contract (Agents 3-6): two answers of
 * `/exchange` from the spike's mainnet run (an order with take profit and stop, an expired action), then
 * the reads of the spike's throwaway account (orders, fills, funding, account, lookups by client id).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decimal, HYPERLIQUID, orderIdOf, perpAssetId, traderAddress } from '@defigents/core';
import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, WeightBudget } from '@defigents/providers';
import { preciseJson, recordingFetch, type RecordedExchange } from '@defigents/providers/testing';
import {
  HYPERLIQUID_WEIGHT_PER_MINUTE,
  HyperliquidAccounts,
  HyperliquidApi,
  HyperliquidCandles,
  HyperliquidExchange,
  HyperliquidPerps,
  HyperliquidFundingHistory,
  HYPERLIQUID_WS_URLS,
  HyperliquidLeaderboard,
  HyperliquidMarket,
  HyperliquidVenue,
  HyperliquidVaults,
  HyperliquidVenueAccounts,
} from '../src/index.ts';
import { DEPOSITOR, DEPOSITS_SINCE, HLP_STRATEGY, SPIKE_ACCOUNT, UNSIGNED_WITHDRAWAL } from '../src/test-addresses.ts';

const LEADERBOARD_ROWS = 30;
const MARKET_COINS_KEPT = 60;
const VAULT_MIN_TVL = 100_000;
const OTHER_VAULTS_KEPT = 12;
const LEDGER_UPDATES_KEPT = 10;

function save(file: string, data: unknown): void {
  const dir = resolve(import.meta.dirname, '../fixtures');
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, file), `${preciseJson(data, 2)}\n`);
  console.warn(`saved fixtures/${file}`);
}

const recorder = recordingFetch([]);
const gate = (service: string): ProviderGate =>
  new ProviderGate(service, { ...DEFAULT_GATE_POLICY, minIntervalMs: 500 });
const api = new HyperliquidApi({
  info: new HttpClient(gate('hyperliquid'), { fetch: recorder.fetch }),
  stats: new HttpClient(gate('hyperliquid-stats'), { fetch: recorder.fetch, timeoutMs: 120_000 }),
  budget: new WeightBudget(HYPERLIQUID_WEIGHT_PER_MINUTE),
});

/** The market answers cut to their first coins: the universe, its contexts and their fundings. */
function trimMarket(exchanges: readonly RecordedExchange[]): RecordedExchange[] {
  const typeOf = (e: RecordedExchange): string | undefined => (e.request.body as { type?: string } | undefined)?.type;
  const kept = new Set<string>();
  const cut = exchanges.map((exchange): RecordedExchange => {
    if (typeOf(exchange) !== 'metaAndAssetCtxs') return exchange;
    const [meta, ctxs] = exchange.response.body as [{ universe: { name: string }[] }, unknown[]];
    const universe = meta.universe.slice(0, MARKET_COINS_KEPT);
    for (const asset of universe) kept.add(asset.name);
    const body = [{ ...meta, universe }, ctxs.slice(0, MARKET_COINS_KEPT)];
    return { ...exchange, response: { ...exchange.response, body } };
  });
  return cut.map((exchange): RecordedExchange => {
    if (typeOf(exchange) !== 'predictedFundings') return exchange;
    const body = (exchange.response.body as [string, unknown][]).filter(([coin]) => kept.has(coin));
    return { ...exchange, response: { ...exchange.response, body } };
  });
}

async function recordMarket(): Promise<void> {
  recorder.exchanges.length = 0;
  const figures = await new HyperliquidMarket({ id: 'hyperliquid-market', api }).metrics();
  console.warn(`market: ${figures.length} figures`);
  save('hyperliquid-market.json', {
    recordedAt: new Date().toISOString(),
    exchanges: trimMarket(recorder.exchanges),
  });
}

async function recordPerps(): Promise<void> {
  recorder.exchanges.length = 0;
  const perps = new HyperliquidPerps({ api });
  const quotes = await perps.quotes();
  await perps.book('SOL');
  const from = Math.floor(Date.now() / 60_000) * 60_000 - 3_600_000;
  await perps.tape('SOL', from, 60);
  console.warn(`perps: ${quotes.length} quotes, trades from ${from}`);
  save('hyperliquid-perps.json', trimMarket(recorder.exchanges));
}

interface RawVault {
  readonly summary: { readonly tvl: string; readonly isClosed: boolean };
}

/** The big open vaults and a few others (closed, small, HLP strategies), without the PnL series. */
function trimVaults(rows: readonly RawVault[]): unknown[] {
  const big = (row: RawVault): boolean => !row.summary.isClosed && Number(row.summary.tvl) >= VAULT_MIN_TVL;
  const kept = [...rows.filter(big), ...rows.filter((row) => !big(row)).slice(0, OTHER_VAULTS_KEPT)];
  return kept.map((row) => ({ ...row, pnls: [] }));
}

async function recordVaults(): Promise<void> {
  recorder.exchanges.length = 0;
  const vaults = await new HyperliquidVaults({ id: 'hyperliquid-vaults', api }).vaults();
  console.warn(`vaults: ${vaults.length} open`);
  save(
    'hyperliquid-vaults.json',
    recorder.exchanges.map((exchange): RecordedExchange => ({
      ...exchange,
      response: { ...exchange.response, body: trimVaults(exchange.response.body as RawVault[]) },
    })),
  );
}

const VENUE_POSITIONS_KEPT = 10;

/** The account's answer with its first positions only (the HLP account holds ~180). */
function trimPositions(exchanges: readonly RecordedExchange[]): RecordedExchange[] {
  return exchanges.map((exchange): RecordedExchange => {
    if ((exchange.request.body as { type?: string } | undefined)?.type !== 'clearinghouseState') return exchange;
    const body = exchange.response.body as { assetPositions: unknown[] };
    const assetPositions = body.assetPositions.slice(0, VENUE_POSITIONS_KEPT);
    return { ...exchange, response: { ...exchange.response, body: { ...body, assetPositions } } };
  });
}

/** The ledger of a public account from the day of a deposit, cut to its first updates. */
async function recordDeposits(): Promise<void> {
  recorder.exchanges.length = 0;
  await api.ledgerUpdates(DEPOSITOR, DEPOSITS_SINCE.getTime());
  const exchanges = recorder.exchanges.map((exchange): RecordedExchange => {
    const body = (exchange.response.body as unknown[]).slice(0, LEDGER_UPDATES_KEPT);
    return { ...exchange, response: { ...exchange.response, body } };
  });
  save('hyperliquid-deposits.json', { exchanges });
}

async function recordVenue(): Promise<void> {
  recorder.exchanges.length = 0;
  const exchange = new HyperliquidExchange({
    http: new HttpClient(gate('hyperliquid-exchange'), { fetch: recorder.fetch }),
    network: 'testnet',
  });
  const accounts = new HyperliquidVenueAccounts({ id: 'hyperliquid-accounts', network: 'mainnet', api, exchange });
  const overview = await accounts.overview(HLP_STRATEGY);
  const answer = await exchange.submit(UNSIGNED_WITHDRAWAL);
  console.warn(`venue: positions ${overview.positions.length}, refused withdrawal answer ${answer.status}`);
  save('hyperliquid-venue.json', {
    recordedAt: new Date().toISOString(),
    exchanges: trimPositions(recorder.exchanges),
  });
}

const ENGINE_MARKETS_KEPT = 20;
const ENGINE_ITEMS_KEPT = 12;
const STREAM_FRAMES = 2;
const STREAM_COINS_KEPT = 15;

/** Long answers cut to their first items: the universe, the open orders, the fills, the funding. */
function trimEngine(exchanges: readonly RecordedExchange[]): RecordedExchange[] {
  return trimPositions(exchanges).map((exchange): RecordedExchange => {
    const type = (exchange.request.body as { type?: string } | undefined)?.type;
    const body = exchange.response.body;
    if (type === 'meta') {
      const meta = body as { universe: unknown[] };
      return {
        ...exchange,
        response: { ...exchange.response, body: { universe: meta.universe.slice(0, ENGINE_MARKETS_KEPT) } },
      };
    }
    if (Array.isArray(body))
      return { ...exchange, response: { ...exchange.response, body: body.slice(0, ENGINE_ITEMS_KEPT) } };
    return exchange;
  });
}

/** A few `allMids` frames, each cut to its first coins. */
async function streamFrames(): Promise<string[]> {
  const socket = new WebSocket(HYPERLIQUID_WS_URLS.mainnet);
  const frames: string[] = [];
  await new Promise<void>((resolveFrames, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('no allMids frame in 90 s'));
    }, 90_000);
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'allMids' } }));
    });
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as { channel?: string; data?: { mids: Record<string, string> } };
      if (message.channel !== 'allMids' || !message.data) return;
      // Perps first (spot `@n` and outcome `#n` markets are left out by the stream adapter anyway), and one spot.
      const entries = Object.entries(message.data.mids);
      const perps = entries.filter(([coin]) => /^[A-Z0-9]/.test(coin)).slice(0, STREAM_COINS_KEPT);
      const others = entries.filter(([coin]) => !/^[A-Z0-9]/.test(coin)).slice(0, 2);
      const mids = Object.fromEntries([...perps, ...others]);
      frames.push(JSON.stringify({ channel: 'allMids', data: { mids } }));
      if (frames.length >= STREAM_FRAMES) {
        clearTimeout(timer);
        resolveFrames();
      }
    });
  });
  socket.close();
  return frames;
}

async function recordEngine(): Promise<void> {
  recorder.exchanges.length = 0;
  const exchange = new HyperliquidExchange({
    http: new HttpClient(gate('hyperliquid-exchange'), { fetch: recorder.fetch }),
    network: 'mainnet',
  });
  const venue = new HyperliquidVenue({ id: 'hyperliquid-venue', network: 'mainnet', api, exchange });
  const now = Date.now();
  const since = new Date(now - 60_000);
  const fundingSince = new Date(now - 2 * 3_600_000);
  const instruments = await venue.instruments();
  const open = await venue.openOrders(HLP_STRATEGY);
  const fills = await venue.fills(HLP_STRATEGY, since);
  const funding = await venue.funding(HLP_STRATEGY, fundingSince);
  const account = await venue.account(HLP_STRATEGY);
  const stream = await streamFrames();
  console.warn(
    `engine: ${instruments.length} markets, ${open.length} open, ${fills.length} fills, ${funding.length} funding, ` +
      `${account.positions.length} positions, ${stream.length} frames`,
  );
  save('hyperliquid-engine.json', {
    recordedAt: new Date(now).toISOString(),
    since: since.toISOString(),
    fundingSince: fundingSince.toISOString(),
    exchanges: trimEngine(recorder.exchanges),
    stream,
  });
}

interface SpikeCall {
  readonly label: string;
  readonly request: { readonly action: { readonly type: string; readonly orders?: { c?: string }[] } };
  readonly status: number;
  readonly response: unknown;
}

const EXCHANGE_URL = 'https://api.hyperliquid.xyz/exchange';

/** One `/exchange` call of the spike's run, as the fixtures keep a request and its answer. */
function spikeExchange(call: SpikeCall): RecordedExchange {
  return {
    request: { method: 'POST', url: EXCHANGE_URL, body: call.request },
    response: { status: call.status, body: call.response },
  };
}

async function recordExecution(runFile: string | undefined): Promise<void> {
  if (runFile === undefined) throw new Error('usage: record-fixtures execution <path of mainnet-run.json>');
  const run = JSON.parse(readFileSync(runFile, 'utf8')) as { at: string; user: string; recorded: SpikeCall[] };
  if (run.user !== SPIKE_ACCOUNT) throw new Error('not the run of the spike account');
  const find = (label: string): SpikeCall => {
    const call = run.recorded.find((c) => c.label.startsWith(label));
    if (!call) throw new Error(`no call "${label}" in the run`);
    return call;
  };
  const submitted = find('IOC buy with TP');
  const refused = find('order with expiresAfter in the past');
  const cloids = (submitted.request.action.orders ?? []).map((o) => o.c ?? '');
  const known = orderIdOf(cloids[1] ?? '');
  if (known === undefined) throw new Error('no client id on the take profit');
  const unknown = orderIdOf(`0x${'ab'.repeat(16)}`) ?? '';
  recorder.exchanges.length = 0;
  const exchange = new HyperliquidExchange({
    http: new HttpClient(gate('hyperliquid-exchange'), { fetch: recorder.fetch }),
    network: 'mainnet',
  });
  const venue = new HyperliquidVenue({ id: 'hyperliquid-venue', network: 'mainnet', api, exchange });
  const since = new Date(new Date(run.at).getTime() - 10 * 60_000);
  const open = await venue.openOrders(SPIKE_ACCOUNT);
  const fills = await venue.fills(SPIKE_ACCOUNT, since);
  const funding = await venue.funding(SPIKE_ACCOUNT, since);
  const account = await venue.account(SPIKE_ACCOUNT);
  const intent = {
    venue: HYPERLIQUID,
    market: perpAssetId(HYPERLIQUID, 'BTC'),
    side: 'buy',
    reduceOnly: false,
  } as const;
  const type = { kind: 'market', worstPrice: decimal('1') } as const;
  const lookUp = (id: string) =>
    venue.findOrder(SPIKE_ACCOUNT, {
      id,
      intent: { ...intent, type, size: decimal('1'), bot: null },
      venueOrderId: null,
      sendBy: null,
    });
  const views = [await lookUp(known), await lookUp(unknown)];
  console.warn(
    `execution: ${open.length} open, ${fills.length} fills, ${funding.length} funding, equity ${account.equity}, ` +
      `lookups ${views.map((v) => v?.status ?? 'none').join(', ')}`,
  );
  save('hyperliquid-execution.json', {
    recordedAt: run.at,
    since: since.toISOString(),
    known,
    unknown,
    submitted: spikeExchange(submitted),
    refused: spikeExchange(refused),
    exchanges: recorder.exchanges,
  });
}

/** A day of BTC in 15-minute candles (Agents 3-10c): the request is saved with the answer. */
async function recordCandles(): Promise<void> {
  recorder.exchanges.length = 0;
  const to = new Date(Math.floor(Date.now() / 900_000) * 900_000);
  const request = {
    market: perpAssetId(HYPERLIQUID, 'BTC'),
    interval: '15m' as const,
    from: new Date(to.getTime() - 86_400_000),
    to,
  };
  const candles = await new HyperliquidCandles({ id: 'hyperliquid-candles', network: 'mainnet', api }).candles(request);
  console.warn(`candles: ${candles.length}`);
  save('hyperliquid-candles.json', {
    recordedAt: new Date().toISOString(),
    from: request.from.toISOString(),
    to: request.to.toISOString(),
    exchanges: [...recorder.exchanges],
  });
}

/** Three days of BTC's settled funding (Agents 4-4): the request is saved with the answer. */
async function recordFunding(): Promise<void> {
  recorder.exchanges.length = 0;
  const hour = 3_600_000;
  const to = new Date(Math.floor(Date.now() / hour) * hour - 2 * hour);
  const request = { market: perpAssetId(HYPERLIQUID, 'BTC'), from: new Date(to.getTime() - 71 * hour), to };
  const rates = await new HyperliquidFundingHistory({ id: 'hyperliquid-funding', api }).fundingHistory(request);
  console.warn(`funding: ${rates.length} hours`);
  save('hyperliquid-funding.json', {
    recordedAt: new Date().toISOString(),
    from: request.from.toISOString(),
    to: request.to.toISOString(),
    exchanges: [...recorder.exchanges],
  });
}

if (process.argv[2] === 'funding') {
  await recordFunding();
  process.exit(0);
}
if (process.argv[2] === 'candles') {
  await recordCandles();
  process.exit(0);
}
if (process.argv[2] === 'execution') {
  await recordExecution(process.argv[3]);
  process.exit(0);
}
if (process.argv[2] === 'engine') {
  await recordEngine();
  process.exit(0);
}
if (process.argv[2] === 'deposits') {
  await recordDeposits();
  process.exit(0);
}
if (process.argv[2] === 'venue') {
  await recordVenue();
  process.exit(0);
}
if (process.argv[2] === 'market') {
  await recordMarket();
  process.exit(0);
}
if (process.argv[2] === 'perps') {
  await recordPerps();
  process.exit(0);
}
if (process.argv[2] === 'vaults') {
  await recordVaults();
  process.exit(0);
}

const address = traderAddress(HLP_STRATEGY);
const since = new Date(Date.now() - 60_000);
const accounts = new HyperliquidAccounts({ id: 'hyperliquid', api });
const account = await accounts.account(address);
const fills = await accounts.fills(address, since);
const curves = await accounts.curves(address);
console.warn(
  `positions ${account.positions.length}, fills ${fills.fills.length}, all-time points ${curves.allTime.length}`,
);
save('hyperliquid-account.json', { since: since.toISOString(), exchanges: [...recorder.exchanges] });

recorder.exchanges.length = 0;
const entries = await new HyperliquidLeaderboard({ id: 'hyperliquid-leaderboard', api }).leaderboard();
console.warn(`leaderboard: ${entries.length} traders, keeping ${LEADERBOARD_ROWS}`);
const trimmed = recorder.exchanges.map((exchange): RecordedExchange => {
  const body = exchange.response.body as { leaderboardRows: unknown[] };
  return {
    ...exchange,
    response: { ...exchange.response, body: { leaderboardRows: body.leaderboardRows.slice(0, LEADERBOARD_ROWS) } },
  };
});
save('hyperliquid-leaderboard.json', trimmed);
await recordMarket();
await recordVaults();
