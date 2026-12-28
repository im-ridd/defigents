import type { Charts } from '../src/app/contract.ts';
import { TIMEFRAME_NAMES, type Timeframe } from '../src/domain/candles.ts';
import { Chart, type PriceLine, type TradeMark } from './chart.ts';
import { button, el, percent } from './dom.ts';

/** A chart with its timeframe buttons and the figures of the candle under the mouse. */
export class ChartPanel {
  readonly node: HTMLElement;
  readonly #chart: Chart;
  readonly #reading = el('span', { class: 'reading' });
  readonly #buttons = new Map<Timeframe, HTMLButtonElement>();
  #charts: Charts;
  #timeframe: Timeframe;

  constructor(
    charts: Charts,
    timeframe: Timeframe,
    events: { onPick: (price: number) => void; onDrag: (id: string, price: number) => void },
  ) {
    this.#charts = charts;
    this.#timeframe = timeframe;
    const canvas = el('canvas');
    this.#chart = new Chart(canvas, {
      ...events,
      onHover: (index) => {
        this.#read(index);
      },
    });
    for (const name of TIMEFRAME_NAMES) {
      const choose = button(name, () => {
        this.show(name);
      });
      this.#buttons.set(name, choose);
    }
    this.node = el(
      'section',
      { class: 'chart' },
      el('div', { class: 'bar' }, ...this.#buttons.values(), this.#reading),
      el('div', { class: 'canvas' }, canvas),
    );
    this.show(timeframe);
  }

  show(timeframe: Timeframe): void {
    this.#timeframe = timeframe;
    for (const [name, node] of this.#buttons) node.setAttribute('aria-pressed', String(name === timeframe));
    this.#chart.setData(this.#charts[timeframe]);
    this.#read(null);
  }

  setCharts(charts: Charts): void {
    this.#charts = charts;
    this.show(this.#timeframe);
  }

  setMark(mark: TradeMark | null): void {
    this.#chart.setMark(mark);
  }

  setLines(lines: readonly PriceLine[]): void {
    this.#chart.setLines(lines);
  }

  #read(index: number | null): void {
    const x = this.#charts[this.#timeframe];
    const i = index ?? x.close.length - 1;
    const [open = 0, high = 0, low = 0, close = 0] = [x.open[i], x.high[i], x.low[i], x.close[i]];
    const rsi = x.rsi[i];
    const figures = [
      `O ${open.toFixed(2)}`,
      `H ${high.toFixed(2)}`,
      `L ${low.toFixed(2)}`,
      `C ${close.toFixed(2)}`,
      percent(close / open - 1),
      `RSI ${typeof rsi === 'number' ? rsi.toFixed(0) : '–'}`,
    ];
    this.#reading.textContent = figures.join('  ');
  }
}
