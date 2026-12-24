import { eightBots } from './bench.ts';
import { dateOf, indexOf, loadPanel, median, trades, window, type Coin } from './panel.ts';
import { hyperliquidPanel } from './run-hyperliquid.ts';
import { between, byYear, correlation, day, figures, line, mean, pct, std, tStat } from './stats.ts';
import { asKnown, beforeUnlocks, onBinance, onHyperliquid, today, type Closed, type ShortOptions, type Unlock, type UnlockRun } from './unlocks.ts';

/** Checks on X, decided after seeing its result: `node src/run-unlock-checks.ts known|control|stop|seven|hyperliquid`. */
const FROM = day('2025-01-01');
const binance = loadPanel();
const events = today(onBinance(binance));
const archived = asKnown(onBinance(binance), 30);
const MAIN: ShortOptions = { least: 0.05 };

function describe(name: string, list: readonly Closed[]): void {
  if (list.length < 3) return console.log(`  ${name}: ${list.length} shorts`);
  const net = list.map((c) => c.own + c.cover + c.funding);
  console.log(`  ${name}: ${list.length} shorts, coin ${pct(mean(list.map((c) => c.own)))}, cover ${pct(mean(list.map((c) => c.cover)))}, funding ${pct(mean(list.map((c) => c.funding)))}, net ${pct(mean(net))}, median ${pct(median([...net]))}, wins ${pct(net.filter((x) => x > 0).length / net.length, 0)}, worst ${pct(Math.min(...net), 0)}, t ${((mean(net) / std(net)) * Math.sqrt(net.length)).toFixed(1)}`);
}
function show(name: string, r: UnlockRun, from = FROM): void {
  console.log(line(name, between(r.series, from)));
  console.log('  ', [...byYear(between(r.series, from))].map(([y, f]) => `${y} ${pct(f.total)} (${pct(-f.drawdown)})`).join('  '), `correlation with the eight bots ${correlation(between(r.series, from), between(eightBots(), from)).toFixed(2)}`);
  describe('shorts', r.closed.filter((c) => dateOf(c.opened) >= from));
}
const key = (u: Unlock) => `${u.coin.symbol} ${u.day}`;

