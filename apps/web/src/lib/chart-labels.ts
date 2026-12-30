/**
 * Where a chart writes the values of its levels ("$97.1K"). The chart runs to its right end and the
 * values are written over it there, so each goes where nothing is drawn: above its line, or below
 * it when the chart passes there; the middle one also moves to the first free height around the middle. Pure: pixels in, pixels out.
 */

/** What is drawn in the stretch of width the values take, from its top to its bottom. */
export interface Drawn {
  top: number;
  bottom: number;
}

export interface LevelLabel {
  value: number;
  text: string;
  /** The height of the level's line, and that of the text's baseline. */
  y: number;
  textY: number;
  /** False when no place was free: the text then needs an outline to be read over the drawing. */
  clear: boolean;
}

/** Digits, letters and signs, all as wide as a digit at 12px; dots, commas and spaces take about half. */
const WIDE = 7.5;
const THIN = 4;
const THIN_CHARACTERS = /[.,\s]/g;
/** From a level's line to the baseline of a text above it and of one below it. */
const ABOVE = -5;
const BELOW = 14;
/** The text around its baseline, with a little air. */
const ASCENT = 12;
const DESCENT = 4;
/** Where the middle level may stand between the lowest (0) and the highest (1), in order of choice. */
const MIDDLES = [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7];

export function textWidth(label: string): number {
  const wide = label.replaceAll(THIN_CHARACTERS, '').length;
  return Math.ceil(wide * WIDE + (label.length - wide) * THIN);
}

/** The part of a line drawn between two abscissas, or nothing when it does not pass there. */
export function lineBetween(points: readonly { x: number; y: number }[], from: number, to: number): Drawn[] {
  const ys: number[] = [];
  points.forEach((point, i) => {
    if (point.x >= from && point.x <= to) ys.push(point.y);
    const next = points[i + 1];
    if (next === undefined) return;
    for (const edge of [from, to]) {
      if (point.x < edge && next.x > edge) {
        ys.push(point.y + ((edge - point.x) / (next.x - point.x)) * (next.y - point.y));
      }
    }
  });
  return ys.length === 0 ? [] : [{ top: Math.min(...ys), bottom: Math.max(...ys) }];
}

/** Where the second level of a bar chart may stand, as shares of the highest bar. */
const BAR_LEVELS = [0.5, 0.6, 0.7, 0.8];

/** The lowest of those heights above every bar behind the values (shares of the highest), if there is one. */
export function barLevel(behind: readonly number[]): number | undefined {
  return BAR_LEVELS.find((share) => behind.every((bar) => bar <= share));
}

type Place = Pick<LevelLabel, 'value' | 'y' | 'textY' | 'clear'>;

/** The first of these places where nothing is drawn; the first of all, not clear, when there is none. */
function firstFree(places: readonly Place[], drawn: readonly Drawn[]): Place | undefined {
  const free = places.find(({ textY }) => drawn.every((d) => d.bottom < textY - ASCENT || d.top > textY + DESCENT));
  return free ?? (places[0] && { ...places[0], clear: false });
}

export function placeLabels({
  min,
  max,
  y,
  write,
  drawnUnder,
}: Readonly<{
  min: number;
  max: number;
  y: (value: number) => number;
  /** The texts of the levels, written together so that no two read the same. */
  write: (values: number[]) => string[];
  /** What the chart draws where texts this wide go. */
  drawnUnder: (textWidth: number) => readonly Drawn[];
}>): LevelLabel[] {
  const at = (value: number, side: number): Place => ({ value, y: y(value), textY: y(value) + side, clear: true });
  const around = (value: number): Place[] => [at(value, ABOVE), at(value, BELOW)];
  const middles = MIDDLES.map((share) => min + (max - min) * share);
  const usual = max > min ? [max, (max + min) / 2, min] : [max];
  const drawn = drawnUnder(Math.max(...write(usual).map(textWidth)));
  const choices = max > min ? [around(max), middles.flatMap(around), around(min)] : [around(max)];
  const placed = choices.map((places) => firstFree(places, drawn)).filter((place) => place !== undefined);
  const texts = write(placed.map((place) => place.value));
  return placed.map((place, i) => ({ ...place, text: texts[i] ?? '' }));
}
