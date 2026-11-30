'use client';

import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode, type RefObject } from 'react';
import { cn } from './ui.tsx';

/** Closes a popover on a click outside of it or on Escape. */
function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) close();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [ref, open, close]);
}

export type PopoverProps = Readonly<{
  /** Content of the trigger button. */
  trigger: ReactNode;
  /** Accessible name of the trigger. */
  label: string;
  /** Panel content; `close` lets an item close the panel after acting. */
  children: (close: () => void) => ReactNode;
  /** Called when the panel opens (lazy loading). */
  onOpen?: () => void;
  panelClassName?: string;
}>;

/** Button with a panel anchored under it, right-aligned (header menus). */
export function Popover({ trigger, label, children, onOpen, panelClassName }: PopoverProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setOpen(false);
  }, []);
  useDismiss(ref, open, close);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
        className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-100 hover:border-zinc-700 focus-visible:outline-2 focus-visible:outline-emerald-400"
      >
        {trigger}
        <span aria-hidden className={cn('text-xs text-zinc-500 transition', open ? 'rotate-180' : '')}>
          ▾
        </span>
      </button>
      {open ? (
        <div
          className={cn(
            'absolute right-0 z-20 mt-2 max-w-[calc(100vw-2rem)] rounded-xl border border-zinc-800 bg-zinc-950 p-1 shadow-xl',
            panelClassName,
          )}
        >
          {children(close)}
        </div>
      ) : null}
    </div>
  );
}
