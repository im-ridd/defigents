'use client';

import Link from 'next/link';
import type { JSX } from 'react';
import { cn, Empty } from '@/components/ui.tsx';
import { useMoney } from '@/lib/money.tsx';

export interface SplitPart {
  readonly key: string;
  readonly label: string;
  readonly valueUsd: number;
  /** Percent of the whole. */
  readonly share: number;
  /** The colour of its piece and of its square in the list (`bg-part-1`). */
  readonly fill: string;
  readonly href?: string | undefined;
}

const shareText = (share: number): string => `${share.toFixed(1)}%`;

function PartName({ part }: Readonly<{ part: SplitPart }>): JSX.Element {
  if (part.href === undefined) return <span className="min-w-0 flex-1 truncate text-ink">{part.label}</span>;
  return (
    <span className="min-w-0 flex-1 truncate">
      <Link href={part.href} className="text-ink hover:text-accent hover:underline">
        {part.label}
      </Link>
    </span>
  );
}

/** The bar of the pieces, each as wide as its share; the names and the figures are the caller's. */
export function SplitLine({ label, parts }: Readonly<{ label: string; parts: readonly SplitPart[] }>): JSX.Element {
  const money = useMoney();
  const drawn = parts.filter((p) => p.share > 0);
  return (
    <div
      role="img"
      aria-label={[label, ...drawn.map((p) => `${p.label} ${shareText(p.share)}`)].join(', ')}
      className="flex h-3.5 gap-0.5 overflow-hidden rounded bg-strong"
    >
      {drawn.map((part) => (
        <div
          key={part.key}
          title={`${part.label}: ${shareText(part.share)} · ${money.format(String(part.valueUsd))}`}
          className={part.fill}
          style={{ flexBasis: `${String(part.share)}%` }}
        />
      ))}
    </div>
  );
}

/**
 * One whole split into its parts, at a glance: a bar of pieces, and a list that names every part with
 * its share and value (colour is never the only way to tell them apart). `listed` when the list says
 * more than the bar.
 */
export function SplitBar({
  label,
  parts,
  listed = parts,
}: Readonly<{ label: string; parts: readonly SplitPart[]; listed?: readonly SplitPart[] }>): JSX.Element {
  const money = useMoney();
  if (!parts.some((p) => p.share > 0)) return <Empty>Nothing valued yet.</Empty>;
  return (
    <>
      <SplitLine label={label} parts={parts} />
      <ul className="mt-2 text-sm">
        {listed.map((part) => (
          <li key={part.key} className="flex items-center gap-3 py-2">
            <span aria-hidden className={cn('size-2.5 shrink-0 rounded-sm', part.fill)} />
            <PartName part={part} />
            <span className="shrink-0 text-xs tabular-nums text-mute">{shareText(part.share)}</span>
            <span className="min-w-20 shrink-0 text-right tabular-nums text-ink">
              {money.format(String(part.valueUsd))}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
