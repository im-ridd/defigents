import { writeFileSync } from 'node:fs';
import { dailyCloses, fiveMinutes, resample } from './candles.ts';
import { archiveRows, json, pool } from './net.ts';
import { DAY, day, regimes } from './stats.ts';

/**
 * One-minute candles of the days when a coin is in a range (and of the day after, when the grid closes), to see how much
 * candidate E depends on the path assumed inside a candle. `node src/fetch-minutes.ts BTC`
 */
const coin = process.argv[2] ?? 'BTC';
const phase = regimes(dailyCloses(coin, resample(fiveMinutes(coin), DAY)));
const days = [...phase].filter(([t, p]) => t >= day('2020-01-01') && t < day('2026-12-23') && (p === 'range' || phase.get(t - DAY) === 'range')).map(([t]) => t);
const rows = await pool(days, 12, async (t) => {
  const date = new Date(t).toISOString().slice(0, 10);
  const symbol = `${coin}USDT`;
  const found = await archiveRows(`data/futures/um/daily/klines/${symbol}/1m/${symbol}-1m-${date}.zip`);
  if (found.length > 0) return found;
  return (await json(`https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=1m&startTime=${t}&endTime=${t + DAY - 1}&limit=1500`)) as string[][];
});
const flat = new Float64Array(rows.flat().flatMap((r) => [Number(r[0]), Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4]), Number(r[5])]));
writeFileSync(new URL(`../output/majors/${coin}-1m-range.f64`, import.meta.url), Buffer.from(flat.buffer));
console.log(coin, 'days', days.length, 'candles', flat.length / 6, 'days without data', rows.filter((r) => r.length === 0).length);
