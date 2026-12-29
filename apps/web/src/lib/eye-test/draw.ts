import type { EyeTestChart } from '@defigents/api-contract';
import type { ColorName, Paint } from '../theme.ts';
import { FOOT, type Geometry } from './geometry.ts';
import { duration } from './text.ts';

/** Draws the chart of the Eye test on a canvas: candles with volume and averages, RSI below, price lines on top. */

export interface PriceLine {
  readonly id: string;
  readonly price: number;
  readonly color: ColorName;
  readonly label: string;
  readonly draggable: boolean;
}

/** Where a trade was opened and closed. Minutes count from the decision. */
export interface TradeMark {
  readonly entryMinutes: number;
  readonly entry: number;
  readonly exitMinutes: number;
  readonly exit: number;
}

export interface Scene {
  readonly data: EyeTestChart;
  readonly geometry: Geometry;
  readonly lines: readonly PriceLine[];
  readonly mark: TradeMark | null;
  /** Where the mouse is. */
  readonly pointer: { readonly x: number; readonly y: number } | null;
  readonly paint: Paint;
}

const COLORS = {
  up: 'gain',
  down: 'loss',
  grid: 'raised',
  text: 'mute',
  now: 'mute',
  rsi: 'part-4',
  fast: 'warn',
  slow: 'part-1',
  cross: 'edge',
  mark: 'ink',
  volume: 'edge',
  ink: 'page',
} as const satisfies Record<string, ColorName>;

type Pen = CanvasRenderingContext2D;
type Point = readonly [x: number, y: number];

function segment(pen: Pen, [x1, y1]: Point, [x2, y2]: Point, color: string, dash: number[] = []): void {
  pen.strokeStyle = color;
  pen.setLineDash(dash);
  pen.beginPath();
  pen.moveTo(x1, y1);
  pen.lineTo(x2, y2);
  pen.stroke();
  pen.setLineDash([]);
}

function label(pen: Pen, text: string, [x, y]: Point, color: string): void {
  pen.fillStyle = color;
  pen.fillText(text, x, y);
}

function timeText(minutes: number): string {
  if (minutes === 0) return 'now';
  return `${minutes < 0 ? '−' : '+'}${duration(minutes)}`;
}

function drawGrid(pen: Pen, { data, geometry: g, paint }: Scene): void {
  const rough = (g.high - g.low) / 6;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((x) => x * power >= rough) ?? 10) * power;
  const digits = Math.max(0, -Math.floor(Math.log10(step)));
  for (let price = Math.ceil(g.low / step) * step; price < g.high; price += step) {
    segment(pen, [0, g.y(price)], [g.plotWidth, g.y(price)], paint.color(COLORS.grid));
    label(pen, price.toFixed(digits), [g.plotWidth + 6, g.y(price)], paint.color(COLORS.text));
  }
  const bottom = g.height - FOOT;
  const every = Math.max(1, Math.ceil(80 / g.step));
  for (let i = g.to - 1; i >= g.from; i -= every) {
    segment(pen, [g.x(i), 0], [g.x(i), bottom], paint.color(COLORS.grid));
    label(
      pen,
      timeText(data.minutes[i] ?? 0),
      [Math.max(g.x(i) - 16, 2), g.height - FOOT / 2],
      paint.color(COLORS.text),
    );
  }
}

function drawCandles(pen: Pen, { data, geometry: g, paint }: Scene): void {
  const body = Math.max(1, Math.floor(g.step * 0.7));
  for (let i = g.from; i < g.to; i++) {
    const [open = 0, high = 0, low = 0, close = 0] = [data.open[i], data.high[i], data.low[i], data.close[i]];
    const x = Math.round(g.x(i));
    pen.fillStyle = close >= open ? paint.color(COLORS.up) : paint.color(COLORS.down);
    pen.fillRect(x, g.y(high), 1, Math.max(1, g.y(low) - g.y(high)));
    const top = g.y(Math.max(open, close));
    pen.fillRect(x - Math.floor(body / 2), top, body, Math.max(1, Math.abs(g.y(open) - g.y(close))));
  }
}

function drawVolume(pen: Pen, { data, geometry: g, paint }: Scene): void {
  const largest = Math.max(...data.volume.slice(g.from, g.to), 1e-9);
  const room = g.priceHeight * 0.16;
  pen.fillStyle = paint.color(COLORS.volume);
  for (let i = g.from; i < g.to; i++) {
    const height = ((data.volume[i] ?? 0) / largest) * room;
    pen.fillRect(g.x(i) - g.step * 0.35, g.priceHeight - height, Math.max(1, g.step * 0.7), height);
  }
}

function drawCurve(
  pen: Pen,
  { geometry: g }: Scene,
  line: readonly (number | null)[],
  color: string,
  y: (value: number) => number,
): void {
  pen.strokeStyle = color;
  pen.beginPath();
  let started = false;
  for (let i = g.from; i < g.to; i++) {
    const value = line[i] ?? null;
    if (value === null) continue;
    if (started) pen.lineTo(g.x(i), y(value));
    else pen.moveTo(g.x(i), y(value));
    started = true;
  }
  pen.stroke();
}

