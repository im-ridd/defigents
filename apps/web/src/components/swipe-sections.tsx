'use client';

import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { Tabs } from '@/components/ui.tsx';
import { useSwipe, type SwipeStep } from '@/lib/use-swipe.ts';

/**
 * The slide of a section coming in: from the right when moving forward, from the left going back.
 * Whole class names, so Tailwind finds them in the source.
 */
const SLIDE: Readonly<Record<SwipeStep | 0, string>> = {
  0: '',
  1: 'animate-[slide-in-from-right_220ms_ease-out] motion-reduce:animate-none',
  [-1]: 'animate-[slide-in-from-left_220ms_ease-out] motion-reduce:animate-none',
};

/** Height of the sticky header, published by the app shell. */
function headerHeight(): number {
  return Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-header-h')) || 0;
}

/**
 * Sections of a page behind tabs that stick under the header while the page scrolls, so the
 * section in view is always named. On phones a sideways swipe moves to the next or previous
 * section, the content following the finger.
 */
export function SwipeSections<T extends string>({
  label,
  options,
  value,
  onChange,
  children,
}: Readonly<{
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  children: ReactNode;
}>): JSX.Element {
  const anchor = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const index = options.findIndex((o) => o.value === value);
  // The direction of the last change, whatever made it (a tab, a swipe, a link in the section).
  const [shown, setShown] = useState<{ value: T; direction: SwipeStep | 0 }>({ value, direction: 0 });
  if (shown.value !== value) {
    const before = options.findIndex((o) => o.value === shown.value);
    setShown({ value, direction: index > before ? 1 : -1 });
  }
  const swipe = useSwipe((step) => {
    const next = options[index + step];
    if (!next) return false;
    onChange(next.value);
    return true;
  });
  useEffect(() => {
    // Tabs stuck under the header: the new section starts from its top, right under them.
    const element = anchor.current;
    if (element && element.getBoundingClientRect().top < headerHeight()) element.scrollIntoView();
    // On phones the row of tabs scrolls sideways: the selected one comes into view.
    bar.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [value]);
  return (
    <>
      <div ref={anchor} aria-hidden className="scroll-mt-[var(--app-header-h,0px)]" />
      <div
        ref={bar}
        className="sticky top-[var(--app-header-h,0px)] z-[5] -mx-4 bg-zinc-950/95 px-4 backdrop-blur sm:mx-0 sm:px-0"
      >
        <Tabs label={label} options={options} value={value} onChange={onChange} />
      </div>
      <div className="overflow-x-clip">
        <div ref={swipe}>
          <div key={value} className={SLIDE[shown.direction]}>
            {children}
          </div>
        </div>
      </div>
    </>
  );
}
