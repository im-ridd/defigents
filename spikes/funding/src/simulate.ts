import { existsSync, readFileSync } from 'node:fs';

/**
 * Perp against perp: short where funding is high, long where it is low, chosen each day only from the past.
 * Return on the whole capital, both legs at LEVERAGE; prices of the two legs are taken as equal.
 */
const HOUR = 3_600_000, DAY = 24;
const YEAR = 8760;
const LEVERAGE = 2; // N on each leg needs N/2 + N/2: the return on capital is the return on N
const MAKER = process.env.FEES === 'maker';
const TAKER: Record<string, number> = MAKER ? { hyperliquid: 1.5, pacifica: 1.5, extended: 0, lighter: 0, aster: 0, binance: 2 } : { hyperliquid: 4.5, pacifica: 4, extended: 3.5, lighter: 0, aster: 4, binance: 5 };
const load = (n: string) => JSON.parse(readFileSync(new URL(`../output/${n}.json`, import.meta.url), 'utf8'));
const books: Record<string, Record<string, number>> = load('books');
const venues = Object.keys(TAKER).filter((v) => existsSync(new URL(`../output/${v}.json`, import.meta.url)));
const END = Math.max(...venues.flatMap((v) => Object.values(load(v) as Record<string, [number, number][]>).map((s) => s.at(-1)![0])));
const N = 90 * DAY;
const START = Math.floor((END - (N - 1) * HOUR) / 86_400_000) * 86_400_000 + HOUR; // rate at 01:00 pays 00:00-01:00

/** venue -> coin -> prefix sums of the hourly rate and of the hours known. */
const sums = new Map<string, Map<string, { sum: Float64Array; known: Float64Array }>>();
for (const v of venues) {
  const byCoin = new Map();
  for (const [coin, rows] of Object.entries(load(v) as Record<string, [number, number][]>)) {
    const sum = new Float64Array(N + 1), known = new Float64Array(N + 1), rate = new Float64Array(N).fill(Number.NaN);
    for (const [t, r] of rows) { const i = (t - START) / HOUR; if (i >= 0 && i < N) rate[i] = r; }
    for (let i = 0; i < N; i++) { sum[i + 1] = sum[i]! + (rate[i]! || 0); known[i + 1] = known[i]! + (Number.isNaN(rate[i]!) ? 0 : 1); }
    byCoin.set(coin, { sum, known });
  }
  sums.set(v, byCoin);
}
const prices = new Map<string, Map<number, number>>();
for (const [v, byCoin] of venues.map((v) => [v, load(`prices-${v}`)] as [string, Record<string, [number, number][]>]))
  for (const [c, days] of Object.entries(byCoin)) prices.set(`${v}/${c}`, new Map(days));
/** What the long leg gains minus what the short one does in the day that starts at `t`; undefined without prices. */
const offsetDay = HOUR;
function drift(c: string, short: string, long: string, t: number): number {
  const at = START - offsetDay + (t / DAY) * 86_400_000;
  const move = (v: string) => { const p = prices.get(`${v}/${c}`), a = p?.get(at), b = p?.get(at + 86_400_000); return a && b ? b / a - 1 : undefined; };
  const s = move(short), l = move(long);
  return s === undefined || l === undefined ? 0 : l - s;
}
// INIT on Extended is a dead market (same price for three months): its funding there is not real.
const skip = new Set(['INIT', ...(process.env.SKIP ?? '').split(',')]);
const paid = (v: string, c: string, from: number, to: number): number | undefined => {
  const s = skip.has(c) ? undefined : sums.get(v)?.get(c);
  if (!s || s.known[to]! - s.known[from]! < (to - from) * 0.9) return undefined;
  return s.sum[to]! - s.sum[from]!;
};
/** One crossing of both legs, as a fraction of N: taker fee and today's book, doubled for worse moments. */
const crossing = (c: string, a: string, b: string): number => [a, b].reduce((t, v) => t + TAKER[v]! + (MAKER ? 0 : 2 * (books[v]?.[c] ?? 20)), 0) / 10_000;

interface Rule { look: number; enter: number; exit: number; slots: number; cap: number }
interface Held { coin: string; short: string; long: string; since: number }