function drawRsi(pen: Pen, scene: Scene): void {
  const { data, geometry: g, paint } = scene;
  const top = g.priceHeight + 4;
  const height = g.height - FOOT - top;
  const y = (value: number): number => top + height * (1 - value / 100);
  segment(pen, [0, top], [g.width, top], paint.color(COLORS.cross));
  for (const level of [30, 70]) {
    segment(pen, [0, y(level)], [g.plotWidth, y(level)], paint.color(COLORS.cross), [3, 3]);
    label(pen, String(level), [g.plotWidth + 6, y(level)], paint.color(COLORS.text));
  }
  drawCurve(pen, scene, data.rsi, paint.color(COLORS.rsi), y);
  label(pen, 'RSI 14', [6, top + 9], paint.color(COLORS.text));
}

/** The moment of the decision, once what came next is on the chart. */
function drawNow(pen: Pen, { data, geometry: g, paint }: Scene): void {
  const first = data.minutes.findIndex((x) => x >= 0);
  if (first < 0) return;
  const x = g.x(first) - g.step / 2;
  if (x < 0 || x > g.plotWidth) return;
  segment(pen, [x, 0], [x, g.height - FOOT], paint.color(COLORS.now), [4, 4]);
  label(pen, 'your decision', [x + 5, 10], paint.color(COLORS.text));
}

function clipped(pen: Pen, g: Geometry, draw: () => void): void {
  pen.save();
  pen.beginPath();
  pen.rect(0, 0, g.plotWidth, g.priceHeight);
  pen.clip();
  draw();
  pen.restore();
}

function drawMark(pen: Pen, { data, geometry: g, mark, paint }: Scene): void {
  if (!mark) return;
  const at = (minutes: number, price: number): Point => [
    g.x(data.minutes.findLastIndex((x) => x <= minutes)),
    g.y(price),
  ];
  const ends = [at(mark.entryMinutes, mark.entry), at(mark.exitMinutes - 1, mark.exit)] as const;
  clipped(pen, g, () => {
    segment(pen, ends[0], ends[1], paint.color(COLORS.mark), [2, 2]);
    for (const [x, y] of ends) {
      pen.fillStyle = paint.color(COLORS.mark);
      pen.beginPath();
      pen.arc(x, y, 4, 0, Math.PI * 2);
      pen.fill();
    }
  });
}

function drawTag(pen: Pen, { geometry: g, paint }: Scene, text: string, y: number, color: string): void {
  pen.fillStyle = color;
  pen.fillRect(g.plotWidth, y - 9, g.width - g.plotWidth, 18);
  label(pen, text, [g.plotWidth + 6, y], paint.color(COLORS.ink));
}

function drawPriceLine(pen: Pen, scene: Scene, line: PriceLine): void {
  const { geometry: g, paint } = scene;
  const color = paint.color(line.color);
  const y = g.y(line.price);
  if (y < 0 || y > g.priceHeight) return;
  segment(pen, [0, y], [g.plotWidth, y], color, line.draggable ? [] : [6, 4]);
  if (line.label !== '') label(pen, line.label, [6, y < 16 ? y + 9 : y - 8], color);
  drawTag(pen, scene, line.price.toFixed(2), y, color);
}

function drawCross(pen: Pen, scene: Scene): void {
  const { data, geometry: g, pointer, paint } = scene;
  if (!pointer || pointer.x > g.plotWidth) return;
  const { x, y } = pointer;
  const bottom = g.height - FOOT;
  segment(pen, [x, 0], [x, bottom], paint.color(COLORS.cross), [2, 3]);
  const minutes = data.minutes[g.indexAt(x)];
  if (minutes !== undefined) {
    pen.fillStyle = paint.color(COLORS.ink);
    pen.fillRect(x - 34, bottom, 68, FOOT);
    label(pen, timeText(minutes), [x - 24, g.height - FOOT / 2], paint.color(COLORS.mark));
  }
  if (y >= g.priceHeight) return;
  segment(pen, [0, y], [g.plotWidth, y], paint.color(COLORS.cross), [2, 3]);
  drawTag(pen, scene, g.priceAt(y).toFixed(2), y, paint.color(COLORS.text));
}

export function drawChart(pen: Pen, scene: Scene): void {
  const { data, geometry: g, lines, paint } = scene;
  pen.clearRect(0, 0, g.width, g.height);
  if (g.to <= g.from) return;
  pen.font = `12px ${paint.font}`;
  pen.textBaseline = 'middle';
  drawGrid(pen, scene);
  clipped(pen, g, () => {
    drawVolume(pen, scene);
    drawCandles(pen, scene);
    drawCurve(pen, scene, data.average50, paint.color(COLORS.fast), (value) => g.y(value));
    drawCurve(pen, scene, data.average200, paint.color(COLORS.slow), (value) => g.y(value));
  });
  drawRsi(pen, scene);
  drawNow(pen, scene);
  drawMark(pen, scene);
  for (const line of lines) drawPriceLine(pen, scene, line);
  drawCross(pen, scene);
}
