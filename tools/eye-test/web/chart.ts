import type { ChartView } from '../src/app/contract.ts';
import { duration } from './dom.ts';

/** A candle chart on a canvas: prices with volume, RSI below, and price lines that can be dragged. */

export interface PriceLine {
  readonly id: string;
  readonly price: number;
  readonly color: string;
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

export interface ChartEvents {
  /** A click on an empty spot of the price pane. */
  readonly onPick: (price: number) => void;
  readonly onDrag: (id: string, price: number) => void;
  readonly onHover: (index: number | null) => void;
}

const COLORS = {
  up: '#34d399',
  down: '#fb7185',
  grid: '#1f1f23',
  text: '#a1a1aa',
  now: '#71717a',
  rsi: '#c4b5fd',
  fast: '#fbbf24',
  slow: '#60a5fa',
  cross: '#52525b',
  mark: '#fafafa',
};
const AXIS = 58;
const FOOT = 20;
const RSI_SHARE = 0.22;
const GRAB = 6;
const PAST_KEPT = 60;

type Drag = { readonly kind: 'pan'; x: number; moved: boolean } | { readonly kind: 'line'; readonly id: string };

export class Chart {
  readonly #canvas: HTMLCanvasElement;
  readonly #events: ChartEvents;
  readonly #pen: CanvasRenderingContext2D;
  #data: ChartView | null = null;
  #lines: readonly PriceLine[] = [];
  #mark: TradeMark | null = null;
  #width = 0;
  #height = 0;
  /** How many candles are in view, and the index just past the last one. */
  #shown = 120;
  #end = 0;
  #low = 0;
  #high = 1;
  #mouse: { x: number; y: number } | null = null;
  #drag: Drag | null = null;
  #waiting = false;

  constructor(canvas: HTMLCanvasElement, events: ChartEvents) {
    const pen = canvas.getContext('2d');
    if (!pen) throw new Error('This browser cannot draw the chart.');
    this.#canvas = canvas;
    this.#events = events;
    this.#pen = pen;
    new ResizeObserver(() => {
      this.#resize();
    }).observe(canvas);
    canvas.addEventListener('pointerdown', (e) => {
      this.#press(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      this.#move(e);
    });
    canvas.addEventListener('pointerup', (e) => {
      this.#release(e);
    });
    canvas.addEventListener('pointerleave', () => {
      this.#mouse = null;
      this.#events.onHover(null);
      this.#redraw();
    });
    canvas.addEventListener('wheel', (e) => {
      this.#zoom(e);
    });
  }

  /** Shows new candles, with the last one near the right edge. What came after the decision is all in view. */
  setData(data: ChartView): void {
    this.#data = data;
    const future = data.minutes.filter((x) => x >= 0).length;
    this.#shown = Math.min(Math.max(this.#shown, future + PAST_KEPT), data.minutes.length + 10);
    this.#end = data.minutes.length + Math.ceil(this.#shown * 0.06);
    this.#redraw();
  }

  setLines(lines: readonly PriceLine[]): void {
    this.#lines = lines;
    this.#redraw();
  }

  setMark(mark: TradeMark | null): void {
    this.#mark = mark;
    this.#redraw();
  }

  get #plotWidth(): number {
    return Math.max(this.#width - AXIS, 1);
  }

  get #priceHeight(): number {
    return (this.#height - FOOT) * (1 - RSI_SHARE);
  }

  get #step(): number {
    return this.#plotWidth / this.#shown;
  }

  #x(index: number): number {
    return (index - (this.#end - this.#shown) + 0.5) * this.#step;
  }

  #y(price: number): number {
    return this.#priceHeight * (1 - (price - this.#low) / (this.#high - this.#low));
  }

