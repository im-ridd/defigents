import { readFileSync, writeFileSync } from 'node:fs';

/** Daily opening prices (00:00 UTC) of every venue and coin: the two legs of a trade do not move exactly together. */
const DAY = 86_400_000;
const END = Date.now(), START = END - 92 * DAY;
const coins = Object.keys(JSON.parse(readFileSync(new URL('../output/binance.json', import.meta.url), 'utf8')));
const get = async (url: string, body?: unknown): Promise<any> => {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) }).catch(() => undefined);
    if (r?.ok) return r.json();
    if (i === 2 || (r && r.status === 400)) throw new Error(String(r?.status));
    await new Promise((s) => setTimeout(s, 3000 * (i + 1)));
  }
};
const ids = new Map<string, number>((await get('https://mainnet.zklighter.elliot.ai/api/v1/orderBooks')).order_books.filter((b: any) => b.market_type === 'perp').map((b: any) => [b.symbol, b.market_id]));
const binanceLike = (base: string) => async (c: string) => (await get(`${base}/klines?symbol=${c}USDT&interval=1d&startTime=${START}&limit=100`)).map((k: any) => [k[0], Number(k[1])]);
const rows = (list: any[]) => list.map((k) => [k.t ?? k.T, Number(k.o)]);
const venues: Record<string, [number, (c: string) => Promise<[number, number][]>]> = {
  hyperliquid: [600, async (c) => rows(await get('https://api.hyperliquid.xyz/info', { type: 'candleSnapshot', req: { coin: c, interval: '1d', startTime: START, endTime: END } }))],
  pacifica: [5800, async (c) => rows((await get(`https://api.pacifica.fi/api/v1/kline?symbol=${c}&interval=1d&start_time=${START}&end_time=${END}`)).data)],
  extended: [100, async (c) => (await get(`https://api.starknet.extended.exchange/api/v1/info/candles/${c}-USD/trades?interval=P1D&limit=95`)).data.map((k: any) => [k.T, Number(k.o)])],
  lighter: [1100, async (c) => rows((await get(`https://mainnet.zklighter.elliot.ai/api/v1/candles?market_id=${ids.get(c)}&resolution=1d&start_timestamp=${START}&end_timestamp=${END}&count_back=95`)).c)],
  aster: [100, binanceLike('https://fapi.asterdex.com/fapi/v1')],
  binance: [100, binanceLike('https://fapi.binance.com/fapi/v1')],
};
/** `node src/prices.ts <venue...>`: one file per venue, so a slow one does not hold the others back. */
await Promise.all(process.argv.slice(2).map(async (v) => {
  const [pause, read] = venues[v]!;
  const out: Record<string, [number, number][]> = {};
  const listed = v === 'pacifica' ? Object.keys(JSON.parse(readFileSync(new URL('../output/pacifica.json', import.meta.url), 'utf8'))) : coins;
  for (const c of listed) {
    try { out[c] = await read(c); } catch { /* not listed there */ }
    writeFileSync(new URL(`../output/prices-${v}.json`, import.meta.url), JSON.stringify(out));
    await new Promise((r) => setTimeout(r, pause));
  }
  console.log(v, Object.keys(out).length, 'coins; BTC days', out.BTC?.length);
}));
