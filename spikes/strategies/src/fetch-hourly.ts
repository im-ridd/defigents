import { mkdirSync } from 'node:fs';
import { everTraded, hasHours, HOUR, HOURLY, saveHours } from './hourly.ts';
import { archive, archiveRows, json, pool } from './net.ts';

/**
 * Hourly candles, from Binance's public archive, of every coin that was among the 40 most traded perps at the start of a
 * month; the running month comes from the API. `node src/fetch-hourly.ts`; a file that exists is kept.
 */
const MONTH = Date.UTC(2026, 11, 1);
const END = Date.UTC(2026, 11, 23);

async function fetchCoin(symbol: string): Promise<number> {
  const files = (await archive(`data/futures/um/monthly/klines/${symbol}/1h/`, 'files')).filter((f) => f.endsWith('.zip'));
  const pick = (r: readonly (string | number)[]) => [r[0], r[1], r[2], r[3], r[4], r[7]].map(Number);
  const months = await pool(files, 6, async (key) => (await archiveRows(key)).map(pick));
  const live = (await json(`https://fapi.binance.com/fapi/v1/klines?symbol=${symbol}&interval=1h&startTime=${MONTH}&endTime=${END - 1}&limit=1000`).catch(() => [])) ?? [];
  const rows = [...months.flat(), ...live.map(pick)].filter((r) => r[0]! < END);
  if (rows.length === 0) return 0;
  const first = Math.min(...months.flat().slice(0, 1).map((r) => r[0]!), rows[0]![0]!);
  const last = rows.at(-1)![0]!;
  const out = new Float32Array(((last - first) / HOUR + 1) * 5).fill(NaN);
  for (const [t, ...values] of rows) if (values[4]! > 0) out.set(values, ((t! - first) / HOUR) * 5);
  saveHours(symbol, first, out);
  return rows.length;
}

mkdirSync(HOURLY, { recursive: true });
const wanted = everTraded(40).filter((s) => !hasHours(s));
console.log(wanted.length, 'coins to fetch');
let done = 0;
await pool(wanted, 3, async (symbol) => {
  const rows = await fetchCoin(symbol).catch((error: unknown) => `failed: ${String(error).slice(0, 120)}`);
  done += 1;
  if (done % 20 === 0 || typeof rows === 'string') console.log(new Date().toISOString().slice(11, 19), done, 'of', wanted.length, symbol, rows);
});
console.log('finished');