  #priceAt(y: number): number {
    return this.#low + (1 - y / this.#priceHeight) * (this.#high - this.#low);
  }

  #indexAt(x: number): number {
    return Math.floor(x / this.#step + this.#end - this.#shown);
  }

  #resize(): void {
    const { width, height } = this.#canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio;
    this.#width = width;
    this.#height = height;
    this.#canvas.width = Math.round(width * ratio);
    this.#canvas.height = Math.round(height * ratio);
    this.#pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.#redraw();
  }

  #redraw(): void {
    if (this.#waiting) return;
    this.#waiting = true;
    requestAnimationFrame(() => {
      this.#waiting = false;
      this.#draw();
    });
  }

  // ---- mouse

  #grabbed(y: number): PriceLine | undefined {
    const near = this.#lines.filter((x) => x.draggable && Math.abs(this.#y(x.price) - y) <= GRAB);
    return near.toSorted((a, b) => Math.abs(this.#y(a.price) - y) - Math.abs(this.#y(b.price) - y))[0];
  }

  #press(e: PointerEvent): void {
    this.#canvas.setPointerCapture(e.pointerId);
    const line = this.#grabbed(e.offsetY);
    this.#drag = line ? { kind: 'line', id: line.id } : { kind: 'pan', x: e.offsetX, moved: false };
  }

  #move(e: PointerEvent): void {
    this.#mouse = { x: e.offsetX, y: e.offsetY };
    const drag = this.#drag;
    if (drag?.kind === 'line') {
      this.#events.onDrag(drag.id, this.#priceAt(Math.min(Math.max(e.offsetY, 0), this.#priceHeight)));
    } else if (drag) {
      const candles = Math.round((e.offsetX - drag.x) / this.#step);
      if (candles !== 0) {
        this.#scroll(-candles);
        drag.x += candles * this.#step;
        drag.moved = true;
      }
      drag.moved ||= Math.abs(e.offsetX - drag.x) > 3;
    }
    this.#canvas.style.cursor = this.#grabbed(e.offsetY) ? 'ns-resize' : 'crosshair';
    const index = this.#indexAt(e.offsetX);
    this.#events.onHover(this.#data?.minutes[index] === undefined ? null : index);
    this.#redraw();
  }

  #release(e: PointerEvent): void {
    const drag = this.#drag;
    this.#drag = null;
    const inside = e.offsetY < this.#priceHeight && e.offsetX < this.#plotWidth;
    if (drag?.kind === 'pan' && !drag.moved && inside) this.#events.onPick(this.#priceAt(e.offsetY));
  }

  #scroll(candles: number): void {
    const count = this.#data?.minutes.length ?? 0;
    this.#end = Math.min(
      Math.max(this.#end + candles, Math.min(this.#shown, count)),
      count + Math.floor(this.#shown / 2),
    );
  }

  #zoom(e: WheelEvent): void {
    e.preventDefault();
    const count = this.#data?.minutes.length ?? 0;
    const before = this.#shown;
    this.#shown = Math.min(Math.max(Math.round(before * (e.deltaY > 0 ? 1.15 : 0.87)), 20), count + 10);
    // The candle under the mouse stays where it is.
    const right = 1 - e.offsetX / this.#plotWidth;
    this.#end += Math.round((this.#shown - before) * right);
    this.#scroll(0);
    this.#redraw();
  }

  // ---- drawing

  #range(): [number, number] {
    return [Math.max(this.#end - this.#shown, 0), Math.min(this.#end, this.#data?.minutes.length ?? 0)];
  }

  #fit(data: ChartView, from: number, to: number): void {
    const orders = this.#lines.filter((x) => x.draggable).map((x) => x.price);
    const high = Math.max(...data.high.slice(from, to), ...orders);
    const low = Math.min(...data.low.slice(from, to), ...orders);
    const room = (high - low) * 0.06 || high * 0.01;
    this.#high = high + room;
    this.#low = low - room;
  }

  #draw(): void {
    const data = this.#data;
    const pen = this.#pen;
    pen.clearRect(0, 0, this.#width, this.#height);
    if (!data || this.#width === 0) return;
    const [from, to] = this.#range();
    if (to <= from) return;
    this.#fit(data, from, to);
    pen.font = '11px system-ui, sans-serif';
    pen.textBaseline = 'middle';
    this.#drawGrid(data, from, to);
    this.#clipped(() => {
      this.#drawVolume(data, from, to);
      this.#drawCandles(data, from, to);
      const { average50, average200 } = data;
      this.#drawCurve(average50, from, to, COLORS.fast, (v) => this.#y(v));
      this.#drawCurve(average200, from, to, COLORS.slow, (v) => this.#y(v));
    });
    this.#drawRsi(data, from, to);
    this.#drawNow(data);
    this.#drawMark(data);
    for (const line of this.#lines) this.#drawPriceLine(line);
    this.#drawCross(data);
  }

  #clipped(draw: () => void): void {
    const pen = this.#pen;
    pen.save();
    pen.beginPath();
    pen.rect(0, 0, this.#plotWidth, this.#priceHeight);
    pen.clip();
    draw();
    pen.restore();
  }

  #segment(x1: number, y1: number, x2: number, y2: number, color: string, dash: number[] = []): void {
    const pen = this.#pen;
    pen.strokeStyle = color;
    pen.setLineDash(dash);
    pen.beginPath();
    pen.moveTo(x1, y1);
    pen.lineTo(x2, y2);
    pen.stroke();
    pen.setLineDash([]);
  }

  #label(text: string, x: number, y: number, color = COLORS.text): void {
    this.#pen.fillStyle = color;
    this.#pen.fillText(text, x, y);
  }

  #drawGrid(data: ChartView, from: number, to: number): void {
    const span = this.#high - this.#low;
    const rough = span / 6;
    const power = 10 ** Math.floor(Math.log10(rough));
    const step = ([1, 2, 5, 10].find((x) => x * power >= rough) ?? 10) * power;
    const digits = Math.max(0, -Math.floor(Math.log10(step)));
    for (let price = Math.ceil(this.#low / step) * step; price < this.#high; price += step) {
      this.#segment(0, this.#y(price), this.#plotWidth, this.#y(price), COLORS.grid);
      this.#label(price.toFixed(digits), this.#plotWidth + 6, this.#y(price));
    }
    const every = Math.max(1, Math.ceil(90 / this.#step));
    for (let i = to - 1; i >= from; i -= every) {
      const minutes = data.minutes[i] ?? 0;
      this.#segment(this.#x(i), 0, this.#x(i), this.#height - FOOT, COLORS.grid);
      this.#label(this.#when(minutes), this.#x(i) - 16, this.#height - FOOT / 2);
    }
  }

  #when(minutes: number): string {
    if (minutes === 0) return 'now';
    return `${minutes < 0 ? '−' : '+'}${duration(minutes)}`;
  }

  #drawCandles(data: ChartView, from: number, to: number): void {
    const body = Math.max(1, Math.floor(this.#step * 0.7));
    for (let i = from; i < to; i++) {
      const [o = 0, h = 0, l = 0, c = 0] = [data.open[i], data.high[i], data.low[i], data.close[i]];
      const color = c >= o ? COLORS.up : COLORS.down;
      const x = Math.round(this.#x(i));
      this.#pen.fillStyle = color;
      this.#pen.fillRect(x, this.#y(h), 1, Math.max(1, this.#y(l) - this.#y(h)));
      this.#pen.fillRect(
        x - Math.floor(body / 2),
        this.#y(Math.max(o, c)),
        body,
        Math.max(1, Math.abs(this.#y(o) - this.#y(c))),
      );
    }
  }

  #drawVolume(data: ChartView, from: number, to: number): void {
    const largest = Math.max(...data.volume.slice(from, to), 1e-9);
    const room = this.#priceHeight * 0.16;
    this.#pen.fillStyle = '#3f3f46';
    for (let i = from; i < to; i++) {
      const height = ((data.volume[i] ?? 0) / largest) * room;
      this.#pen.fillRect(
        this.#x(i) - this.#step * 0.35,
        this.#priceHeight - height,
        Math.max(1, this.#step * 0.7),
        height,
      );
    }
  }

  #drawCurve(line: ChartView['rsi'], from: number, to: number, color: string, y: (value: number) => number): void {
    const pen = this.#pen;
    pen.strokeStyle = color;
    pen.beginPath();
    let started = false;
    for (let i = from; i < to; i++) {
      const value = line[i] ?? null;
      if (value === null) continue;
      if (started) pen.lineTo(this.#x(i), y(value));
      else pen.moveTo(this.#x(i), y(value));
      started = true;
    }
    pen.stroke();
  }

  #drawRsi(data: ChartView, from: number, to: number): void {
    const top = this.#priceHeight + 4;
    const height = this.#height - FOOT - top;
    const y = (value: number): number => top + height * (1 - value / 100);
    this.#segment(0, top, this.#width, top, COLORS.cross);
    for (const level of [30, 70]) {
      this.#segment(0, y(level), this.#plotWidth, y(level), COLORS.cross, [3, 3]);
      this.#label(String(level), this.#plotWidth + 6, y(level));
    }
    this.#drawCurve(data.rsi, from, to, COLORS.rsi, y);
    this.#label('RSI 14', 6, top + 9);
  }

  /** The moment of the decision, once what came next is on the chart. */
  #drawNow(data: ChartView): void {
    const first = data.minutes.findIndex((x) => x >= 0);
    if (first < 0) return;
    const x = this.#x(first) - this.#step / 2;
    if (x < 0 || x > this.#plotWidth) return;
    this.#segment(x, 0, x, this.#height - FOOT, COLORS.now, [4, 4]);
    this.#label('your decision', x + 5, 10);
  }

  #drawMark(data: ChartView): void {
    const mark = this.#mark;
    if (!mark) return;
    const at = (minutes: number): number => this.#x(data.minutes.findLastIndex((x) => x <= minutes));
    const [x1, y1, x2, y2] = [at(mark.entryMinutes), this.#y(mark.entry), at(mark.exitMinutes - 1), this.#y(mark.exit)];
    this.#clipped(() => {
      this.#segment(x1, y1, x2, y2, COLORS.mark, [2, 2]);
      for (const [x, y] of [
        [x1, y1],
        [x2, y2],
      ] as const) {
        this.#pen.fillStyle = COLORS.mark;
        this.#pen.beginPath();
        this.#pen.arc(x, y, 4, 0, Math.PI * 2);
        this.#pen.fill();
      }
    });
  }

  #tag(text: string, y: number, color: string): void {
    this.#pen.fillStyle = color;
    this.#pen.fillRect(this.#plotWidth, y - 9, AXIS, 18);
    this.#label(text, this.#plotWidth + 6, y, '#09090b');
  }

  #drawPriceLine({ price, color, label, draggable }: PriceLine): void {
    const y = this.#y(price);
    if (y < 0 || y > this.#priceHeight) return;
    this.#segment(0, y, this.#plotWidth, y, color, draggable ? [] : [6, 4]);
    if (label !== '') this.#label(label, 6, y - 8, color);
    this.#tag(price.toFixed(2), y, color);
  }

  #drawCross(data: ChartView): void {
    if (!this.#mouse || this.#drag?.kind === 'line') return;
    const { x, y } = this.#mouse;
    if (x > this.#plotWidth) return;
    this.#segment(x, 0, x, this.#height - FOOT, COLORS.cross, [2, 3]);
    const minutes = data.minutes[this.#indexAt(x)];
    if (minutes !== undefined) {
      this.#pen.fillStyle = '#09090b';
      this.#pen.fillRect(x - 34, this.#height - FOOT, 68, FOOT);
      this.#label(this.#when(minutes), x - 24, this.#height - FOOT / 2, '#f4f4f5');
    }
    if (y >= this.#priceHeight) return;
    this.#segment(0, y, this.#plotWidth, y, COLORS.cross, [2, 3]);
    this.#tag(this.#priceAt(y).toFixed(2), y, '#a1a1aa');
  }
}
