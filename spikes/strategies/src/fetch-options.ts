import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { DAY, day } from './stats.ts';

/**
 * The options on BTC really traded on Deribit in the last hours of every day, from its public archive: only those close to
 * the price and with 20 to 45 days left, to check idea V against real prices. `node src/fetch-options.ts` (it resumes).
 */
const FILE = new URL('../output/context/options.jsonl', import.meta.url);
const [FROM, TO] = [day('2024-02-01'), day('2026-10-30')];
const AT_ONCE = 3;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

interface Trade {
  timestamp: number;
  iv: number;
  instrument_name: string;
  index_price: number;
  direction: 'buy' | 'sell';
  amount: number;
}
/** [instant, days left, strike, call or put, implied volatility, price of BTC, who started the trade] */
type Row = [number, number, number, 'C' | 'P', number, number, 'buy' | 'sell'];

function rowOf(trade: Trade): Row | undefined {
  const name = /^BTC-(\d{1,2})([A-Z]{3})(\d{2})-(\d+)-([CP])$/.exec(trade.instrument_name);
  if (!name) return undefined;
  const until = Date.UTC(2000 + Number(name[3]), MONTHS.indexOf(name[2]!), Number(name[1]), 8);
  const left = (until - trade.timestamp) / DAY;
  const strike = Number(name[4]);
  const far = Math.abs(Math.log(strike / trade.index_price));
  if (left < 20 || left > 45 || far > 0.05 || !(trade.iv > 0)) return undefined;
  return [trade.timestamp, Number(left.toFixed(2)), strike, name[5] as 'C' | 'P', trade.iv, trade.index_price, trade.direction];
}

async function page(start: number, end: number): Promise<{ trades: Trade[]; has_more: boolean }> {
  const url = `https://history.deribit.com/api/v2/public/get_last_trades_by_currency_and_time?currency=BTC&kind=option&start_timestamp=${start}&end_timestamp=${end}&count=1000&sorting=desc`;
  for (let attempt = 1; ; attempt++) {
    try {
      const answer = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20_000) });
      if (answer.ok) return ((await answer.json()) as { result: { trades: Trade[]; has_more: boolean } }).result;
      if (attempt === 4) throw new Error(`answer ${answer.status}`);
    } catch (error) {
      if (attempt === 4) throw error;
    }
    await new Promise((done) => setTimeout(done, attempt * 3000));
  }
}

/** The last 12 hours of a day, at most three pages: enough trades close to the price even on a quiet day. */
async function fetchDay(t: number): Promise<void> {
  const rows: Row[] = [];
  let end = t + DAY - 1;
  for (let k = 0; k < 3 && rows.length < 12; k++) {
    const { trades, has_more } = await page(t + DAY / 2, end);
    rows.push(...trades.map(rowOf).filter((r) => r !== undefined));
    if (!has_more || trades.length === 0) break;
    end = trades.at(-1)!.timestamp - 1;
  }
  appendFileSync(FILE, `${JSON.stringify([t, rows])}\n`);
}

const done = new Set(existsSync(FILE) ? readFileSync(FILE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)[0]) : []);
const days: number[] = [];
for (let t = FROM; t < TO; t += DAY) if (!done.has(t)) days.push(t);
console.log(`${days.length} days to read`);
let count = 0;
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let t = days.shift(); t !== undefined; t = days.shift()) {
      await fetchDay(t);
      if (++count % 100 === 0) console.log(`${count} days, ${new Date().toISOString()}`);
    }
  }),
);
console.log('finished');
