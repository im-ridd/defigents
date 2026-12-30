import Link from 'next/link';
import type { JSX, ReactNode } from 'react';
import { cn } from '@/components/ui.tsx';

/**
 * A table where there is room for its columns, a list where there is not. The room is the table's own,
 * not the window's: next to a side column it folds sooner. `columns` are the grid's columns, given from
 * the width that holds them (`@xl:grid-cols-[...]`); a cell for the wide version only says so itself
 * (`hidden @xl:block`), as its title does.
 */
const ROW = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-3 text-sm';

const ALIGN = { left: 'text-left', center: 'text-center', right: 'text-right' } as const;

export interface ColumnTitle {
  readonly label: string;
  /** The first column starts on the left; the others end over their figures. */
  readonly align?: keyof typeof ALIGN;
  readonly className?: string;
}

export function ListTable({
  columns,
  head,
  children,
}: Readonly<{
  columns: string;
  head: readonly ColumnTitle[];
  children: ReactNode;
}>): JSX.Element {
  return (
    <div className="@container">
      <div className={cn('hidden items-end gap-3 border-b border-line pb-2 text-xs text-mute @xl:grid', columns)}>
        {head.map((title, index) => (
          <span
            key={title.label}
            className={cn(ALIGN[title.align ?? (index === 0 ? 'left' : 'right')], title.className)}
          >
            {title.label}
          </span>
        ))}
      </div>
      <ul className="divide-y divide-line">{children}</ul>
    </div>
  );
}

/**
 * One row, a link as a whole. A figure in it can be a button of its own, above the link (`relative z-10`):
 * `isolate` keeps that inside the row, under menus and sticky bars.
 */
export function ListTableRow({
  columns,
  href,
  label,
  onOpen,
  children,
}: Readonly<{
  columns: string;
  href: string;
  label: string;
  /** Before its page opens. */
  onOpen?: () => void;
  children: ReactNode;
}>): JSX.Element {
  return (
    <li
      className={cn(
        'relative isolate',
        ROW,
        // A little wider than its text, so that the words do not touch the edge of the shade.
        'before:absolute before:-inset-x-2 before:inset-y-0 before:-z-10 before:rounded-lg hover:before:bg-raised',
        columns,
      )}
    >
      <Link href={href} aria-label={label} onClick={() => onOpen?.()} className="absolute inset-0" />
      {children}
    </li>
  );
}

/** One row that opens nothing: what can be done to it are buttons among its cells. */
export function ListTableItem({ columns, children }: Readonly<{ columns: string; children: ReactNode }>): JSX.Element {
  return <li className={cn(ROW, columns)}>{children}</li>;
}
