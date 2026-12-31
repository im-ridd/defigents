'use client';

import Link from 'next/link';
import { useState, type JSX, type ReactNode } from 'react';
import { cn } from '@/components/ui.tsx';

/**
 * A table where there is room for its columns, a list where there is not. The room is the table's own,
 * not the window's: next to a side column it folds sooner. `columns` are the grid's columns, given from
 * the width that holds them (`@xl:grid-cols-[...]`); a cell for the wide version only says so itself
 * (`hidden @xl:block`), as its title does.
 */
const CELLS = 'grid items-center gap-x-3 gap-y-2 py-3 text-sm';
const ROW = `${CELLS} grid-cols-[minmax(0,1fr)_auto]`;
/** A little wider than its text, so that the words do not touch the edge of the shade. */
const SHADE =
  'relative isolate before:absolute before:-inset-x-2 before:inset-y-0 before:-z-10 before:rounded-lg hover:before:bg-raised';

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
    <li className={cn(SHADE, ROW, columns)}>
      <Link href={href} aria-label={label} onClick={() => onOpen?.()} className="absolute inset-0" />
      {children}
    </li>
  );
}

/** One row that opens a panel over the page. */
export function ListTableButton({
  columns,
  label,
  onOpen,
  children,
}: Readonly<{ columns: string; label: string; onOpen: () => void; children: ReactNode }>): JSX.Element {
  return (
    <li className={cn(SHADE, ROW, columns)}>
      <button type="button" aria-label={label} onClick={onOpen} className="absolute inset-0 rounded-lg" />
      {children}
    </li>
  );
}

/** One row that opens nothing: what can be done to it are buttons among its cells. */
export function ListTableItem({ columns, children }: Readonly<{ columns: string; children: ReactNode }>): JSX.Element {
  return <li className={cn(ROW, columns)}>{children}</li>;
}

/** One row that opens in place: the rest of what there is to know, under it. */
export function ListTableFold({
  columns,
  label,
  details,
  children,
}: Readonly<{
  /** Ending with a column of 0.75rem for the arrow. */
  columns: string;
  label: string;
  details: ReactNode;
  children: ReactNode;
}>): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <div className={cn(SHADE, CELLS, 'grid-cols-[minmax(0,1fr)_auto_0.75rem]', columns)}>
        <button
          type="button"
          aria-label={label}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
          className="absolute inset-0 rounded-lg"
        />
        {children}
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          className={cn('size-3 text-mute transition', open && 'rotate-180')}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="m4 6 4 4 4-4" />
        </svg>
      </div>
      {open ? <div className="mb-4 rounded-xl bg-raised p-4 text-sm">{details}</div> : null}
    </li>
  );
}
