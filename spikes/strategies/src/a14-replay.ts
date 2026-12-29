import { DEFAULT_GATE_POLICY, HttpClient, ProviderGate, WeightBudget } from '../../../packages/providers/src/index.ts';
import { BinancePerpCandles } from '../../../packages/adapters-market/src/index.ts';
import { HYPERLIQUID_WEIGHT_PER_MINUTE, HyperliquidApi, HyperliquidCandles } from '../../../packages/hyperliquid/src/index.ts';
import { HYPERLIQUID, MARKET_CANDLE_MS, perpAssetId, type MarketCandle, type MarketCandleProvider, type MarketCandleRequest } from '../../../packages/core/src/index.ts';
import { BtcSwings, type IdeaProgress, type IdeaResult, type NewIdea } from '../../../packages/strategies/src/index.ts';
import { TradeIdeaFinder, type OpenIdea, type TradeIdeaStore } from '../../../apps/worker/src/jobs/trade-ideas.ts';

/** Agents 14-1: the worker's own job on today's public prices, replayed hour by hour over the last days. Saves nothing. `node src/a14-replay.ts 14` */
const DAYS = Number(process.argv[2] ?? 14);
const HOUR = 3_600_000;
const NOW = Date.now();
const FIRST = Math.floor(NOW / HOUR) * HOUR - DAYS * 24 * HOUR;
const http = (name: string) => new HttpClient(new ProviderGate(name, { ...DEFAULT_GATE_POLICY, minIntervalMs: 250 }), { timeoutMs: 30_000 });

/** Reads each market once, wide enough for the whole replay; answers from that. */
class Kept implements MarketCandleProvider {
  readonly #of: MarketCandleProvider;
  readonly #all = new Map<string, Promise<readonly MarketCandle[]>>();
  constructor(of: MarketCandleProvider) { this.#of = of; }
  get id() { return this.#of.id; }
  get source() { return this.#of.source; }
  get maxCandles() { return this.#of.maxCandles; }
  supports(m: Parameters<MarketCandleProvider['supports']>[0]) { return this.#of.supports(m); }
  async marketCandles(r: MarketCandleRequest) {
    const key = `${r.market} ${r.interval}`;
    if (!this.#all.has(key)) this.#all.set(key, this.#read(r));
    return (await this.#all.get(key)!).filter((c) => c.start >= r.from && c.start <= r.to);
  }
  async #read(r: MarketCandleRequest) {
    const page = 990 * MARKET_CANDLE_MS[r.interval];
    const out = new Map<number, MarketCandle>();
    if (this.source === 'hyperliquid') return this.#of.marketCandles({ ...r, to: new Date(NOW) });
    for (let from = r.from.getTime(); from <= NOW; from += page) {
      for (const c of await this.#of.marketCandles({ ...r, from: new Date(from), to: new Date(Math.min(NOW, from + page)) })) out.set(c.start.getTime(), c);
    }
    return [...out.values()];
  }
}

type Row = OpenIdea & { key: string; result: IdeaResult | null; facts: NewIdea['facts'] };
const rows: Row[] = [];
const store: TradeIdeaStore = {
  open: (s, c) => Promise.resolve(rows.find((r) => r.key === `${s} ${c}` && r.result === null) ?? null),
  follow: (id: string, progress: IdeaProgress, result) => { const i = rows.findIndex((r) => r.id === id); rows[i] = { ...rows[i]!, progress, result }; return Promise.resolve(true); },
  add: (s, idea, progress) => {
    const key = `${s} ${idea.plan.coin}`;
    if (rows.some((r) => r.key === key && (r.result === null || r.plan.at === idea.plan.at))) return Promise.resolve(false);
    rows.push({ id: `${key} ${idea.plan.at}`, key, plan: idea.plan, progress, result: null, facts: idea.facts });
    return Promise.resolve(true);
  },
};

const binance = new Kept(new BinancePerpCandles({ http: http('binance') }));
const api = new HyperliquidApi({ info: http('hyperliquid'), stats: http('hyperliquid-stats'), budget: new WeightBudget(HYPERLIQUID_WEIGHT_PER_MINUTE) });
const days = await binance.marketCandles({ market: perpAssetId(HYPERLIQUID, 'BTC'), interval: '1d', from: new Date(NOW - 1900 * 24 * HOUR), to: new Date(NOW) });
const swings = new BtcSwings(days.map(({ start, close }) => ({ start, close })));
let now = FIRST;
const finder = new TradeIdeaFinder({
  providers: [new Kept(new HyperliquidCandles({ id: 'hl', network: 'mainnet', api })), binance],
  swings: () => Promise.resolve(swings),
  store,
  clock: { now: () => now, sleep: () => Promise.resolve() },
});
for (let t = FIRST + 60_000; t <= NOW; t += HOUR) { now = t; await finder.run(); }
const time = (t: number) => new Date(t).toISOString().slice(5, 16).replace('T', ' ');
const p = (n: number | null) => (n === null ? '-' : n.toPrecision(5));
console.log(`BTC now: ${JSON.stringify(swings.at(NOW))}`);
for (const r of rows) console.log(`${r.key.padEnd(24)} ${r.plan.side.padEnd(5)} ${time(r.plan.at)} entry ${p(r.plan.entry)} stop ${p(r.plan.stop)} target ${p(r.plan.target)} vol ${r.facts.volume?.toFixed(1)} -> ${r.result === null ? 'open' : `${r.result.ending} ${time(r.result.at)} ${r.result.result.toFixed(2)}`}`);
console.log(`${rows.length} ideas in ${DAYS} days, sum ${rows.reduce((s, r) => s + (r.result?.result ?? 0), 0).toFixed(2)}`);
