import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Candle } from '../domain/candles.ts';
import { EyeTestError } from '../domain/errors.ts';

/** Five minute candles of a coin, and the span in which it may be asked about. */
export interface Series {
  readonly id: string;
  readonly coin: string;
  readonly from: number;
  readonly to: number;
  /** Fraction paid on each side by a market order. */
  readonly marketCost: number;
}

const FIELDS = 6;
const ROW = FIELDS * Float64Array.BYTES_PER_ELEMENT;

function toCandle(rows: Float64Array, i: number): Candle {
  const at = (field: number): number => rows[i * FIELDS + field] ?? Number.NaN;
  return { t: at(0), o: at(1), h: at(2), l: at(3), c: at(4), v: at(5) };
}

/** Candles on disk as plain rows of numbers: a window is read without loading the whole file. */
export class CandleStore {
  readonly #folder: string;
  #index: readonly Series[] | null = null;

  constructor(folder: string) {
    this.#folder = folder;
  }

  list(): readonly Series[] {
    try {
      this.#index ??= JSON.parse(readFileSync(join(this.#folder, 'index.json'), 'utf8')) as Series[];
      return this.#index;
    } catch {
      throw new EyeTestError('no-candles', 'No candles yet: run "npm run import" first.');
    }
  }

  get(id: string): Series {
    const found = this.list().find((x) => x.id === id);
    if (!found) throw new EyeTestError('unknown-series', `No candles for ${id}.`);
    return found;
  }

  writeIndex(series: readonly Series[]): void {
    mkdirSync(this.#folder, { recursive: true });
    this.#index = series;
    writeFileSync(join(this.#folder, 'index.json'), JSON.stringify(series, null, 2));
  }

  write(id: string, candles: readonly Candle[]): void {
    mkdirSync(this.#folder, { recursive: true });
    const rows = new Float64Array(candles.length * FIELDS);
    candles.forEach((x, i) => {
      rows.set([x.t, x.o, x.h, x.l, x.c, x.v], i * FIELDS);
    });
    writeFileSync(this.#file(id), Buffer.from(rows.buffer));
  }

  /** The candles that open in [from, to). */
  read(id: string, from = -Infinity, to = Infinity): Candle[] {
    const file = openSync(this.#file(id), 'r');
    try {
      const count = fstatSync(file).size / ROW;
      const start = firstAtOrAfter(file, count, from);
      const length = firstAtOrAfter(file, count, to) - start;
      const rows = new Float64Array(length * FIELDS);
      readSync(file, rows, 0, rows.byteLength, start * ROW);
      return Array.from({ length }, (_, i) => toCandle(rows, i));
    } finally {
      closeSync(file);
    }
  }

  #file(id: string): string {
    return join(this.#folder, `${id}.f64`);
  }
}

function firstAtOrAfter(file: number, count: number, t: number): number {
  const cell = new Float64Array(1);
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    readSync(file, cell, 0, cell.byteLength, middle * ROW);
    if ((cell[0] ?? 0) < t) low = middle + 1;
    else high = middle;
  }
  return low;
}
