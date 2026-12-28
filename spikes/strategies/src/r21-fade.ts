import { big, fade, show, small, wild, won, type Fade } from './r20-fade.ts';

/** Research 21: the trade against the break with a goal three times its stop, beside the frozen one. `node src/r21-fade.ts` */
const SPLIT = Date.UTC(2024, 0, 1) / 86_400_000;
for (const [stop, target] of [[6, 2], [2 / 3, 2], [1, 3], [2, 6]] as const) {
  const f: Fade = { bot: 0, stop, target, hours: 48, trend: false };
  const [m, c] = [big.flatMap((r) => fade(r, f, wild)), small.flatMap((r) => fade(r, f, wild))];
  const capital = (x: typeof m) => x.reduce((s, t) => s + t.net * Math.min(3, 1 / t.risk), 0) / 3 / 7;
  console.log(`stop ${stop.toFixed(2)} target ${target} | 20-23 ${show(m.filter((t) => t.day < SPLIT))} | 24-26 ${show(m.filter((t) => t.day >= SPLIT))} | won ${won(m)}% | a year ${capital(m).toFixed(1)}% of the capital | coins ${show(c)} won ${won(c)}%`);
}
