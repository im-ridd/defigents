import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Candle } from '../domain/candles.ts';
import { EyeTestError } from '../domain/errors.ts';
import type { Series } from './candle-store.ts';

/** Reads the candle files left on this PC by the researches in spikes/strategies/output (data only, no code from there). */

const MAGIC = 6;

/** A numpy table of 64 bit numbers, row by row. */
export function parseNpy(bytes: Buffer): { rows: Float64Array; width: number } {
  if (bytes.toString('latin1', 1, MAGIC) !== 'NUMPY') throw new EyeTestError('bad-npy', 'Not a numpy file.');
  const wide = bytes[MAGIC] !== 1;
  const start = wide ? 12 : 10;
  const end = start + (wide ? bytes.readUInt32LE(8) : bytes.readUInt16LE(8));
  const header = bytes.toString('latin1', start, end);
  const shape = /'shape': \((\d+), (\d+)\)/.exec(header);
  if (!header.includes("'<f8'") || !header.includes("'fortran_order': False") || !shape) {
    throw new EyeTestError('bad-npy', 'Expected a table of 64 bit numbers, row by row.');
  }
  return { rows: numbers(bytes.subarray(end)), width: Number(shape[2]) };
}

/** Copied: a Buffer may start at an address that 64 bit numbers do not allow. */
function numbers(bytes: Buffer): Float64Array {
  return new Float64Array(new Uint8Array(bytes).buffer);
}

function toCandles({ rows, width }: { rows: Float64Array; width: number }): Candle[] {
  const at = (i: number, field: number): number => rows[i * width + field] ?? Number.NaN;
  return Array.from({ length: rows.length / width }, (_, i) => ({
    t: at(i, 0),
    o: at(i, 1),
    h: at(i, 2),
    l: at(i, 3),
    c: at(i, 4),
    v: at(i, 5),
  }));
}

const MAJOR_COSTS: Record<string, number> = { BTC: 0.00065, ETH: 0.00065, SOL: 0.00085 };
const OTHER_COST = 0.00085;
/** Early enough to have a year of history before the first question. */
const FIRST_YEAR = 2021;
const LAST_YEAR = 2026;

const year = (y: number): number => Date.UTC(y, 0, 1);

export interface ResearchFile {
  readonly series: Series;
  readonly load: () => Candle[];
}

/** The three majors, and the coins that each year were among the ten most traded (only in their years, dead ones included). */
export function researchFiles(output: string): ResearchFile[] {
  const majors = Object.entries(MAJOR_COSTS).map(([coin, marketCost]) => ({
    series: { id: coin, coin, from: year(FIRST_YEAR), to: year(LAST_YEAR + 1), marketCost },
    load: () => toCandles({ rows: numbers(readFileSync(join(output, 'majors', `${coin}-5m.f64`))), width: 6 }),
  }));
  const folder = join(output, 'r16', 'coins');
  const others = readdirSync(folder).flatMap((file) => {
    const name = /^(\w+)USDT-(\d{4})-(\d{4})\.npy$/.exec(file);
    if (!name) return [];
    const [, coin = '', first, last] = name;
    const series = {
      id: `${coin}-${first}`,
      coin,
      from: year(Number(first)),
      to: year(Number(last) + 1),
      marketCost: OTHER_COST,
    };
    return [{ series, load: () => toCandles(parseNpy(readFileSync(join(folder, file)))) }];
  });
  return [...majors, ...others];
}
