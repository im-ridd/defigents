import { readFileSync } from 'node:fs';
import { gate, load, MAJORS, play, Rules, type Family } from './r18.ts';

/** Research 18: the fast account against the trades of the app's engine, at today's parameters. `node src/r18-check.ts` */
const TODAY: [string, Family, number[]][] = [['breakout', 'breakout', [72, 1 / 3]], ['support-resistance', 'levels', [20, 48]]];
for (const [bot, family, p] of TODAY)
  for (const coin of MAJORS) {
    const b = load(coin, '1h');
    const signals = new Rules(b).signals(family, p);
    const mine: { t: number; side: number; net: number; calm: boolean }[] = [];
    play(b, signals, gate(b, 0), 2, 6, 1, (_, opened, side, gross, cost, paid) => mine.push({ t: b.day[opened]!, side, net: 100 * (gross - cost - paid), calm: b.ratio[opened]! <= 1 }));
    const engine = (JSON.parse(readFileSync(new URL(`../output/r17/trades-${bot}-${coin}-1.json`, import.meta.url), 'utf8')) as { trades: { side: string; open: number; net: number }[] }).trades;
    const from = Math.floor(engine[0]!.open / 86_400_000);
    const same = mine.filter((m) => m.t >= from);
    const known = new Map<string, number>();
    for (const e of engine) known.set(`${Math.floor(e.open / 86_400_000)}${e.side}`, e.net / 10);
    const pairs = same.filter((m) => known.has(`${m.t}${m.side > 0 ? 'long' : 'short'}`)).map((m) => [m.net, known.get(`${m.t}${m.side > 0 ? 'long' : 'short'}`)!] as const);
    const mean = (x: number[]) => x.reduce((a, v) => a + v, 0) / x.length;
    const [mx, my] = [mean(pairs.map((q) => q[0])), mean(pairs.map((q) => q[1]))];
    const cov = mean(pairs.map(([x, y]) => (x - mx) * (y - my))) / Math.sqrt(mean(pairs.map(([x]) => (x - mx) ** 2)) * mean(pairs.map(([, y]) => (y - my) ** 2)));
    const calm = same.filter((m) => m.calm).map((m) => m.net);
    const wild = same.filter((m) => !m.calm).map((m) => m.net);
    console.log(`${bot} ${coin}: mine ${same.length} trades ${mean(same.map((m) => m.net)).toFixed(3)}%, engine ${engine.length} ${mean(engine.map((e) => e.net / 10)).toFixed(3)}%; same day and side ${pairs.length}, correlation ${cov.toFixed(3)}; calm ${mean(calm).toFixed(3)}%, agitated ${mean(wild).toFixed(3)}%`);
  }
