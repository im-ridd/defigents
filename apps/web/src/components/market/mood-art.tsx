import { useId, type JSX } from 'react';

/**
 * The drawings behind the market's figures: each one is the figure's own data, faint enough to read
 * the words over it.
 */

const WIDTH = 100;
const HEIGHT = 40;
/** Room for the line's own thickness. */
const EDGE = 2;

/** Under the last words on a phone; on the right of them where there is room. */
const PLACE = 'absolute right-0 bottom-0 h-1/2 w-full opacity-30 sm:h-3/4 sm:w-3/5 sm:opacity-100 sm:mask-l-from-50%';

/** The drawing covers at least this part of the value: a figure that hardly moved looks still. */
const LEAST_SPAN = 0.03;

/** At most this many points: behind words a line says where it goes, not each step. */
const MOST_POINTS = 32;

/** The values thinned out evenly, the first and the last ones always in. */
function thinned(values: readonly number[]): readonly number[] {
  if (values.length <= MOST_POINTS) return values;
  const step = (values.length - 1) / (MOST_POINTS - 1);
  return Array.from({ length: MOST_POINTS }, (_, i) => values[Math.round(i * step)] ?? 0);
}

/** A figure over time, scaled to its own low and high, filled below. `tone`: a text colour class. */
export function LineArt({ values, tone }: Readonly<{ values: readonly number[]; tone: string }>): JSX.Element | null {
  const fill = useId();
  if (values.length < 2) return null;
  const shown = thinned(values);
  const least = Math.min(...shown);
  const most = Math.max(...shown);
  const span = Math.max(most - least, most * LEAST_SPAN) || 1;
  const low = (least + most - span) / 2;
  const points = shown
    .map((v, i) => {
      const x = (i / (shown.length - 1)) * WIDTH;
      const y = HEIGHT - EDGE - ((v - low) / span) * (HEIGHT - 2 * EDGE);
      return `${String(x)},${String(y)}`;
    })
    .join(' ');
  return (
    <svg viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`} preserveAspectRatio="none" className={`${PLACE} ${tone}`}>
      <defs>
        <linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.28" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${String(HEIGHT)} ${points} ${String(WIDTH)},${String(HEIGHT)}`} fill={`url(#${fill})`} />
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.7"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** A bar for each value, the tallest one as high as the drawing. */
export function BarsArt({ values, tone }: Readonly<{ values: readonly number[]; tone: string }>): JSX.Element | null {
  const most = Math.max(0, ...values);
  if (most === 0) return null;
  return (
    <div className={`${PLACE} flex items-end gap-px px-2 sm:gap-0.5 sm:pr-3 ${tone}`}>
      {values.map((v, i) => (
        <span
          // The bars have no name of their own, only a place.
          key={String(i)}
          className="min-w-0 flex-1 rounded-t-sm bg-linear-to-b from-current/50 to-current/10"
          style={{ height: `${String((v / most) * 100)}%` }}
        />
      ))}
    </div>
  );
}

/** A part of a whole as a ring, in the corner; `percent` from 0 to 100. */
export function RingArt({ percent }: Readonly<{ percent: number }>): JSX.Element {
  return (
    <svg
      viewBox="0 0 60 60"
      className="absolute top-1/2 right-2 size-6 -translate-y-1/2 -rotate-90 text-accent sm:right-4 sm:size-13"
    >
      <circle cx="30" cy="30" r="24" fill="none" strokeWidth="9" className="stroke-strong" />
      <circle
        cx="30"
        cy="30"
        r="24"
        pathLength={100}
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.7"
        strokeWidth="9"
        strokeDasharray={`${String(percent)} 100`}
      />
    </svg>
  );
}

/** A half dial from 0 to 100, filled up to the value; `tone`: its colour. */
export function DialArt({ value, tone }: Readonly<{ value: number; tone: string }>): JSX.Element {
  const arc = 'M6 34 A26 26 0 0 1 58 34';
  return (
    <svg viewBox="0 0 64 36" className={`absolute top-1/2 right-2 h-5 -translate-y-1/2 sm:right-4 sm:h-11 ${tone}`}>
      <path d={arc} pathLength={100} fill="none" strokeWidth="9" className="stroke-strong" />
      <path
        d={arc}
        pathLength={100}
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.8"
        strokeWidth="9"
        strokeDasharray={`${String(value)} 100`}
      />
    </svg>
  );
}

/** The longs liquidated against the shorts, as two blocks side by side; `percent`: the longs'. */
export function SidesArt({ percent }: Readonly<{ percent: number }>): JSX.Element {
  return (
    <div className="absolute inset-x-0 bottom-0 flex h-1.5 gap-0.5 sm:h-2">
      <span className="bg-linear-to-b from-loss/70 to-loss/40" style={{ width: `${String(percent)}%` }} />
      <span className="flex-1 bg-linear-to-b from-gain/70 to-gain/40" />
    </div>
  );
}