const checks: Record<string, () => void> = {
  // Were these unlocks really public before the short? The archived copies of the site say so, or not.
  known: () => {
    const since = '2023-05-01';
    const start = indexOf(since);
    const runs = [['today', events], ['then', archived]] as const;
    for (const [name, list] of runs) {
      for (const [how, o] of [['main', {}], ['stop 50%', { stop: 0.5 }], ['at least 1%', { least: 0.01 }], ['at least 10%', { least: 0.1 }], ['32 coins as cover', { hedge: 32 }]] as const) {
        const r = beforeUnlocks(binance, list, { ...MAIN, start, ...o });
        show(`schedules of ${name}, ${how}`, r, day(since));
        if (how === 'main') for (const y of [2023, 2024, 2025, 2026]) describe(String(y), r.closed.filter((c) => new Date(dateOf(c.opened)).getUTCFullYear() === y));
      }
    }
    const large = (list: readonly Unlock[]) => new Map(list.filter((u) => u.share >= 0.05 && u.day - 30 >= start && u.day < indexOf('2026-12-23') && trades(u.coin, u.day - 30) && u.day - 30 - u.coin.first >= 30 && median(window(u.coin.volume, u.day - 30, 30)) >= 5e6).map((u) => [key(u), u]));
    const [a, b] = [large(events), large(archived)];
    for (const y of [2023, 2024, 2025, 2026]) {
      const of = (m: Map<string, Unlock>) => [...m.keys()].filter((k) => new Date(dateOf(Number(k.split(' ')[1]))).getUTCFullYear() === y);
      console.log(`${y}: ${of(a).length} unlocks of at least 5% in the schedules of today, ${of(b).length} in those public then, ${of(a).filter((k) => b.has(k)).length} in both`);
    }
  },
  // Is it the unlock, or do young coins with few tokens around fall all the time?
  control: () => {
    const r = beforeUnlocks(binance, events, MAIN);
    const busy = new Map<string, [number, number][]>();
    for (const u of events) if (u.share >= 0.05) busy.set(u.coin.symbol, [...(busy.get(u.coin.symbol) ?? []), [u.day - 30, u.day]]);
    const old = (c: Coin, i: number) => i - c.first;
    const btc = binance.get('BTCUSDT')!;
    const rows = r.closed.filter((c) => dateOf(c.opened) >= FROM).map((c) => {
      const coin = binance.get(c.symbol)!;
      const [i, j] = [c.opened, c.closed];
      const near = [...binance.values()].filter((x) => x.symbol !== c.symbol && x.symbol !== 'BTCUSDT' && trades(x, i) && trades(x, j) && old(x, i) >= 30 && median(window(x.volume, i, 30)) >= 5e6 && !(busy.get(x.symbol) ?? []).some(([a, b]) => a < j && b > i));
      const [young, all] = [near.filter((x) => Math.abs(Math.log(old(x, i) / old(coin, i))) < Math.log(1.5)), near];
      const fall = (g: Coin[]) => mean(g.map((x) => 1 - x.open[j]! / x.open[i]!));
      return { own: c.own, young: young.length >= 5 ? fall(young) : NaN, all: fall(all), btc: 1 - btc.open[j]! / btc.open[i]! };
    });
    const test = (name: string, v: number[]) => console.log(`${name}: ${pct(mean(v))} a short, t ${((mean(v) / std(v)) * Math.sqrt(v.length)).toFixed(1)}, ${v.length} shorts`);
    test('the coin before its unlock falls', rows.map((x) => x.own));
    test('BTC in the same days falls', rows.map((x) => x.btc));
    test('all the other coins fall', rows.map((x) => x.all));
    const same = rows.filter((x) => !Number.isNaN(x.young));
    test('coins of the same age fall', same.map((x) => x.young));
    test('more than all the others', rows.map((x) => x.own - x.all));
    test('more than those of the same age', same.map((x) => x.own - x.young));
  },
  // The app always asks for a stop.
  stop: () => {
    for (const stop of [undefined, 0.3, 0.5, 1]) {
      const r = beforeUnlocks(binance, events, { ...MAIN, ...(stop ? { stop } : {}) });
      show(`stop ${stop ? pct(stop, 0) : 'none'}, whole period`, r, day('2020-03-01'));
      console.log(line('   since 2025', between(r.series, FROM)), `stops ${r.closed.filter((c) => c.stopped).length}`);
    }
  },
  // The seven conditions again with a stop at 50%, on the schedules of today and on those public at the time.
  seven: () => {
    for (const [name, list, since] of [['today', events, '2020-03-01'], ['then', archived, '2023-05-01']] as const) {
      const run = (o: Partial<ShortOptions> = {}) => beforeUnlocks(binance, list, { ...MAIN, stop: 0.5, start: indexOf(since), ...o });
      const main = run();
      const annual = (r: UnlockRun) => figures(between(r.series, FROM)).annual;
      const gains = new Map<string, number>();
      for (const c of main.closed) if (dateOf(c.opened) >= FROM) gains.set(c.symbol, (gains.get(c.symbol) ?? 0) + c.own + c.cover);
      const best = new Set([...gains].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([symbol]) => symbol));
      const near = [run({ before: 14 }), run({ before: 0, after: 30 }), run({ least: 0.01 }), run({ least: 0.1 }), run({ hedge: 32 })].map(annual);
      const whole = between(main.series, day(since));
      console.log(`schedules of ${name}, stop 50%: 1 after ${pct(annual(main))} | 2 fall ${pct(-figures(whole).drawdown)} | 3 double costs ${pct(annual(run({ k: 2 })))} | 4 correlation ${correlation(whole, eightBots()).toFixed(2)} | 5 neighbours ${near.map((v) => pct(v)).join(', ')} | 6 without ${[...best].join(', ')} ${pct(annual(run({ skip: best })))} | 7 t ${tStat(whole).toFixed(2)}`);
    }
  },
  hyperliquid: () => {
    const coins = hyperliquidPanel();
    const find = onHyperliquid(coins);
    const start = indexOf('2024-08-22');
    for (const [name, list] of [['schedules of today', today(find)], ['as public then', asKnown(find, 30)]] as const) {
      for (const minVolume of [5e6, 1e6]) {
        for (const stop of [undefined, 0.5]) show(`Hyperliquid, ${name}, volume ≥ ${minVolume / 1e6}M, ${stop ? 'stop 50%' : 'no stop'}`, beforeUnlocks(coins, list, { ...MAIN, btc: 'BTC', minVolume, start, ...(stop ? { stop } : {}) }));
      }
    }
  },
};
checks[process.argv[2] ?? '']!();
