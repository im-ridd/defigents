'use client';

import type { EyeTestChart, EyeTestCharts } from '@defigents/api-contract';
import { useCallback, useEffect, useState, type JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { ChartController } from '@/lib/eye-test/chart-controller.ts';
import type { PriceLine, TradeMark } from '@/lib/eye-test/draw.ts';
import { change } from '@/lib/eye-test/order.ts';

export type Timeframe = keyof EyeTestCharts;
const TIMEFRAMES: readonly Timeframe[] = ['5m', '15m', '1h', '4h', '1d'];

/** The figures of a candle: the one under the mouse, or the last. */
function Reading({ chart, index }: Readonly<{ chart: EyeTestChart; index: number | null }>): JSX.Element {
  const i = index ?? chart.close.length - 1;
  const [open = 0, high = 0, low = 0, close = 0] = [chart.open[i], chart.high[i], chart.low[i], chart.close[i]];
  const rsi = chart.rsi[i];
  return (
    <p className="truncate px-2 text-[11px] text-zinc-400 tabular-nums">
      <span className="hidden sm:inline">
        O {open.toFixed(2)} H {high.toFixed(2)} L {low.toFixed(2)}{' '}
      </span>
      C {close.toFixed(2)} {open === 0 ? '' : change(close / open - 1)} RSI{' '}
      {typeof rsi === 'number' ? rsi.toFixed(0) : '—'}
    </p>
  );
}

export interface ChartPanelProps {
  readonly charts: EyeTestCharts;
  readonly first: Timeframe;
  readonly lines: readonly PriceLine[];
  readonly mark: TradeMark | null;
  readonly onPick: (price: number, near: number) => void;
  readonly onDrag: (id: string, price: number) => void;
  readonly className?: string;
}

/** A chart with the buttons of its timeframes. */
export function ChartPanel({ charts, first, lines, mark, onPick, onDrag, className }: ChartPanelProps): JSX.Element {
  const [timeframe, setTimeframe] = useState(first);
  const [hovered, setHovered] = useState<number | null>(null);
  const [controller, setController] = useState<ChartController | null>(null);
  const chart = charts[timeframe];

  const mount = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas) return undefined;
    const made = new ChartController(canvas);
    setController(made);
    return () => {
      made.destroy();
      setController(null);
    };
  }, []);
  useEffect(() => {
    controller?.listen({ onPick, onDrag, onHover: setHovered });
  }, [controller, onPick, onDrag]);
  useEffect(() => {
    controller?.setData(chart);
  }, [controller, chart]);
  useEffect(() => {
    controller?.setLines(lines, mark);
  }, [controller, lines, mark]);

  return (
    <section aria-label={`Chart, ${timeframe} candles`} className={cn('flex min-h-0 min-w-0 flex-col', className)}>
      <div className="flex shrink-0 items-center gap-1 px-1 py-1">
        <div role="group" aria-label="Candles" className="flex flex-1 gap-1 sm:flex-none">
          {TIMEFRAMES.map((x) => (
            <button
              key={x}
              type="button"
              aria-pressed={x === timeframe}
              onClick={() => {
                setTimeframe(x);
                setHovered(null);
              }}
              className={cn(
                'min-h-9 min-w-11 flex-1 rounded-md text-xs font-medium sm:min-h-8 sm:flex-none',
                x === timeframe ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-100',
              )}
            >
              {x}
            </button>
          ))}
        </div>
        <Reading chart={chart} index={hovered} />
      </div>
      <div className="relative min-h-0 flex-1">
        <canvas ref={mount} className="absolute inset-0 size-full touch-none select-none" />
      </div>
    </section>
  );
}
