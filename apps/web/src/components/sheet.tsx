'use client';

import { use, useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react';
import { SectionShown } from './section-shown.ts';
import { Button, cn } from './ui.tsx';

/**
 * A panel over the page: rising from the bottom edge on phones, centred on wider screens. A native
 * modal dialog, so focus stays inside, Escape closes it and the page behind cannot be clicked;
 * a tap on the dimmed backdrop closes it too. The content mounts only while it is open.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
}: Readonly<{ open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }>): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // In a section that got hidden, the panel would stay modal but invisible: every touch on the
  // page would land nowhere. It closes instead.
  const shown = use(SectionShown);
  const visible = open && shown;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (visible && !dialog.open) dialog.showModal();
    if (!visible && dialog.open) dialog.close();
  }, [visible]);
  useEffect(() => {
    if (open && !shown) onClose();
  }, [open, shown, onClose]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        // The dialog itself is only hit on the backdrop: its content fills it.
        if (event.target === event.currentTarget) onClose();
      }}
      className={cn(
        'm-0 mt-auto max-h-[88dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border border-b-0 border-zinc-800 bg-zinc-950 p-0 text-zinc-100',
        'backdrop:bg-black/60 sm:m-auto sm:max-h-[85dvh] sm:max-w-lg sm:rounded-2xl sm:border-b',
        'open:animate-[sheet-in_200ms_ease-out] motion-reduce:open:animate-none',
      )}
    >
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-950/95 px-4 py-3 backdrop-blur">
        <h2 id={titleId} className="flex min-w-0 items-center gap-2 text-base font-semibold">
          {title}
        </h2>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="grid size-8 shrink-0 place-items-center rounded-full text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
        >
          <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      <div className="space-y-5 px-4 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{open ? children : null}</div>
    </dialog>
  );
}

/** A small "i" that opens the explanation of what is next to it, instead of a paragraph under it. */
export function InfoButton({ title, children }: Readonly<{ title: string; children: ReactNode }>): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={`About ${title}`}
        onClick={() => {
          setOpen(true);
        }}
        className="grid size-6 shrink-0 place-items-center rounded-full border border-zinc-700 text-xs font-semibold text-zinc-400 hover:border-zinc-500 hover:text-zinc-100"
      >
        i
      </button>
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title={title}
      >
        <div className="space-y-3 text-sm text-zinc-300">{children}</div>
      </Sheet>
    </>
  );
}

/** A small heading inside a sheet. */
export function SheetSection({ title, children }: Readonly<{ title: string; children: ReactNode }>): JSX.Element {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium tracking-wide text-zinc-400 uppercase">{title}</h3>
      {children}
    </section>
  );
}

/**
 * The filters of a list in a panel, behind one button: it names what is shown (`label`) or just
 * "Filters", and counts the filters changed from their default.
 */
export function FilterButton({
  label = 'Filters',
  active,
  children,
}: Readonly<{ label?: string; active: number; children: ReactNode }>): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        className="px-3 py-1.5"
        onClick={() => {
          setOpen(true);
        }}
      >
        <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden="true">
          <path d="M2 4h12M4.5 8h7M7 12h2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
        {label}
        {active > 0 ? (
          <span className="rounded-full bg-emerald-400/15 px-1.5 text-xs text-emerald-300 tabular-nums">{active}</span>
        ) : null}
      </Button>
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title="Filters"
      >
        <div className="space-y-4 text-sm">{children}</div>
      </Sheet>
    </>
  );
}

/** One group of choices inside a filter panel, with its name above. */
export function FilterGroup({ label, children }: Readonly<{ label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="space-y-1.5">
      <p className="text-zinc-400">{label}</p>
      {children}
    </div>
  );
}
