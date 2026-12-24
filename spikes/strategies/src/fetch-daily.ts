import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { archive, archiveRows, json, pool, sleep } from './net.ts';

/**
 * Daily candles and daily funding of every USDT perp Binance has listed since 2020, delisted ones included, from its
 * public archive; the running month comes from the API. One file per symbol in output/daily/.
 * `node src/fetch-daily.ts`; a file that exists is kept.
 */
const DAY = 86_400_000;
const OUT = new URL('../output/daily/', import.meta.url);
const END = Date.UTC(2026, 11, 23);
const MONTH = Date.UTC(2026, 11, 1);
const ROOT = 'data/futures/um/monthly';
/** Days that the archive lacks for about fifty symbols; the API has them. */
const HOLES: readonly [number, number][] = [
  [Date.UTC(2022, 1, 26), Date.UTC(2022, 2, 1)],
  [Date.UTC(2022, 3, 1), Date.UTC(2022, 3, 3)],
];

/** [day start, open, high, low, close, quote volume, sum of the funding rates paid in (start, end], payments]. */
export type DailyRow = [number, number, number, number, number, number, number, number];

const dayOf = (t: number) => Math.floor(t / DAY) * DAY;
/** A payment at midnight belongs to the day that ends: whoever opens at midnight does not pay it. */
const fundingDay = (t: number) => dayOf(Math.round(t / 60_000) * 60_000 - 1);

async function candles(symbol: string, live: boolean): Promise<number[][]> {
  const files = (await archive(`${ROOT}/klines/${symbol}/1d/`, 'files')).filter((f) => f.endsWith('.zip'));
  const rows = (await pool(files, 4, archiveRows)).flat();
  const have = new Set(rows.map((r) => Number(r[0])));
  for (const [from, to] of HOLES) {
    if (!have.has(from - DAY) || have.has(from)) continue;
    rows.push(...(await json(`https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=1d&startTime=${from}&endTime=${to - 1}&limit=5`)));
  }
  if (live) {
    const recent = await json(
      `https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=1d&startTime=${MONTH}&endTime=${END - 1}&limit=40`,
    );
    rows.push(...recent);
  }
  return rows.map((r) => [Number(r[0]), Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4]), Number(r[7])]);
}

async function funding(symbol: string): Promise<[number, number][]> {
  const files = (await archive(`${ROOT}/fundingRate/${symbol}/`, 'files')).filter((f) => f.endsWith('.zip'));
  // calc_time, funding_interval_hours, last_funding_rate
  return (await pool(files, 4, archiveRows)).flat().map((r) => [Number(r[0]), Number(r[2])]);
}

function daily(rows: number[][], payments: [number, number][]): DailyRow[] {
  const paid = new Map<number, [number, number]>();
  for (const [t, rate] of payments) {
    const day = fundingDay(t);
    const sum = paid.get(day) ?? [0, 0];
    paid.set(day, [sum[0] + rate, sum[1] + 1]);
  }
  const byDay = new Map(rows.filter((r) => r[0]! < END).map((r) => [r[0]!, r]));
  const out = [...byDay.values()]
    .sort((a, b) => a[0]! - b[0]!)
    .map((r): DailyRow => [r[0]!, r[1]!, r[2]!, r[3]!, r[4]!, r[5]!, ...(paid.get(r[0]!) ?? ([0, 0] as const))]);
  while (out.length > 0 && out[out.length - 1]![5] === 0) out.pop();
  return out;
}

export async function download(symbol: string, live: boolean): Promise<void> {
  const [rows, payments] = [await candles(symbol, live), await funding(symbol)];
  writeFileSync(new URL(`${symbol}.json`, OUT), JSON.stringify(daily(rows, payments)));
}

if (import.meta.main) {
  mkdirSync(OUT, { recursive: true });
  const info = await json('https://fapi.binance.com/fapi/v1/exchangeInfo');
  const status = new Map<string, { type: string; status: string }>(
    info.symbols.map((s: any) => [s.symbol, { type: s.contractType, status: s.status }]),
  );
  const folders = await archive(`${ROOT}/klines/`, 'folders');
  const symbols = folders.map((f) => f.split('/').at(-2)!).filter((s) => /^[A-Z0-9]+USDT$/.test(s));
  const crypto = symbols.filter((s) => !status.get(s)?.type.startsWith('TRADIFI'));
  console.log(`${symbols.length} USDT perps in the archive, ${crypto.length} without stocks and commodities`);
  writeFileSync(new URL('../output/symbols.json', import.meta.url), JSON.stringify(crypto.map((s) => [s, status.get(s) ?? null])));
  const todo = crypto.filter((s) => !existsSync(new URL(`${s}.json`, OUT)));
  let done = 0;
  await pool(todo, 10, async (symbol) => {
    await download(symbol, status.get(symbol)?.status === 'TRADING');
    if (++done % 50 === 0) console.log(`${done}/${todo.length}`);
  });
  // The running month's funding: the API allows 500 requests every 5 minutes.
  const live = crypto.filter((s) => status.get(s)?.status === 'TRADING');
  const flag = new URL('../output/funding-december.json', import.meta.url);
  const have: Record<string, [number, number][]> = existsSync(flag) ? JSON.parse(readFileSync(flag, 'utf8')) : {};
  for (const [i, symbol] of live.entries()) {
    if (have[symbol]) continue;
    const rows = await json(
      `https://fapi.binance.com/fapi/v1/fundingRate?symbol=${symbol}&startTime=${MONTH + 60_000}&endTime=${END + 60_000}&limit=1000`,
    );
    have[symbol] = rows.map((r: any) => [Number(r.fundingTime), Number(r.fundingRate)]);
    if (i % 100 === 99) {
      console.log(`december funding ${i + 1}/${live.length}`);
      writeFileSync(flag, JSON.stringify(have));
    }
    await sleep(700);
  }
  writeFileSync(flag, JSON.stringify(have));
  console.log('done');
}
