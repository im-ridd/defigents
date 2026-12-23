/** Ratios as the backtests give them (0.12 = 12%), with a dash for the ones that do not exist. */

const percentFormat = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 2 });
const ratioFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

export const percent = (value: number | null): string => (value === null ? '—' : percentFormat.format(value));
export const ratio = (value: number | null): string => (value === null ? '—' : ratioFormat.format(value));