function run(set: string[], rule: Rule, from: number, to: number) {
  const coins = [...new Set(set.flatMap((v) => [...(sums.get(v)?.keys() ?? [])]))];
  let held: Held[] = [], gross = 0, moved = 0, cost = 0, trades = 0, busy = 0, worst = 0, peak = 0;
  const used = new Map<string, number>(), byCoin = new Map<string, number>();
  for (let t = from; t + DAY <= to; t += DAY) {
    const spread = (c: string, s: string, l: string) => {
      const a = paid(s, c, t - rule.look, t), b = paid(l, c, t - rule.look, t);
      return a === undefined || b === undefined ? undefined : ((a - b) / rule.look) * YEAR;
    };
    held = held.filter((h) => {
      const now = spread(h.coin, h.short, h.long);
      if (now !== undefined && now > rule.exit) return true;
      cost += crossing(h.coin, h.short, h.long);
      return false;
    });
    const found = coins.filter((c) => !held.some((h) => h.coin === c)).flatMap((coin) => {
      let best: { coin: string; short: string; long: string; apr: number; net: number } | undefined;
      for (const s of set) for (const l of set) {
        if (s === l) continue;
        const apr = spread(coin, s, l);
        if (apr === undefined || apr > rule.cap) continue;
        const net = apr - 2 * crossing(coin, s, l) * (YEAR / (14 * DAY)); // costs spread over two weeks
        if (!best || net > best.net) best = { coin, short: s, long: l, apr, net };
      }
      return best && best.net > rule.enter ? [best] : [];
    }).sort((a, b) => b.net - a.net);
    for (const f of found.slice(0, rule.slots - held.length)) {
      held.push({ coin: f.coin, short: f.short, long: f.long, since: t });
      cost += crossing(f.coin, f.short, f.long);
      trades++;
      const key = [f.short, f.long].sort().join('/');
      used.set(key, (used.get(key) ?? 0) + 1);
    }
    for (const h of held) {
      const day = (paid(h.short, h.coin, t, t + DAY) ?? 0) - (paid(h.long, h.coin, t, t + DAY) ?? 0);
      gross += day;
      moved += drift(h.coin, h.short, h.long, t);
      byCoin.set(h.coin, (byCoin.get(h.coin) ?? 0) + day);
    }
    busy += held.length;
    peak = Math.max(peak, gross + moved - cost);
    worst = Math.max(worst, peak - (gross + moved - cost));
  }
  for (const h of held) cost += crossing(h.coin, h.short, h.long);
  const days = Math.floor((to - from) / DAY), k = (LEVERAGE / 2) * (365 / days) / rule.slots;
  return { gross: gross * k, moved: moved * k, net: (gross + moved - cost) * k, trades, busy: busy / (days * rule.slots), drop: (worst * LEVERAGE) / 2 / rule.slots, used, byCoin };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`.padStart(7);
const dex = venues.filter((v) => v !== 'binance');
const sets: [string, string[]][] = [
  ['HL + Pacifica', ['hyperliquid', 'pacifica']],
  ['HL + Extended', ['hyperliquid', 'extended']],
  ['HL + Lighter', ['hyperliquid', 'lighter']],
  ['HL + Aster', ['hyperliquid', 'aster']],
  ['HL + Pacifica + Lighter', ['hyperliquid', 'pacifica', 'lighter']],
  ['HL + Pacifica + Extended', ['hyperliquid', 'pacifica', 'extended']],
  ['5 DEX', dex],
  ['5 DEX + Binance', venues],
];
const first = 7 * DAY;
const mid = first + Math.floor((N - first) / 2 / DAY) * DAY;
console.log(`${venues.join(', ')}; ${new Date(START).toISOString().slice(0, 10)} -> ${new Date(END).toISOString().slice(0, 10)}`);
const base = { look: 72, enter: 0.1, exit: 0.03, slots: 5, cap: 1 };
const rules: [string, Rule][] = [
  ['3 days, no cap (what INIT does)', { ...base, cap: 99 }],
  ['3 days, spreads over 100% a year left out', base],
  ['7 days, same cap', { ...base, look: 168 }],
  ['7 days, same cap, 10 slots', { ...base, look: 168, slots: 10 }],
  ['3 days, enter above 25%', { ...base, enter: 0.25 }],
];
for (const [title, rule] of rules) {
  console.log(`\n${title.padEnd(44)}| funding  prices     net  1st half 2nd half trades  busy  worst drop`);
  for (const [name, set] of sets) {
    if (!set.every((v) => venues.includes(v))) continue;
    const r = run(set, rule, first, N - 2 * DAY), a = run(set, rule, first, mid), b = run(set, rule, mid, N - 2 * DAY);
    console.log(name.padEnd(44), pct(r.gross), pct(r.moved), pct(r.net), pct(a.net), pct(b.net), String(r.trades).padStart(7), pct(r.busy), pct(r.drop));
  }
}
console.log('\nShort perp alone (spot against perp), funding a year by venue, no costs');
for (const c of ['BTC', 'ETH', 'SOL', 'HYPE']) console.log(c.padEnd(6), venues.map((v) => { const x = paid(v, c, 0, N), y = paid(v, c, N - 30 * DAY, N); return `${v} ${x === undefined ? '-' : pct((x / N) * YEAR)} (30d ${y === undefined ? '-' : pct((y / 720) * YEAR)})`; }).join('  '));

for (const [title, rule] of [rules[1]!, rules[2]!]) {
  const d = run(dex, rule, first, N - 2 * DAY);
  console.log(`\nFunding by coin, all DEX, ${title} (% of one slot):`, [...d.byCoin].sort((x, y) => y[1] - x[1]).map(([c, x]) => `${c} ${(x * 100).toFixed(1)}`).join('  '));
}
