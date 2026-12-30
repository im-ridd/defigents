/** The parts of the portfolio as shares of the whole. Display only: the exact values stay in the API's answer. */

export interface Holding {
  readonly key: string;
  readonly label: string;
  readonly valueUsd: string;
  readonly href?: string;
}

export interface Share extends Omit<Holding, 'valueUsd'> {
  readonly valueUsd: number;
  /** Percent of the whole; 0 when the whole is worth nothing. */
  readonly share: number;
}

/**
 * The `count` largest one by one and the others as one part, never of a single one: naming it takes
 * the same room. Largest first.
 */
export function sharesOf(
  holdings: readonly Holding[],
  count: number,
): { rows: Share[]; largest: Share[]; rest: Share | undefined } {
  const total = holdings.reduce((sum, h) => sum + Number(h.valueUsd), 0);
  const shareOf = (value: number): number => (total > 0 ? (value / total) * 100 : 0);
  const rows = holdings
    .map((h) => ({ ...h, valueUsd: Number(h.valueUsd), share: shareOf(Number(h.valueUsd)) }))
    .toSorted((a, b) => b.valueUsd - a.valueUsd);
  if (rows.length <= count + 1) return { rows, largest: rows, rest: undefined };
  const others = rows.slice(count);
  const valueUsd = others.reduce((sum, h) => sum + h.valueUsd, 0);
  return {
    rows,
    largest: rows.slice(0, count),
    rest: { key: 'rest', label: `${String(others.length)} more`, valueUsd, share: shareOf(valueUsd) },
  };
}
