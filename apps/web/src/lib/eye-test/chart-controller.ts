import type { EyeTestChart } from '@defigents/api-contract';
import { paintOf } from '../theme.ts';
import { drawChart, type PriceLine, type TradeMark } from './draw.ts';
import { candlesFor, Geometry, latest, panned, zoomed, type View } from './geometry.ts';

/**
 * The chart of the Eye test under a finger or a mouse. One finger scrolls, two zoom, a line is dragged by touching it,
 * a tap picks a price. Nothing here answers a question.
 */

export interface ChartEvents {
  /** A tap on an empty spot of the prices; `near` is how much price a finger covers. */
  readonly onPick: (price: number, near: number) => void;
  readonly onDrag: (id: string, price: number) => void;
  /** The candle under the mouse, or null. */
  readonly onHover: (index: number | null) => void;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

type Gesture =
  | { readonly kind: 'pan'; readonly start: Point; readonly from: View; moved: boolean }
  /** `grab` is how far from the line it was taken: the line does not jump under the finger. */
  | { readonly kind: 'line'; readonly id: string; readonly grab: number }
  | { readonly kind: 'pinch'; readonly distance: number; readonly anchor: number; readonly from: View }
  /** Fingers still on the glass after a pinch: they do nothing until all are gone. */
  | { readonly kind: 'over' };

/** How far a line can be taken from, and how much a tap may move, in pixels. */
const REACH = { touch: { grab: 22, tap: 8 }, mouse: { grab: 6, tap: 3 } };
const reachOf = (event: PointerEvent): (typeof REACH)['touch'] =>
  event.pointerType === 'mouse' ? REACH.mouse : REACH.touch;

const pointOf = (event: PointerEvent): Point => ({ x: event.offsetX, y: event.offsetY });

export class ChartController {
  readonly #canvas: HTMLCanvasElement;
  readonly #stop = new AbortController();
  readonly #observer: ResizeObserver;
  #events: ChartEvents | null = null;
  #data: EyeTestChart | null = null;
  #lines: readonly PriceLine[] = [];
  #mark: TradeMark | null = null;
  #size = { width: 0, height: 0 };
  #view: View | null = null;
  readonly #fingers = new Map<number, Point>();
  #gesture: Gesture | null = null;
  #mouse: Point | null = null;
  #frame = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
    const { signal } = this.#stop;
    const on = (type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'pointerleave'): void => {
      const act = {
        pointerdown: (e: PointerEvent) => {
          this.#press(e);
        },
        pointermove: (e: PointerEvent) => {
          this.#move(e);
        },
        pointerup: (e: PointerEvent) => {
          this.#release(e, true);
        },
        pointercancel: (e: PointerEvent) => {
          this.#release(e, false);
        },
        pointerleave: () => {
          this.#hover(null);
        },
      }[type];
      canvas.addEventListener(type, act, { signal });
    };
    on('pointerdown');
    on('pointermove');
    on('pointerup');
    on('pointercancel');
    on('pointerleave');
    // Not passive: the page behind must not scroll.
    canvas.addEventListener(
      'wheel',
      (e) => {
        this.#wheel(e);
      },
      { signal, passive: false },
    );
    this.#observer = new ResizeObserver(() => {
      this.#resize();
    });
    this.#observer.observe(canvas);
  }

  destroy(): void {
    this.#stop.abort();
    this.#observer.disconnect();
    cancelAnimationFrame(this.#frame);
  }

  listen(events: ChartEvents): void {
    this.#events = events;
  }

  /** Shows other candles, the newest at the right edge. */
  setData(data: EyeTestChart): void {
    this.#data = data;
    if (this.#size.width > 0) this.#view = latest(data, this.#view?.shown ?? candlesFor(this.#size.width));
    this.#redraw();
  }

  setLines(lines: readonly PriceLine[], mark: TradeMark | null): void {
    this.#lines = lines;
    this.#mark = mark;
    this.#redraw();
  }

  #geometry(): Geometry | null {
    if (!this.#data || !this.#view || this.#size.width === 0) return null;
    const held = this.#lines.filter((x) => x.draggable).map((x) => x.price);
    return new Geometry(this.#data, this.#view, this.#size, held);
  }

  #resize(): void {
    const { width, height } = this.#canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio;
    this.#size = { width, height };
    this.#canvas.width = Math.round(width * ratio);
    this.#canvas.height = Math.round(height * ratio);
    this.#canvas.getContext('2d')?.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (this.#data && width > 0) this.#view ??= latest(this.#data, candlesFor(width));
    this.#redraw();
  }

  #redraw(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => {
      const pen = this.#canvas.getContext('2d');
      const geometry = this.#geometry();
      if (!pen || !geometry || !this.#data) return;
      const pointer = this.#gesture?.kind === 'line' ? null : this.#mouse;
      const paint = paintOf(this.#canvas);
      drawChart(pen, { data: this.#data, geometry, lines: this.#lines, mark: this.#mark, pointer, paint });
    });
  }

  #lineNear(y: number, grab: number): PriceLine | undefined {
    const geometry = this.#geometry();
    if (!geometry) return undefined;
    const away = (line: PriceLine): number => Math.abs(geometry.y(line.price) - y);
    const near = this.#lines.filter((x) => x.draggable && away(x) <= grab);
    return near.toSorted((a, b) => away(a) - away(b))[0];
  }

  #press(event: PointerEvent): void {
    this.#canvas.setPointerCapture(event.pointerId);
    const point = pointOf(event);
    this.#fingers.set(event.pointerId, point);
    const view = this.#view;
    if (!view || this.#gesture?.kind === 'line') return;
    const [first, second] = this.#fingers.values();
    if (first && second) {
      const middle = (first.x + second.x) / 2;
      this.#gesture = {
        kind: 'pinch',
        distance: Math.max(Math.hypot(first.x - second.x, first.y - second.y), 1),
        anchor: middle / (this.#geometry()?.plotWidth ?? 1),
        from: view,
      };
      return;
    }
    const line = this.#lineNear(point.y, reachOf(event).grab);
    this.#gesture = line
      ? { kind: 'line', id: line.id, grab: point.y - (this.#geometry()?.y(line.price) ?? point.y) }
      : { kind: 'pan', start: point, from: view, moved: false };
  }

  #move(event: PointerEvent): void {
    const point = pointOf(event);
    if (this.#fingers.has(event.pointerId)) this.#fingers.set(event.pointerId, point);
    this.#follow(point, reachOf(event).tap);
    if (event.pointerType !== 'mouse') return;
    this.#canvas.style.cursor = this.#lineNear(point.y, REACH.mouse.grab) ? 'ns-resize' : 'crosshair';
    this.#hover(point);
  }

  #follow(point: Point, tap: number): void {
    const gesture = this.#gesture;
    const geometry = this.#geometry();
    const count = this.#data?.minutes.length ?? 0;
    if (!gesture || !geometry) return;
    if (gesture.kind === 'line') {
      this.#events?.onDrag(gesture.id, geometry.priceAt(point.y - gesture.grab));
    } else if (gesture.kind === 'pan') {
      gesture.moved ||= Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) > tap;
      if (gesture.moved) {
        this.#view = panned(gesture.from, -Math.round((point.x - gesture.start.x) / geometry.step), count);
      }
    } else if (gesture.kind === 'pinch') {
      const [first, second] = this.#fingers.values();
      if (!first || !second) return;
      const distance = Math.max(Math.hypot(first.x - second.x, first.y - second.y), 1);
      this.#view = zoomed(gesture.from, (gesture.from.shown * gesture.distance) / distance, gesture.anchor, count);
    }
    this.#redraw();
  }

  /** `lifted` is false when the browser took the gesture away: that is never a tap. */
  #release(event: PointerEvent, lifted: boolean): void {
    this.#fingers.delete(event.pointerId);
    const gesture = this.#gesture;
    if (this.#fingers.size > 0) {
      if (gesture?.kind === 'pinch') this.#gesture = { kind: 'over' };
      return;
    }
    this.#gesture = null;
    if (lifted && gesture?.kind === 'pan' && !gesture.moved) this.#pick(event);
    this.#redraw();
  }

  #pick(event: PointerEvent): void {
    const geometry = this.#geometry();
    const { x, y } = pointOf(event);
    if (!geometry || y >= geometry.priceHeight || x >= geometry.plotWidth) return;
    this.#events?.onPick(geometry.priceAt(y), geometry.priceSpan(reachOf(event).grab));
  }

  #hover(point: Point | null): void {
    this.#mouse = point;
    const index = point ? this.#geometry()?.indexAt(point.x) : undefined;
    this.#events?.onHover(index !== undefined && this.#data?.minutes[index] !== undefined ? index : null);
    this.#redraw();
  }

  #wheel(event: WheelEvent): void {
    event.preventDefault();
    const geometry = this.#geometry();
    if (!this.#view || !geometry || !this.#data) return;
    const shown = this.#view.shown * (event.deltaY > 0 ? 1.15 : 0.87);
    this.#view = zoomed(this.#view, shown, event.offsetX / geometry.plotWidth, this.#data.minutes.length);
    this.#redraw();
  }
}
