import { carry, MAIN, type CarryOptions, type CarryResult } from './carry.ts';
import { candlesOf, dailyFunding, fundingOf, NOT_COINS, universe } from './fetch-hyperliquid.ts';
import { judge } from './judge.ts';
import { listings, MAIN as SHORTS, type Short } from './listings.ts';
import { DAYS, FIRST, indexOf, loadPanel, trades, window, type Coin } from './panel.ts';
import { average, btcPhases, report, save } from './report.ts';
import { between, byYear, correlation, DAY, day, figures, line, mean, pct, std } from './stats.ts';

/**
 * Candidates A and D traded on Hyperliquid: its prices, volumes and funding. As in the source, A ranks the coins by the
 * funding of Binance; ranking them by Hyperliquid's own is shown apart.
 * `node src/run-hyperliquid.ts carry|weekdays|listings`
 */
const HOUR = 3_600_000;
const column = () => new Float64Array(DAYS).fill(NaN);

/** The hours of a day paid by whoever is in from its first instant, 01:00 to 24:00; the daily file counts 00:00 to 23:00. */
function paid(funding: Readonly<Record<string, number>>, daily: ReadonlyMap<number, number> | undefined, start: number): number {
  let [sum, known] = [0, 0];
  for (let h = 1; h <= 24; h++) {
    const rate = funding[start + h * HOUR];
    if (rate === undefined) continue;
    sum += rate;
    known += 1;
  }
  return known === 24 ? sum : (daily?.get(start) ?? (known === 0 ? NaN : sum));
}

export function hyperliquidPanel(): Map<string, Coin> {
  const out = new Map<string, Coin>();
  const daily = dailyFunding();
  for (const { coin } of universe()) {
    const days = candlesOf(coin);
    if (NOT_COINS.has(coin) || days.length === 0) continue;
    const funding = fundingOf(coin);
    const c: Coin = { symbol: coin, first: -1, last: -1, open: column(), high: column(), low: column(), close: column(), volume: column(), funding: column() };
    for (const [t, o, h, l, close, volume] of days) {
      const i = Math.round((t - FIRST) / DAY);
      if (i < 0 || i >= DAYS) continue;
      if (c.first === -1) c.first = i;
      c.last = i;
      [c.open[i], c.high[i], c.low[i], c.close[i], c.volume[i], c.funding[i]] = [o, h, l, close, volume, paid(funding, daily.get(coin), t)];
    }
    out.set(coin, c);
  }
  return out;
}

/** The Binance perp of a Hyperliquid coin on a day (kPEPE is 1000PEPE; a reused ticker has two lives). */
export function twins(binance: ReadonlyMap<string, Coin>): (coin: string, i: number) => Coin | undefined {
  return (coin, i) => {
    const symbol = `${coin.replace(/^k(?=[A-Z])/, '1000')}USDT`;
    return [binance.get(`${symbol}#2`), binance.get(symbol)].find((c) => c && trades(c, i) && i - c.first >= 7);
  };
}

/**
 * Hyperliquid's coins on the days when Binance has them too: a coin without its Binance perp has no score, so it is not
 * eligible on that day. The score is the funding of Binance (as in the source) or, apart, Hyperliquid's own.
 */
export function carryOnHyperliquid() {
  const coins = hyperliquidPanel();
  const twin = twins(loadPanel());
  const score = (own: boolean) => (coin: Coin, i: number) => {
    const other = twin(coin.symbol, i);
    return other ? window((own ? coin : other).funding, i, MAIN.signal).reduce((s, x) => s + x, 0) : NaN;
  };
  const start = indexOf('2024-01-01');
  const run = (own: boolean) => (o: Partial<CarryOptions> = {}): CarryResult => carry(coins, { ...MAIN, score: score(own), start, ...o });
  return { ranked: run(false), own: run(true) };
}

