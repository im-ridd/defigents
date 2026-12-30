import type { JSX, ReactNode } from 'react';
import { Toggle } from '@/components/ui.tsx';

export type ChartKind = 'line' | 'candles';

/** Outline icons of the kinds of chart, 20×20, drawn with the text colour. */
function KindIcon({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <svg
      aria-hidden
      viewBox="0 0 20 20"
      className="mx-auto size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

const KINDS: readonly { value: ChartKind; label: string; icon: ReactNode }[] = [
  {
    value: 'line',
    label: 'Line',
    icon: (
      <KindIcon>
        <path d="M2.5 14.5l4.5-5 3.5 3 7-8" />
      </KindIcon>
    ),
  },
  {
    value: 'candles',
    label: 'Candles',
    icon: (
      <KindIcon>
        <path d="M6 2.5v3M6 13v4.5M14 2.5V7M14 14.5v3" />
        <rect x="3.75" y="5.5" width="4.5" height="7.5" rx="0.75" />
        <rect x="11.75" y="7" width="4.5" height="7.5" rx="0.75" fill="currentColor" />
      </KindIcon>
    ),
  },
];

/** A line or candles: next to the period, under the chart they both change. */
export function ChartKindToggle({
  value,
  onChange,
}: Readonly<{ value: ChartKind; onChange: (kind: ChartKind) => void }>): JSX.Element {
  return <Toggle label="Chart" options={KINDS} value={value} onChange={onChange} className="shrink-0" />;
}
