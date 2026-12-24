/** Figures of a daily return series, kept as [day start (UTC), return on the capital of that day]. */
export type Daily = [number, number][];

export const DAY = 86_400_000;
export const YEAR = 365;
export const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const yearOf = (t: number) => new Date(t).getUTCFullYear();
export const pct = (v: number, digits = 1) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(digits)}%`;

export const mean = (v: readonly number[]) => (v.length === 0 ? 0 : v.reduce((s, x) => s + x, 0) / v.length);
export function std(v: readonly number[]): number {
  if (v.length < 2) return 0;
  const m = mean(v);
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1));
}

export function total(r: readonly number[]): number {
  return r.reduce((v, x) => v * (1 + x), 1) - 1;
}

export function drawdown(r: readonly number[]): number {
  let value = 1;
  let peak = 1;
  let deepest = 0;
  for (const x of r) {
    value *= 1 + x;
    peak = Math.max(peak, value);
    deepest = Math.max(deepest, 1 - value / peak);
  }
  return deepest;
}

export interface Figures {
  days: number;
  total: number;
  annual: number;
  vol: number;
  sharpe: number;
  drawdown: number;
}

export function figures(series: Daily): Figures {
  const r = series.map(([, x]) => x);
  const sum = total(r);
  const vol = std(r) * Math.sqrt(YEAR);
  return {
    days: r.length,
    total: sum,
    annual: r.length === 0 ? 0 : (1 + sum) ** (YEAR / r.length) - 1,
    vol,
    sharpe: vol === 0 ? 0 : (mean(r) * YEAR) / vol,
    drawdown: drawdown(r),
  };
}

export const between = (series: Daily, from: number, to = Infinity): Daily => series.filter(([t]) => t >= from && t < to);

export function byYear(series: Daily): Map<number, Figures> {
  const years = new Map<number, Daily>();
  for (const row of series) years.set(yearOf(row[0]), [...(years.get(yearOf(row[0])) ?? []), row]);
  return new Map([...years].map(([y, rows]) => [y, figures(rows)]));
}

/** Weekly returns (weeks start on Monday), for correlations. */
export function weekly(series: Daily): Map<number, number> {
  const weeks = new Map<number, number>();
  for (const [t, r] of series) {
    const week = Math.floor((t / DAY + 3) / 7);
    weeks.set(week, (weeks.get(week) ?? 1) * (1 + r));
  }
  return new Map([...weeks].map(([w, v]) => [w, v - 1]));
}

export function correlation(a: Daily, b: Daily): number {
  const [x, y] = [weekly(a), weekly(b)];
  const shared = [...x.keys()].filter((w) => y.has(w));
  const u = shared.map((w) => x.get(w)!);
  const v = shared.map((w) => y.get(w)!);
  const [mu, mv] = [mean(u), mean(v)];
  const cov = mean(u.map((_, i) => (u[i]! - mu) * (v[i]! - mv)));
  const scale = Math.sqrt(mean(u.map((q) => (q - mu) ** 2)) * mean(v.map((q) => (q - mv) ** 2)));
  return scale === 0 ? 0 : cov / scale;
}

/** t statistic of the mean weekly return. */
export function tStat(series: Daily): number {
  const w = [...weekly(series).values()];
  const s = std(w);
  return s === 0 ? 0 : (mean(w) / s) * Math.sqrt(w.length);
}

export type Regime = 'bull' | 'range' | 'bear';

/** The app's market phase (ADR 0034) of each day, known at the close of the day before. */
export function regimes(closes: readonly [number, number][]): Map<number, Regime> {
  const out = new Map<number, Regime>();
  let [fast, slow] = [0, 0];
  closes.forEach(([t, close], i) => {
    fast += close - (i >= 50 ? closes[i - 50]![1] : 0);
    slow += close - (i >= 200 ? closes[i - 200]![1] : 0);
    if (i < 199) return;
    const [f, s] = [fast / 50, slow / 200];
    let regime: Regime = 'range';
    if (close > s && f > s) regime = 'bull';
    if (close < s && f < s) regime = 'bear';
    out.set(t + DAY, regime);
  });
  return out;
}

export function byRegime(series: Daily, phase: ReadonlyMap<number, Regime>): Record<Regime, Figures> {
  const of = (which: Regime) => figures(series.filter(([t]) => phase.get(t) === which));
  return { bull: of('bull'), range: of('range'), bear: of('bear') };
}

const f = (v: number) => pct(v).padStart(8);
export function line(name: string, series: Daily): string {
  const x = figures(series);
  return `${name.padEnd(34)} annual ${f(x.annual)}  vol ${f(x.vol)}  Sharpe ${x.sharpe.toFixed(2).padStart(5)}  max DD ${f(-x.drawdown)}  t ${tStat(series).toFixed(2).padStart(5)}`;
}
