import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { json, sleep } from './net.ts';
import { median } from './panel.ts';

/**
 * Hyperliquid's own prices and funding, delisted perps included: daily candles of every perp, the daily funding of every
 * coin until 2026-04-03 from the file behind its public statistics page (the same numbers as the API, checked), and then
 * the hourly funding from the API, only for the weeks when a coin was among the 32 most traded (candidate A) and for its
 * first days (candidate D). The API allows 1,200 points a minute: about half an hour; what exists is kept.
 * `node src/fetch-hyperliquid.ts`
 */
const STATS = 'https://d2v1fiwobg9w6.cloudfront.net/funding_rate';
/** First Monday whose weeks need the API: its seven days before are already there. */
const RECENT = Date.UTC(2026, 2, 30);
const API = 'https://api.hyperliquid.xyz/info';
const DAY = 86_400_000;
const HOUR = 3_600_000;
const END = Date.UTC(2026, 11, 23);
const ROOT = new URL('../output/hyperliquid/', import.meta.url);
const file = (kind: string, coin: string) => new URL(`${kind}/${coin.replace(/[^A-Za-z0-9]/g, '_')}.json`, ROOT);

/** [day start, open, high, low, close, volume in dollars]. */
export type Day = [number, number, number, number, number, number];
/** Coins that are not coins: gold and stablecoins. */
export const NOT_COINS = new Set(['PAXG', 'XAUT', 'USDE', 'USTC', 'USUAL_OLD']);
export const TOP = 32;

const read = <T>(url: URL, empty: T): T => (existsSync(url) ? JSON.parse(readFileSync(url, 'utf8')) : empty);

/** Asks and then waits for as long as the answer weighs, the time of the answer included. */
async function ask(body: object, weight: (rows: unknown[]) => number): Promise<any[]> {
  const asked = Date.now();
  const rows = (await json(API, body).catch((error: Error) => console.log('no answer', JSON.stringify(body), error.message))) as any[];
  await sleep(Math.max(0, (weight(rows ?? []) / 1200) * 60_000 * 1.05 - (Date.now() - asked)));
  return rows ?? [];
}

export function universe(): { coin: string; gone: boolean }[] {
  return read(new URL('universe.json', ROOT), []);
}
export const candlesOf = (coin: string): Day[] => read(file('daily', coin), []);
export const fundingOf = (coin: string): Record<string, number> => read(file('funding', coin), {});

/** Funding paid in a day by coin and day start; the file gives it a year (times 365). */
export function dailyFunding(): Map<string, Map<number, number>> {
  const rows: { time: string; coin: string; sum_funding: number }[] = read<any>(new URL('funding-daily.json', ROOT), { chart_data: [] }).chart_data;
  const out = new Map<string, Map<number, number>>();
  for (const { time, coin, sum_funding } of rows) {
    if (!out.has(coin)) out.set(coin, new Map());
    out.get(coin)!.set(Date.parse(`${time}Z`), sum_funding / 365);
  }
  return out;
}

/** Every Monday: the coins listed for 60 days, with at least 5 million a day, by median volume of 30 days (as `carry`). */
export function members(monday: number, all: ReadonlyMap<string, Map<number, Day>>, first: ReadonlyMap<string, number>): string[] {
  const out: [string, number][] = [];
  for (const [coin, days] of all) {
    const traded = (t: number) => (days.get(t)?.[5] ?? 0) > 0;
    if (NOT_COINS.has(coin) || monday - first.get(coin)! < 60 * DAY || !traded(monday) || !traded(monday - DAY)) continue;
    const volume = median(Array.from({ length: 30 }, (_, k) => days.get(monday - (k + 1) * DAY)?.[5] ?? 0));
    if (volume >= 5e6) out.push([coin, volume]);
  }
  return out.sort((a, b) => b[1] - a[1]).slice(0, TOP).map(([c]) => c);
}

async function fundingFor(coin: string, from: number, to: number): Promise<void> {
  const have = fundingOf(coin);
  let start = from;
  while (start < to && have[start] !== undefined) start += HOUR;
  while (start < to) {
    const rows = await ask({ type: 'fundingHistory', coin, startTime: start, endTime: to - 1 }, (r) => 20 + r.length / 20);
    for (const r of rows) have[Math.round(Number(r.time) / HOUR) * HOUR] = Number(r.fundingRate);
    if (rows.length === 0) break;
    start = Math.round(Number(rows.at(-1).time) / HOUR) * HOUR + HOUR;
  }
  writeFileSync(file('funding', coin), JSON.stringify(have));
}

/** Joins the weeks of a coin into stretches: a week needs the seven days before it and its own seven. */
function stretches(mondays: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const m of mondays) {
    const [from, to] = [m - 7 * DAY, Math.min(END, m + 7 * DAY)];
    const last = out.at(-1);
    if (last && from <= last[1]) last[1] = to;
    else out.push([from, to]);
  }
  return out;
}

if (import.meta.main) {
  for (const kind of ['daily', 'funding']) mkdirSync(new URL(`${kind}/`, ROOT), { recursive: true });
  const stats = new URL('funding-daily.json', ROOT);
  if (!existsSync(stats)) writeFileSync(stats, JSON.stringify(await json(STATS)));
  const meta = await json(API, { type: 'meta' });
  const coins: { coin: string; gone: boolean }[] = meta.universe.map((u: any) => ({ coin: u.name, gone: u.isDelisted === true }));
  writeFileSync(new URL('universe.json', ROOT), JSON.stringify(coins));
  for (const [i, { coin }] of coins.entries()) {
    if (existsSync(file('daily', coin))) continue;
    const rows = await ask({ type: 'candleSnapshot', req: { coin, interval: '1d', startTime: Date.UTC(2023, 0, 1), endTime: END - 1 } }, (r) => 20 + r.length / 60);
    const days = rows.map((r): Day => {
      const [o, h, l, c, v] = [r.o, r.h, r.l, r.c, r.v].map(Number) as [number, number, number, number, number];
      return [r.t, o, h, l, c, (v * (o + h + l + c)) / 4];
    });
    writeFileSync(file('daily', coin), JSON.stringify(days));
    if (i % 25 === 24) console.log(`candles ${i + 1}/${coins.length}`);
  }
  const all = new Map(coins.map(({ coin }) => [coin, new Map(candlesOf(coin).map((d) => [d[0], d]))]));
  const first = new Map([...all].map(([coin, days]) => [coin, Math.min(...days.keys())]));
  const wanted = async (from: number, to: number) => {
    const weeks = new Map<string, number[]>();
    for (let m = from; m < to; m += 7 * DAY) for (const coin of members(m, all, first)) weeks.set(coin, [...(weeks.get(coin) ?? []), m]);
    let done = 0;
    for (const [coin, mondays] of weeks) {
      for (const [a, b] of stretches(mondays)) await fundingFor(coin, a, b);
      if (++done % 10 === 0) console.log(`funding from ${new Date(from).toISOString().slice(0, 10)}: ${done}/${weeks.size} coins`);
    }
    console.log(`funding from ${new Date(from).toISOString().slice(0, 10)}: complete`);
  };
  for (const { coin } of coins) {
    const start = first.get(coin)!;
    if (Number.isFinite(start) && start > RECENT - 10 * DAY) await fundingFor(coin, start, Math.min(END, start + 9 * DAY));
  }
  console.log('funding of the first days: complete');
  await wanted(RECENT, END);
  console.log('done');
}
