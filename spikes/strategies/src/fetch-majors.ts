import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { archive, archiveRows, json, pool } from './net.ts';

/**
 * 5-minute candles and every funding payment of the BTC, ETH and SOL perps on Binance since 2020, plus the daily closes
 * of their spot markets since 2017 (warm-up). Candles are a Float64Array: start, open, high, low, close, base volume.
 * `node src/fetch-majors.ts`; a file that exists is kept.
 */
const OUT = new URL('../output/majors/', import.meta.url);
const END = Date.UTC(2026, 11, 23);
const MONTH = Date.UTC(2026, 11, 1);
const ROOT = 'data/futures/um/monthly';
const FIVE = 300_000;
export const MAJORS = ['BTC', 'ETH', 'SOL'] as const;

async function candles(symbol: string): Promise<Float64Array> {
  const files = (await archive(`${ROOT}/klines/${symbol}/5m/`, 'files')).filter((f) => f.endsWith('.zip'));
  const parts = await pool(files, 6, async (key) =>
    Float64Array.from((await archiveRows(key)).flatMap((r) => [r[0], r[1], r[2], r[3], r[4], r[5]].map(Number))),
  );
  for (let from = MONTH; from < END; from += 1000 * FIVE) {
    const to = Math.min(END, from + 1000 * FIVE) - 1;
    const rows = await json(
      `https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=5m&startTime=${from}&endTime=${to}&limit=1000`,
    );
    parts.push(Float64Array.from(rows.flatMap((r: any) => [r[0], r[1], r[2], r[3], r[4], r[5]].map(Number))));
  }
  const all = new Float64Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

async function funding(symbol: string): Promise<[number, number][]> {
  const files = (await archive(`${ROOT}/fundingRate/${symbol}/`, 'files')).filter((f) => f.endsWith('.zip'));
  const old = (await pool(files, 6, archiveRows)).flat().map((r): [number, number] => [Number(r[0]), Number(r[2])]);
  const now = await json(
    `https://fapi.binance.com/fapi/v1/fundingRate?symbol=${symbol}&startTime=${MONTH + 60_000}&endTime=${END + 60_000}&limit=1000`,
  );
  return [...old, ...now.map((r: any): [number, number] => [Number(r.fundingTime), Number(r.fundingRate)])];
}

async function spot(symbol: string): Promise<[number, number][]> {
  const out: [number, number][] = [];
  for (let from = Date.UTC(2017, 7, 1); from < END; ) {
    const rows = await json(
      `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=1d&startTime=${from}&endTime=${END - 1}&limit=1000`,
    );
    if (rows.length === 0) break;
    out.push(...rows.map((r: any): [number, number] => [Number(r[0]), Number(r[4])]));
    from = Number(rows.at(-1)[0]) + 86_400_000;
  }
  return out;
}

if (import.meta.main) {
  mkdirSync(OUT, { recursive: true });
  for (const coin of MAJORS) {
    const symbol = `${coin}USDT`;
    const file = new URL(`${coin}-5m.f64`, OUT);
    if (!existsSync(file)) {
      const data = await candles(symbol);
      writeFileSync(file, Buffer.from(data.buffer));
    }
    const data = new Float64Array(new Uint8Array(readFileSync(file)).buffer);
    let gaps = 0;
    for (let i = 6; i < data.length; i += 6) gaps += (data[i]! - data[i - 6]!) / FIVE - 1;
    console.log(coin, data.length / 6, 'candles from', new Date(data[0]!).toISOString(), 'missing', gaps);
    const other = new URL(`${coin}-funding.json`, OUT);
    if (!existsSync(other)) writeFileSync(other, JSON.stringify({ funding: await funding(symbol), spot: await spot(symbol) }));
  }
}
