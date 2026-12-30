'use client';

import { use, useEffect, useId, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { SectionShown } from './section-shown.ts';
import { Button, cn } from './ui.tsx';

type SheetProps = Readonly<{
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** More room on a computer: for long lists, or for a chart with what is decided on it beside. */
  wide?: boolean | 'chart';
  children: ReactNode;
}>;

/**
 * A panel over the page: rising from the bottom edge on phones, centred on wider screens. A native
 * modal dialog, so focus stays inside, Escape closes it and the page behind cannot be clicked;
 * a tap on the dimmed backdrop closes it too.
 *
 * The dialog exists only while it shows, in a portal on the body: never inside a hidden section or
 * a section sliding sideways, and closed before it leaves the page. A modal dialog left open where
 * it cannot be seen would keep the page behind it from taking any tap.
 */
export function Sheet({ open, onClose, title, wide = false, children }: SheetProps): JSX.Element | null {
  // In a section that got hidden, the panel closes.
  const shown = use(SectionShown);
  useEffect(() => {
    if (open && !shown) onClose();
  }, [open, shown, onClose]);
  if (!open || !shown || typeof document === 'undefined') return null;
  return createPortal(
    <SheetDialog onClose={onClose} title={title} wide={wide}>
      {children}
    </SheetDialog>,
    document.body,
  );
}

function SheetDialog({ onClose, title, wide, children }: Omit<SheetProps, 'open'>): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return undefined;
    if (!dialog.open) dialog.showModal();
    return () => {
      // Runs before React takes the element off the page.
      if (dialog.open) dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={(event) => {
        // Closed by the browser (Escape, the back gesture). The event comes a moment later: when the
        // panel showed again meanwhile (the effect running twice in development), it is stale.
        if (!event.currentTarget.open) onClose();
      }}
      onClick={(event) => {
        // The dialog itself is only hit on the backdrop: its content fills it.
        if (event.target === event.currentTarget) onClose();
      }}
      className={cn(
        'm-0 mt-auto max-h-[88dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-2xl border border-b-0 border-line bg-page p-0 text-ink',
        'backdrop:bg-black/60 sm:m-auto sm:max-h-[85dvh] sm:max-w-lg sm:rounded-2xl sm:border-b',
        wide === true && 'lg:max-w-3xl',
        wide === 'chart' && 'lg:max-w-5xl 2xl:max-w-6xl',
        'open:animate-[sheet-in_200ms_ease-out] motion-reduce:open:animate-none',
      )}
    >
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-page/95 px-4 py-3 backdrop-blur">
        <h2 id={titleId} className="flex min-w-0 items-center gap-2 text-base font-semibold">
          {title}
        </h2>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="grid size-8 shrink-0 place-items-center rounded-full text-sub hover:bg-strong hover:text-ink"
        >
          <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      <div className="space-y-5 px-4 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">{children}</div>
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
        className="grid size-6 shrink-0 place-items-center rounded-full border border-edge text-xs font-semibold text-sub hover:border-mute hover:text-ink"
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
        <div className="space-y-3 text-sm text-sub">{children}</div>
      </Sheet>
    </>
  );
}

/** A small heading inside a sheet. */
export function SheetSection({ title, children }: Readonly<{ title: string; children: ReactNode }>): JSX.Element {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium tracking-wide text-sub uppercase">{title}</h3>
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
          <span className="rounded-full bg-accent/15 px-1.5 text-xs text-accent tabular-nums">{active}</span>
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
      <p className="text-sub">{label}</p>
      {children}
    </div>
  );
}
