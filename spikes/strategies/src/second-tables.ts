import { readFileSync } from 'node:fs';
import type { DayLog } from './book.ts';
import { withTheBots } from './bench.ts';
import { btcPhases } from './report.ts';
import { between, day, figures, yearOf, type Daily } from './stats.ts';

/** The tables of the second round for the document, from the saved results: `node src/second-tables.ts`. */
const LETTERS = 'FGHIJKLMNOPQRSTUVWXYZ'.split('');
const NAMES: Record<string, string> = {
  F: 'Trend con parametri riscelti ogni mese', G: 'Momentum fra monete', H: 'Cash and carry', I: 'Funding della stessa moneta, due piattaforme', J: 'Coppie di monete',
  K: 'Rientro lento fra monete', L: 'Rientro in 15 minuti', M: 'Rientro nelle fasi laterali', N: 'Comprare i minimi', O: 'Giorno contro notte', P: 'DCA in discesa',
  Q: 'Ribilanciamento di un paniere', R: 'Funding e open interest per prevedere BTC', S: 'Rimbalzo dopo le liquidazioni', T: 'Flussi degli ETF', U: 'Stablecoin',
  V: 'Vendere volatilità', W: 'MVRV', X: 'Short prima degli sblocchi', Y: 'Machine learning sui prezzi', Z: 'Segnali proposti da un LLM',
};
const read = (name: string) => JSON.parse(readFileSync(new URL(`../output/${name}.json`, import.meta.url), 'utf8'));
interface Verdict {
  from: string;
  after: { annual: number };
  all: { drawdown: number };
  twice: { annual: number };
  linked: number;
  near: { annual: number }[];
  rest: number;
  t: number;
  passed: boolean[];
}
const comma = (v: number, digits = 1) =>
  v.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace('-', '−').replace(/^−(0(,0+)?)$/, '$1');
const signed = (v: number) => `${v > 0.0004 ? '+' : ''}${comma(v * 100)}%`;
const mark = (ok: boolean) => (ok ? '✓' : '✗');

const since = (from: string) => (from.endsWith('-01-01') ? from.slice(0, 4) : from.slice(0, 7));

/** What it would take: b a missing indicator or series, c another engine (more markets, limit orders, spot, options). */
const NEEDS: Record<string, string> = { L: 'b', M: 'a', N: 'b', O: 'b', S: 'b', T: 'b', U: 'b', W: 'b' };

/** L empties the account and T, V trade fewer than four years: these figures would mean nothing. */
const NO_SENSE: Record<string, number[]> = { L: [2], T: [5], V: [5] };
console.log('| | Idea | Conta dal | 1. All’anno | 2. Perdita massima | 3. Costi doppi | 4. Correlazione | 5. Vicine buone | 6. Senza le tre migliori | 7. t | Superate | Serve |');
console.log(`|---|---|---|${'---:|'.repeat(8)}---|`);
const rows = LETTERS.map((l) => ({ l, v: read(`second-${l}`) as Verdict }));
for (const { l, v } of rows) {
  const near = v.near.filter((n) => n.annual > 0.052).length;
  const enough = near >= (v.near.length * 2) / 3;
  const passed = v.passed.map((ok, k) => (k === 4 ? enough : ok)).map((ok, k) => ok && !NO_SENSE[l]?.includes(k));
  const cell = (k: number, text: string) => (NO_SENSE[l]?.includes(k) ? '—' : `${text} ${mark(passed[k]!)}`);
  const cells = [signed(v.after.annual), `${comma(v.all.drawdown * 100)}%`, signed(v.twice.annual), comma(v.linked, 2), `${near} su ${v.near.length}`, signed(v.rest), comma(v.t, 2)];
  console.log(`| **${l}** | ${NAMES[l]} | ${since(v.from)} | ${cells.map((text, k) => cell(k, text)).join(' | ')} | ${passed.filter(Boolean).length} su 7 | ${NEEDS[l] ?? 'c'} |`);
}

const phase = btcPhases();
const COMMON = day('2021-01-01');
type Test = (t: number) => boolean;
const columns: [string, Test, boolean][] = [
  ...[2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y): [string, Test, boolean] => [String(y), (t) => yearOf(t) === y, false]),
  ...(['bull', 'range', 'bear'] as const).map((p, k): [string, Test, boolean] => [['Rialzo', 'Laterale', 'Ribasso'][k]!, (t) => t >= COMMON && phase.get(t) === p, true]),
];
const series = new Map(LETTERS.map((l) => [l, read(`result-second-${l}`) as { series: Daily; twice: Daily; days: DayLog[] }]));
function table(title: string, of: (l: string) => Daily, fall: boolean, skip: string[] = []): void {
  console.log(`\n${title}\n| | ${columns.map(([n]) => n).join(' | ')} |\n|---|${'---:|'.repeat(columns.length)}`);
  for (const l of LETTERS) {
    const s = between(of(l), day('2020-01-01'));
    const cells = columns.map(([, test, yearly]) => {
      const part = s.filter(([t]) => test(t));
      if (part.length < 20 || skip.includes(l)) return '—';
      const f = figures(part);
      return `${signed(yearly ? f.annual : f.total)}${fall ? ` (${comma(-f.drawdown * 100, 0)}%)` : ''}`;
    });
    console.log(`| **${l}** | ${cells.join(' | ')} |`);
  }
}
table('Rendimento netto (perdita massima)', (l) => series.get(l)!.series, true);
table('Costi raddoppiati: rendimento netto', (l) => series.get(l)!.twice, false, ['L']);
console.log(`\nMedia annua: ordini · costi · funding\n| | Tutto il periodo | Rialzo | Laterale | Ribasso |\n|---|${'---:|'.repeat(4)}`);
for (const l of LETTERS) {
  const { series: s, days } = series.get(l)!;
  const cell = (test: Test) => {
    const [part, length] = [days.filter((d) => test(d.t)), s.filter(([t]) => test(t)).length / 365];
    const sum = (key: 'orders' | 'costs' | 'funding') => part.reduce((v, d) => v + d[key], 0) / length;
    return `${Math.round(sum('orders')).toLocaleString('de-DE')} · ${comma(sum('costs') * 100)}% · ${signed(-sum('funding'))}`;
  };
  console.log(`| **${l}** | ${[() => true, ...columns.slice(7).map(([, test]) => test)].map(cell).join(' | ')} |`);
}

console.log(`\nCon gli otto bot, un quarto del rischio\n| | Correlazione | Sharpe | Perdita massima |\n|---|${'---:|'.repeat(3)}`);
for (const l of LETTERS) {
  const { linked, alone, together } = withTheBots(series.get(l)!.series);
  console.log(`| **${l}** | ${comma(linked, 2)} | ${comma(alone.sharpe, 2)} → ${comma(together.sharpe, 2)} | ${comma(alone.drawdown * 100)}% → ${comma(together.drawdown * 100)}% |`);
}
const days = [...phase.entries()];
for (const from of ['2021-01-01', '2024-01-01', '2025-01-01', '2026-01-01']) {
  console.log(from, (['bull', 'range', 'bear'] as const).map((p) => `${p} ${days.filter(([t, x]) => t >= day(from) && t < day('2026-12-23') && x === p).length}`).join(', '), 'days');
}
