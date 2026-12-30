import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { color } from '@/lib/theme.ts';

/**
 * What a chart shows while its data loads: a line drawing itself over the chart's grid, at the
 * chart's height, instead of an empty-state message that would be wrong for a moment.
 */
const HEIGHTS = {
  short: 'h-48',
  usual: 'h-[200px] sm:h-[260px]',
  tall: 'h-[260px] sm:h-[400px]',
} as const;

export function ChartSkeleton({ size = 'usual' }: Readonly<{ size?: keyof typeof HEIGHTS }>): JSX.Element {
  return (
    <div role="status" aria-label="Loading chart" className={cn('w-full px-4 sm:px-6', HEIGHTS[size])}>
      <svg viewBox="0 0 300 100" preserveAspectRatio="none" className="h-full w-full" aria-hidden>
        {[25, 50, 75].map((y) => (
          <line
            key={y}
            x1={0}
            x2={300}
            y1={y}
            y2={y}
            stroke={color('line')}
            strokeDasharray="2 4"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <path
          d="M0,72 C25,64 40,80 70,66 S115,42 145,52 S195,74 225,48 S270,28 300,36"
          pathLength={1}
          fill="none"
          stroke={color('accent')}
          strokeOpacity={0.55}
          strokeWidth={2}
          strokeLinecap="round"
          strokeDasharray="1"
          vectorEffect="non-scaling-stroke"
          className="animate-[chart-draw_1.4s_ease-in-out_infinite_alternate] motion-reduce:animate-none"
        />
      </svg>
    </div>
  );
}
