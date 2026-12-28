import { gate, load, MAJORS, play, Rules } from './r18.ts';
import { BOTS, ready, run } from './r19.ts';

/** Research 19: with today's method the account inside the hour must give back the one of research 18. `node src/r19-check.ts` */
const sum = (x: Iterable<number>) => [...x].reduce((s, v) => s + v, 0);
for (const coin of MAJORS) {
  const market = ready(coin);
  BOTS.forEach((bot, i) => {
    const old: number[] = [];
    const b = load(coin, '1h');
    play(b, new Rules(b).signals(bot.family, bot.p), gate(b, 1), 2, 6, 1, (_, __, ___, gross, cost, paid) => old.push(100 * (gross - cost - paid)));
    const got = run(market, i, {});
    const daily = sum(got.gross) - sum(got.cost) - sum(got.paid);
    console.log(`${coin} ${bot.name}: before ${old.length} trades ${sum(old).toFixed(2)}, now ${got.trades.length} ${sum(got.trades.map((t) => t.net)).toFixed(2)}, by days ${daily.toFixed(2)}, largest gap in a trade ${old.length === got.trades.length ? Math.max(...old.map((v, k) => Math.abs(v - got.trades[k]!.net))).toFixed(3) : '-'}`);
  });
}
