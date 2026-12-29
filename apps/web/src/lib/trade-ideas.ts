import type { TradeIdeaDetail, TradeIdeaEnding, TradeIdeasResponse, TradeIdeaView } from '@defigents/api-contract';
import type { ChartMark } from './bots.ts';
import type { ChartLevel } from './price-chart.ts';

/** The trade ideas of the Lab in words and figures (Agents 14, ADR 0064). */

export const IDEAS_HREF = '/agents/lab/ideas';
export const ideaHref = (id: string): string => `${IDEAS_HREF}?id=${encodeURIComponent(id)}`;

/** What results are told on: so much risked on each idea. */
const DOLLARS = 10;
const MINUTE = 60_000;

const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const signedPercent = new Intl.NumberFormat('en-US', {
  style: 'percent',
  maximumFractionDigits: 1,
  signDisplay: 'exceptZero',
});

/** What a result is worth when 10 dollars were risked. */
export const onTen = (result: number): number => result * DOLLARS;

export const share = (part: number, whole: number): string => (whole === 0 ? '—' : percent.format(part / whole));

/** `−4%`: how far a price is from the entry. */
export const fromEntry = (price: string, entry: string): string =>
  signedPercent.format(Number(price) / Number(entry) - 1).replace('-', '−');

/** The position whose stop loses 10 dollars, before costs. */
export const sizeForTen = ({ entry, stop }: Pick<TradeIdeaView, 'entry' | 'stop'>): number =>
  DOLLARS / Math.abs(Number(stop) / Number(entry) - 1);

/** `3 h 20 min`, `45 min`. */
export function timeLeft(until: string, now: number = Date.now()): string {
  const minutes = Math.max(1, Math.ceil((Date.parse(until) - now) / MINUTE));
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${String(minutes)} min`;
  return minutes % 60 === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(minutes % 60)} min`;
}

/** An open idea nobody chose on, while there is time. */
export const waitsForYou = (idea: TradeIdeaView, now: number = Date.now()): boolean =>
  idea.end === null && idea.choice === null && now < Date.parse(idea.decideBy);

/** The open ideas: those to choose on now, and those only followed. */
export const splitIdeas = (
  open: readonly TradeIdeaView[],
  now: number = Date.now(),
): Readonly<Record<'waiting' | 'followed', TradeIdeaView[]>> => ({
  waiting: open.filter((idea) => waitsForYou(idea, now)),
  followed: open.filter((idea) => !waitsForYou(idea, now)),
});

export function choiceText({ choice }: Pick<TradeIdeaView, 'choice'>): string {
  if (choice === null) return 'Not answered';
  return choice === 'take' ? 'You would take it' : 'You passed';
}

const ENDINGS: Readonly<Record<TradeIdeaEnding, string>> = {
  target: 'Reached its target',
  stop: 'Stopped out',
  trailing: 'Closed by the stop that follows the price',
  exit: 'Closed by its signal',
  time: 'Closed when its time was up',
};
export const endingText = (ending: TradeIdeaEnding): string => ENDINGS[ending];

/** Whether the choices add anything, or how far the answer is. */
export function verdictText({ all, taken, passed, verdict, needs }: TradeIdeasResponse['record']): string {
  if (verdict === 'better')
    return 'The ideas you took did clearly better than those you passed: your choice adds something.';
  if (verdict === 'no-difference') return 'The ideas you took did not do clearly better than those you passed.';
  const each = String(needs.each);
  return (
    `Whether your choice helps can be told after ${String(needs.ended)} ideas, with ${each} taken and ${each} passed. ` +
    `Now: ${String(all.count)} ended, ${String(taken.count)} taken, ${String(passed.count)} passed.`
  );
}

type Drawn = Pick<TradeIdeaDetail, 'idea' | 'range' | 'stopNow' | 'candles'>;

/** The range, the entry, the stop and the target over the candles. */
export function ideaLevels({ idea, range, stopNow }: Drawn): ChartLevel[] {
  const { side, entry, target } = idea;
  return [
    ...(range === null
      ? []
      : [
          { kind: 'range', label: '', price: range.top } as const,
          { kind: 'range', label: '', price: range.bottom } as const,
        ]),
    { kind: side === 'long' ? 'entry-long' : 'entry-short', label: 'Entry', price: Number(entry) },
    { kind: 'stop', label: 'Stop', price: Number(stopNow) },
    ...(target === null ? [] : [{ kind: 'take-profit', label: 'Target', price: Number(target) } as const]),
  ];
}

/** Where the idea came, and where it ended. */
export function ideaMarks({ idea, candles }: Drawn): ChartMark[] {
  // Both are told at the end of their candle.
  const candleEnding = (iso: string): number => candles.findLastIndex((c) => Date.parse(c.ts) < Date.parse(iso));
  const { at, entry, side, end } = idea;
  const marks: ChartMark[] = [{ index: candleEnding(at), price: Number(entry), kind: side }];
  if (end !== null) marks.push({ index: candleEnding(end.at), price: Number(end.price), kind: 'close' });
  return marks.filter((m) => m.index >= 0);
}
