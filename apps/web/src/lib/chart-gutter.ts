/**
 * The room a chart leaves at its right end for the values of its levels ("$97.1K"), so that the
 * line and the candles never run under them. The widths are those of the 12px axis text, rounded up.
 */

/** Digits, letters and signs, all as wide as a digit; dots, commas and spaces take about half. */
const WIDE = 7.5;
const THIN = 4;
const THIN_CHARACTERS = /[.,\s]/g;
/** Between the last point (its dot included) and the values. */
const GAP = 10;

function textWidth(label: string): number {
  const wide = label.replaceAll(THIN_CHARACTERS, '').length;
  return wide * WIDE + (label.length - wide) * THIN;
}

/** `edge` is the distance the values keep from the end of the chart. */
export function levelsGutter(labels: readonly string[], edge: number): number {
  return Math.ceil(Math.max(0, ...labels.map(textWidth)) + GAP + edge);
}
