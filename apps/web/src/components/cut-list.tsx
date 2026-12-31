import { useState, type JSX, type ReactNode } from 'react';
import { ShowMore } from '@/components/ui.tsx';
import { firstOf } from '@/lib/earn-view.ts';

/** The first rows of a list or of a table, the rest on request. */
export function Cut<T>({
  items,
  count,
  what,
  children,
}: Readonly<{
  items: readonly T[];
  /** Rows shown before "Show more". */
  count: number;
  /** What the hidden rows are ("pools"). */
  what?: string;
  children: (shown: readonly T[]) => ReactNode;
}>): JSX.Element {
  const [all, setAll] = useState(false);
  const { shown, hidden } = firstOf(items, count, all);
  return (
    <>
      {children(shown)}
      <ShowMore
        hidden={hidden}
        open={all}
        onToggle={() => {
          setAll(!all);
        }}
        {...(what === undefined ? {} : { what })}
      />
    </>
  );
}

const SIDE_ROWS = 6;

/** A list at the side of a page, cut to its first rows. */
export function CutList<T>({
  items,
  render,
}: Readonly<{ items: readonly T[]; render: (item: T) => ReactNode }>): JSX.Element {
  return (
    <Cut items={items} count={SIDE_ROWS}>
      {(shown) => <ul className="divide-y divide-line text-sm">{shown.map(render)}</ul>}
    </Cut>
  );
}
