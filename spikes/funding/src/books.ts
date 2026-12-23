import { readFileSync, writeFileSync, existsSync } from 'node:fs';

/** Cost in basis points of crossing each book now for a small order (half spread + impact), per venue and coin. */
const SIZE = Number(process.env.SIZE ?? 1000);
const coins = Object.keys(JSON.parse(readFileSync(new URL('../output/binance.json', import.meta.url), 'utf8')));
const get = async (url: string, body?: unknown): Promise<any> => {
  const r = await fetch(url, { signal: AbortSignal.timeout(12_000), headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
};
type Level = [number, number];
interface Book { bids: Level[]; asks: Level[] }
const pairs = (rows: any[], p: string | number, q: string | number): Level[] => rows.map((r) => [Number(r[p]), Number(r[q])]);

function cross(side: Level[], mid: number): number | undefined {
  let left = SIZE, base = 0;
  for (const [price, size] of side) {
    const usd = Math.min(left, price * size);
    base += usd / price;
    left -= usd;
    if (left <= 0) return (Math.abs(SIZE / base - mid) / mid) * 10_000;
  }
  return undefined;
}

const lighterIds = new Map<string, number>((await get('https://mainnet.zklighter.elliot.ai/api/v1/orderBooks')).order_books.filter((b: any) => b.market_type === 'perp').map((b: any) => [b.symbol, b.market_id]));
const venues: Record<string, [number, (c: string) => Promise<Book>]> = {
  hyperliquid: [150, async (c) => { const d = await get('https://api.hyperliquid.xyz/info', { type: 'l2Book', coin: c }); return { bids: pairs(d.levels[0], 'px', 'sz'), asks: pairs(d.levels[1], 'px', 'sz') }; }],
  pacifica: [900, async (c) => { const d = await get(`https://api.pacifica.fi/api/v1/book?symbol=${c}`); return { bids: pairs(d.data.l[0], 'p', 'a'), asks: pairs(d.data.l[1], 'p', 'a') }; }],
  extended: [100, async (c) => { const d = await get(`https://api.starknet.extended.exchange/api/v1/info/markets/${c}-USD/orderbook`); return { bids: pairs(d.data.bid, 'price', 'qty'), asks: pairs(d.data.ask, 'price', 'qty') }; }],
  lighter: [1000, async (c) => { const d = await get(`https://mainnet.zklighter.elliot.ai/api/v1/orderBookOrders?market_id=${lighterIds.get(c)}&limit=100`); return { bids: pairs(d.bids, 'price', 'remaining_base_amount'), asks: pairs(d.asks, 'price', 'remaining_base_amount') }; }],
  aster: [150, async (c) => { const d = await get(`https://fapi.asterdex.com/fapi/v1/depth?symbol=${c}USDT&limit=100`); return { bids: pairs(d.bids, 0, 1), asks: pairs(d.asks, 0, 1) }; }],
  dydx: [150, async (c) => { const d = await get(`https://indexer.dydx.trade/v4/orderbooks/perpetualMarket/${c}-USD`); return { bids: pairs(d.bids, 'price', 'size'), asks: pairs(d.asks, 'price', 'size') }; }],
  binance: [100, async (c) => { const d = await get(`https://fapi.binance.com/fapi/v1/depth?symbol=${c}USDT&limit=100`); return { bids: pairs(d.bids, 0, 1), asks: pairs(d.asks, 0, 1) }; }],
};
const out: Record<string, Record<string, number>> = {};
await Promise.all(Object.entries(venues).map(async ([v, [pause, read]]) => {
  const costs: Record<string, number> = {};
  let error = '';
  for (const c of coins) {
    try {
      const b = await read(c);
      const bid = b.bids[0]?.[0], ask = b.asks[0]?.[0];
      if (!bid || !ask) continue;
      const mid = (bid + ask) / 2;
      const buy = cross(b.asks, mid), sell = cross(b.bids, mid);
      if (buy !== undefined && sell !== undefined) costs[c] = Number(((buy + sell) / 2).toFixed(2));
    } catch (e) { error = String(e).slice(0, 80); }
    await new Promise((r) => setTimeout(r, pause));
  }
  out[v] = costs;
  const s = Object.values(costs).sort((a, b) => a - b);
  console.log(v.padEnd(12), 'coins', s.length, 'median', s[Math.floor(s.length / 2)], 'p80', s[Math.floor(s.length * 0.8)], 'BTC', costs.BTC, 'ETH', costs.ETH, 'SOL', costs.SOL, error);
}));
writeFileSync(new URL('../output/books.json', import.meta.url), JSON.stringify(out, null, 1));
