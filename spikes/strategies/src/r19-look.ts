import { gate, load, MAJORS, play, Rules, type Family } from './r18.ts';

/** Where the money of today's bots comes from, calm markets only: a picture, not a choice. `node src/r19-look.ts` */
const VERSIONS: [Family, number[], number, number][] = [['breakout', [72, 1 / 3], 2, 6], ['levels', [20, 48], 2, 6]];
const mean = (x: number[]) => x.reduce((s, v) => s + v, 0) / x.length;
for (const [family, p, stop, trail] of VERSIONS) {
  const trades: { net: number; gross: number; cost: number; hours: number; back: number[]; worst: number }[] = [];
  for (const coin of MAJORS) {
    const b = load(coin, '1h');
    play(b, new Rules(b).signals(family, p), gate(b, 1), stop, trail, 1, (j, opened, side, gross, cost, paid) => {
      // How far the price comes back past the entry, in ATR, within 3, 6, 12 hours or before the exit.
      const entry = b.o[opened]!;
      const atr = b.atr[opened - 1]!;
      const back = [3, 6, 12].map((h) => {
        let far = 0;
        for (let k = opened; k <= Math.min(j, opened + h - 1); k++) far = Math.max(far, (side > 0 ? entry - b.l[k]! : b.h[k]! - entry) / atr);
        return far;
      });
      trades.push({ net: 100 * (gross - cost - paid), gross: 100 * gross, cost: 100 * cost, hours: j - opened, back, worst: 0 });
    });
  }
  const wins = trades.filter((t) => t.net > 0);
  const losses = trades.filter((t) => t.net <= 0);
  const total = trades.reduce((s, t) => s + t.net, 0);
  const sorted = trades.map((t) => t.net).sort((a, b) => b - a);
  const top = (q: number) => sorted.slice(0, Math.round(q * sorted.length)).reduce((s, v) => s + v, 0);
  console.log(`\n${family}: ${trades.length} trades, won ${((100 * wins.length) / trades.length).toFixed(0)}%, average win ${mean(wins.map((t) => t.net)).toFixed(2)} loss ${mean(losses.map((t) => t.net)).toFixed(2)}, per trade net ${mean(trades.map((t) => t.net)).toFixed(3)} gross ${mean(trades.map((t) => t.gross)).toFixed(3)} cost ${mean(trades.map((t) => t.cost)).toFixed(3)}`);
  console.log(`  total ${total.toFixed(0)}; best 5% ${top(0.05).toFixed(0)}, best 10% ${top(0.1).toFixed(0)}, without the best 5% ${(total - top(0.05)).toFixed(0)}; hours held: wins ${mean(wins.map((t) => t.hours)).toFixed(0)}, losses ${mean(losses.map((t) => t.hours)).toFixed(0)}`);
  for (const depth of [0.25, 0.5, 1]) {
    console.log(`  came back ${depth} ATR within 3/6/12 h: ${[0, 1, 2].map((k) => {
      const yes = trades.filter((t) => t.back[k]! >= depth);
      const no = trades.filter((t) => t.back[k]! < depth);
      const big = sorted[Math.round(0.1 * sorted.length)]!;
      const kept = trades.filter((t) => t.net >= big && t.back[k]! >= depth).length / trades.filter((t) => t.net >= big).length;
      return `${((100 * yes.length) / trades.length).toFixed(0)}% (net ${mean(yes.map((t) => t.net)).toFixed(2)}, others ${mean(no.map((t) => t.net)).toFixed(2)}, big winners kept ${(100 * kept).toFixed(0)}%)`;
    }).join(' ')}`);
  }
}