const tests = (all: readonly Short[], name: string) => {
  const net = all.map((s) => s.net).sort((a, b) => a - b);
  if (net.length < 3) return;
  console.log(
    `${name.padEnd(10)} n ${String(net.length).padStart(3)}  net mean ${pct(mean(net), 2)} median ${pct(net[net.length >> 1]!, 2)} t ${((mean(net) / std(net)) * Math.sqrt(net.length)).toFixed(2)} wins ${pct(net.filter((x) => x > 0).length / net.length, 0)} coin ${pct(mean(all.map((s) => s.coin)), 2)} funding ${pct(mean(all.map((s) => s.funding)), 2)} worst ${pct(net[0]!, 0)}`,
  );
};

function runCarry(): void {
  const { ranked, own } = carryOnHyperliquid();
  const main = ranked();
  report(main.series, main.book.days, btcPhases(), day('2025-01-01'));
  save('hyperliquid-carry', { series: main.series, days: main.book.days });
  console.log(`positions ${mean(main.size).toFixed(1)}, orders each ${mean(main.orders).toFixed(1)}; positions with unknown funding ${main.missing} of ${main.size.reduce((s, x) => s + x, 0)}; long side ${pct(main.sides.long)}, short side ${pct(main.sides.short)}; price ${pct(main.price)}, funding ${pct(main.funding)}`);
  const stopped = ranked({ stop: 0.5 });
  save('hyperliquid-carry-stop', { series: stopped.series, days: stopped.book.days });
  console.log(line('stop 50%', stopped.series), `stops ${stopped.stops}`);
  for (const [y, f] of byYear(stopped.series)) console.log(`   ${y} ${pct(f.total)} (${pct(-f.drawdown)})`);
  const paper = ranked({ stop: 0.5, minOrder: 0.01 });
  console.log(line('stop 50%, orders ≥ 1% (1,000 USDC)', paper.series));
  judge('   that one', paper.series, paper.book.days);
  console.log(line('stop 50%, costs x2', ranked({ stop: 0.5, costs: 2 }).series));
  console.log(line('costs x2', ranked({ costs: 2 }).series));
  console.log(line("ranked by Hyperliquid's own funding", own().series));
  const binance = loadPanel();
  const there = carry(binance, { ...MAIN, start: indexOf('2024-01-01') }).series;
  console.log(line('Binance, same days', there));
  console.log(`weekly correlation with Binance: ${correlation(main.series, there).toFixed(2)}; between the two rankings on Hyperliquid ${correlation(main.series, own().series).toFixed(2)}`);
}

function runWeekdays(): void {
  const { ranked, own } = carryOnHyperliquid();
  for (const [name, run] of [['ranked by Binance', ranked], ['ranked by Hyperliquid', own]] as const) {
    for (const stop of [undefined, 0.5]) {
      const runs = [1, 2, 3, 4, 5, 6, 7].map((weekday) => run({ weekday, ...(stop === undefined ? {} : { stop }) }).series);
      console.log(`${name}, ${stop ? 'stop 50%' : 'no stop'}: ${runs.map((s) => `${pct(figures(s).annual, 0)} (${pct(-figures(s).drawdown, 0)})`).join('  ')}`);
      console.log(line('   seven weekdays together', average(runs.map((series) => ({ series, days: [] }))).series));
    }
  }
}

function runListings(): void {
  const coins = hyperliquidPanel();
  const from = indexOf('2023-06-01');
  for (const [name, o] of [['no stop', {}], ['stop 50%', { stop: 0.5 }]] as const) {
    const r = listings(coins, 'BTC', { ...SHORTS, from, ...o });
    console.log(line(`listings, ${name}`, r.series));
    console.log(line('   after 2024-11-09', between(r.series, day('2024-11-09'))));
    tests(r.shorts, 'all');
    tests(r.shorts.filter((s) => s.opened >= indexOf('2024-11-09')), 'after');
    for (const y of [2023, 2024, 2025, 2026]) tests(r.shorts.filter((s) => s.opened >= indexOf(`${y}-01-01`) && s.opened < indexOf(`${y + 1}-01-01`)), String(y));
  }
}

if (import.meta.main) ({ carry: runCarry, weekdays: runWeekdays, listings: runListings })[process.argv[2] as 'carry']();
