import { readFileSync } from 'node:fs';
import { dateOf, DAYS, loadPanel, trades } from './panel.ts';

/** Looks for holes, redenominations and markets that are not coins in the daily panel. */
const iso = (i: number) => new Date(dateOf(i)).toISOString().slice(0, 10);
const coins = loadPanel();
const status = new Map<string, { type: string; status: string } | null>(JSON.parse(readFileSync(new URL('../output/symbols.json', import.meta.url), 'utf8')));
console.log('coins', coins.size, 'still trading', [...coins.values()].filter((c) => c.last === DAYS - 1).length);
const jumps: string[] = [];
const holes: string[] = [];
for (const c of coins.values()) {
  let missing = 0;
  for (let i = c.first + 1; i <= c.last; i++) {
    if (!trades(c, i)) missing += 1;
    const [gap, move] = [c.open[i]! / c.close[i - 1]! - 1, c.close[i]! / c.close[i - 1]! - 1];
    if (Math.abs(gap) > 0.15 || move > 2.5) jumps.push(`${c.symbol} ${iso(i)} gap ${(gap * 100).toFixed(0)}% day ${(move * 100).toFixed(0)}%`);
  }
  if (missing > 0) holes.push(`${c.symbol} ${missing}`);
}
console.log('jumps', jumps.length, '\n' + jumps.join('\n'));
console.log('days without trades', holes.join(', '));
console.log('first listed by year', JSON.stringify(Object.fromEntries([2020, 2021, 2022, 2023, 2024, 2025, 2026].map((y) => [y, [...coins.values()].filter((c) => iso(c.first).startsWith(String(y))).length]))));
console.log('gone (no status)', [...coins.values()].filter((c) => !status.get(c.symbol)).map((c) => `${c.symbol.replace('USDT', '')}`).join(' '));
console.log('listed since 2025-06', [...coins.values()].filter((c) => iso(c.first) >= '2025-06-01').map((c) => c.symbol.replace('USDT', '')).join(' '));
