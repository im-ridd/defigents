import { existsSync, writeFileSync } from 'node:fs';

/**
 * 90 days of funding per hour (longs pay when positive) from public APIs, one file per venue in output/.
 * `node src/fetch.ts <venue>`; a file that exists is kept. Hyperliquid is slow on purpose: 1,200 of weight a minute.
 */
export type Series = Record<string, [number, number][]>;
const DAYS = 90;
const HOUR = 3_600_000;
const END = Math.floor(Date.now() / HOUR) * HOUR;
const START = END - DAYS * 24 * HOUR;
const COINS = 30;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function json(url: string, body?: unknown): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(20_000),
      headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    }).catch(() => undefined);
    if (res?.ok) return res.json();
    if (res && res.status < 500 && res.status !== 429) throw new Error(`${res.status} ${url}`);
    if (attempt === 4) throw new Error(`gave up on ${url} (${res?.status})`);
    await sleep(4000 * (attempt + 1));
  }
}

const HL = 'https://api.hyperliquid.xyz/info';

async function coins(): Promise<string[]> {
  const [meta, ctx] = await json(HL, { type: 'metaAndAssetCtxs' });
  return meta.universe
    .map((u: any, i: number) => ({ name: u.name, off: u.isDelisted, volume: Number(ctx[i].dayNtlVlm) }))
    .filter((c: any) => !c.off && /^[A-Z0-9]+$/.test(c.name))
    .sort((a: any, b: any) => b.volume - a.volume)
    .slice(0, COINS)
    .map((c: any) => c.name);
}

/** Payments every 1, 4 or 8 hours become one rate per hour; the gap to the previous payment is the interval. */
function hourly(payments: [number, number][]): [number, number][] {
  const sorted = payments.map(([t, r]): [number, number] => [Math.round(t / HOUR) * HOUR, r]).sort((a, b) => a[0] - b[0]);
  return sorted.flatMap(([t, rate], i) => {
    const before = sorted[i - 1]?.[0] ?? t - ((sorted[1]?.[0] ?? t + HOUR) - t);
    const hours = Math.min(8, Math.max(1, (t - before) / HOUR));
    return Array.from({ length: hours }, (_, k): [number, number] => [t - k * HOUR, rate / hours]);
  });
}

type Reader = (coin: string) => Promise<[number, number][]>;

const readers: Record<string, () => Promise<Reader>> = {
  hyperliquid: async () => async (coin) => {
    const out: [number, number][] = [];
    for (let from = START; from < END; ) {
      const rows = await json(HL, { type: 'fundingHistory', coin, startTime: from });
      await sleep(2300);
      if (rows.length === 0) break;
      out.push(...rows.map((r: any) => [r.time, Number(r.fundingRate)]));
      from = rows.at(-1).time + 1;
    }
    return out;
  },
  pacifica: async () => async (coin) => {
    const d = await json(`https://api.pacifica.fi/api/v1/funding_rate/history?symbol=${coin}&limit=2200`);
    await sleep(1500);
    return d.data.map((r: any) => [r.created_at, Number(r.funding_rate)]);
  },
  extended: async () => async (coin) => {
    const d = await json(`https://api.starknet.extended.exchange/api/v1/info/${coin}-USD/funding?startTime=${START}&endTime=${END + HOUR}&limit=2200`);
    return d.data.map((r: any) => [r.T, Number(r.f)]);
  },
  lighter: async () => {
    const books = (await json('https://mainnet.zklighter.elliot.ai/api/v1/orderBooks')).order_books;
    const ids = new Map<string, number>(books.filter((b: any) => b.market_type === 'perp').map((b: any) => [b.symbol, b.market_id]));
    return async (coin) => {
      const id = ids.get(coin);
      if (id === undefined) return [];
      const out: [number, number][] = [];
      for (let from = START; from < END; from += 700 * HOUR) {
        const to = Math.min(END, from + 700 * HOUR);
        const d = await json(`https://mainnet.zklighter.elliot.ai/api/v1/fundings?market_id=${id}&resolution=1h&start_timestamp=${from / 1000}&end_timestamp=${to / 1000}&count_back=750`);
        await sleep(1100);
        out.push(...d.fundings.map((r: any) => [r.timestamp * 1000, (Number(r.rate) / 100) * (r.direction === 'short' ? -1 : 1)]));
      }
      return out;
    };
  },
  dydx: async () => async (coin) => {
    const out: [number, number][] = [];
    for (let before = END + HOUR; before > START; ) {
      const d = await json(`https://indexer.dydx.trade/v4/historicalFunding/${coin}-USD?limit=1000&effectiveBeforeOrAt=${new Date(before).toISOString()}`);
      const rows = d.historicalFunding;
      if (rows.length === 0) break;
      out.push(...rows.map((r: any) => [Date.parse(r.effectiveAt), Number(r.rate)]));
      before = Date.parse(rows.at(-1).effectiveAt) - 1;
    }
    return out;
  },
  aster: async () => async (coin) => {
    const rows = await json(`https://fapi.asterdex.com/fapi/v1/fundingRate?symbol=${coin}USDT&startTime=${START}&limit=1000`);
    const more = rows.length === 1000 ? await json(`https://fapi.asterdex.com/fapi/v1/fundingRate?symbol=${coin}USDT&startTime=${rows.at(-1).fundingTime + 1}&limit=1000`) : [];
    const last = more.length === 1000 ? await json(`https://fapi.asterdex.com/fapi/v1/fundingRate?symbol=${coin}USDT&startTime=${more.at(-1).fundingTime + 1}&limit=1000`) : [];
    return hourly([...rows, ...more, ...last].map((r: any) => [r.fundingTime, Number(r.fundingRate)]));
  },
  binance: async () => async (coin) => {
    const rows = await json(`https://fapi.binance.com/fapi/v1/fundingRate?symbol=${coin}USDT&startTime=${START}&limit=1000`);
    return hourly(rows.map((r: any) => [r.fundingTime, Number(r.fundingRate)]));
  },
};

const venue = process.argv[2] ?? '';
const file = new URL(`../output/${venue}.json`, import.meta.url);
if (!readers[venue]) throw new Error(`venues: ${Object.keys(readers).join(', ')}`);
if (existsSync(file)) console.log(`${venue}: kept`);
else {
  const read = await readers[venue]();
  const out: Series = {};
  for (const coin of await coins()) {
    const rows = await read(coin).catch((e: Error) => (console.error(`${venue} ${coin}: ${e.message.slice(0, 90)}`), []));
    const clean = new Map(rows.map(([t, r]): [number, number] => [Math.round(t / HOUR) * HOUR, r]).filter(([t]) => t > START && t <= END));
    if (clean.size > 0) out[coin] = [...clean].sort((a, b) => a[0] - b[0]);
  }
  writeFileSync(file, JSON.stringify(out));
  console.log(`${venue}: ${Object.keys(out).length} coins, ${Object.values(out).map((s) => s.length).sort((a, b) => a - b)[0]} hours at least`);
}
