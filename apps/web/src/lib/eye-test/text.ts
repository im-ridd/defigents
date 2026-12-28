import type { EyeTestSummary } from '@defigents/api-contract';

/** "45m", "3h", "2h 30m", "4d": how long, without a sign. */
export function duration(minutes: number): string {
  const total = Math.round(Math.abs(minutes));
  const [days, hours, rest] = [Math.floor(total / 1440), Math.floor((total % 1440) / 60), total % 60];
  if (days > 0) return hours === 0 ? `${String(days)}d` : `${String(days)}d ${String(hours)}h`;
  if (hours > 0) return rest === 0 ? `${String(hours)}h` : `${String(hours)}h ${String(rest)}m`;
  return `${String(rest)}m`;
}

/** "+1.25": a result in multiples of the risk. */
export const signedRisks = (value: number, digits = 2): string =>
  `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(digits)}`;

/** Of the trades that ended well: "54%". */
export const wonShare = ({ count, won }: EyeTestSummary): string =>
  count === 0 ? '—' : `${String(Math.round((100 * won) / count))}%`;

/** What made a question, in words. */
export const RULE_NAMES: Readonly<Record<string, string>> = {
  any: 'Nothing special',
  'stretched-rsi': 'Stretched RSI',
  'sharp-move': 'Sharp move',
  breakout: 'Breakout',
  stop: 'Stop',
  target: 'Target',
  time: 'Time ran out',
};
