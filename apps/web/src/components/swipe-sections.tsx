'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type RefObject,
} from 'react';
import { cn } from '@/components/ui.tsx';
import { holdPage } from '@/lib/hold-page.ts';
import { useSteadyHeight } from '@/lib/use-steady-height.ts';
import { useSwipe } from '@/lib/use-swipe.ts';
import { SectionShown } from './section-shown.ts';

/** Height of the sticky header, published by the app shell. */
function headerHeight(): number {
  return Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-header-h')) || 0;
}

const LINE_MOVE = 'transform 220ms ease-out, width 220ms ease-out';

/**
 * Where the line under the tabs goes for `at`, a position between tabs (1.4: 40% of the way from
 * the second tab to the third): it slides there, or follows the finger without delay.
 */
function placeLine(row: HTMLElement, line: HTMLElement, at: number, animate: boolean): void {
  const tabs = row.querySelectorAll<HTMLElement>('[role="tab"]');
  const last = tabs.length - 1;
  if (last < 0) return;
  const clamped = Math.min(Math.max(at, 0), last);
  const from = tabs[Math.floor(clamped)];
  const to = tabs[Math.min(Math.floor(clamped) + 1, last)];
  if (!from || !to) return;
  const share = clamped - Math.floor(clamped);
  line.style.transition = animate ? LINE_MOVE : 'none';
  line.style.width = `${String(from.offsetWidth + (to.offsetWidth - from.offsetWidth) * share)}px`;
  line.style.transform = `translateX(${String(from.offsetLeft + (to.offsetLeft - from.offsetLeft) * share)}px)`;
}

/**
 * The row of tabs, with one line under the selected tab that slides to the next one: during a
 * swipe it follows the finger, so the tabs move with the content instead of jumping at the end.
 */
function SectionTabs<T extends string>({
  label,
  options,
  value,
  onChange,
  dragRef,
}: Readonly<{
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** Set here: moves the line by a share of a swipe (negative: toward the next tab), 0 to settle. */
  dragRef: RefObject<((share: number) => void) | null>;
}>): JSX.Element {
  const row = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);
  const index = options.findIndex((o) => o.value === value);
  const place = useCallback((at: number, animate: boolean) => {
    if (row.current && line.current) placeLine(row.current, line.current, at, animate);
  }, []);
  useLayoutEffect(() => {
    // The first time without sliding in from the left edge.
    place(index, placed.current);
    placed.current = true;
    // On phones the row scrolls sideways: the selected tab glides to the middle.
    const element = row.current;
    const tab = element?.querySelectorAll<HTMLElement>('[role="tab"]')[index];
    if (element && tab) {
      element.scrollTo({ left: tab.offsetLeft - (element.clientWidth - tab.offsetWidth) / 2, behavior: 'smooth' });
    }
  }, [index, place]);
  useLayoutEffect(() => {
    dragRef.current = (share) => {
      place(index - share, share === 0);
    };
  }, [dragRef, index, place]);
  useEffect(() => {
    // Fonts and widths change: the line keeps under its tab.
    const element = row.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(() => {
      place(index, false);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [index, place]);
  return (
    // The base line is an inset shadow, not a border the line overlaps with a negative margin: that
    // pixel of overflow gave the row a vertical scrollbar. Sideways scrolling on phones, without a bar.
    <div
      ref={row}
      role="tablist"
      aria-label={label}
      className="relative flex gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--color-line)] [scrollbar-width:none]"
    >
      {options.map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              onChange(o.value);
            }}
            className={cn(
              'shrink-0 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
              active ? 'text-ink' : 'text-sub hover:text-ink',
            )}
          >
            {o.label}
          </button>
        );
      })}
      <span ref={line} aria-hidden className="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-accent" />
    </div>
  );
}

/** The same row of tabs over a list it filters: nothing to swipe, the page is the same. */
export function FilterTabs<T extends string>(
  props: Readonly<{
    label: string;
    options: readonly { value: T; label: string }[];
    value: T;
    onChange: (value: T) => void;
  }>,
): JSX.Element {
  const still = useRef<((share: number) => void) | null>(null);
  return <SectionTabs {...props} dragRef={still} />;
}

/**
 * Sections of a page behind tabs that stick under the header while the page scrolls, so the
 * section in view is always named; beside the side menu, which holds the same tabs, the row is not
 * there. On phones a sideways swipe moves to the next or previous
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
  const { dragTabs, swipe } = useTabSwipe(options, value, onChange);
  const steady = useSteadyHeight();
  useEffect(() => {
    // Tabs stuck under the header: the new section starts from its top, right under them.
    const element = anchor.current;
    if (element && element.getBoundingClientRect().top < headerHeight()) element.scrollIntoView();
  }, [value]);
  return (
    <>
      <div ref={anchor} aria-hidden className="scroll-mt-[var(--app-header-h,0px)]" />
      <div className="sticky top-[var(--app-header-h,0px)] z-[5] -mx-4 bg-page/95 px-4 backdrop-blur nav:hidden">
        <SectionTabs label={label} options={options} value={value} onChange={onChange} dragRef={dragTabs} />
      </div>
      {/* Cut at the edges of the page, not of its text: a chart can fill the width of a phone. With a side
          column the page itself cuts, at the window's edge. */}
      <div className="-mx-4 overflow-x-clip px-4 nav:-mx-6 nav:px-6 lg:overflow-x-visible">
        <div ref={swipe}>
          <div ref={steady}>{children}</div>
        </div>
      </div>
    </>
  );
}

/** The swipe between tabs, and the hook the tab row's line follows it by. */
function useTabSwipe<T extends string>(
  options: readonly { value: T; label: string }[],
  value: T,
  onChange: (value: T) => void,
): {
  dragTabs: RefObject<((share: number) => void) | null>;
  swipe: (element: HTMLElement | null) => (() => void) | undefined;
} {
  const dragTabs = useRef<((share: number) => void) | null>(null);
  const index = options.findIndex((o) => o.value === value);
  const swipe = useSwipe(
    (step) => {
      const next = options[index + step];
      if (!next) return false;
      onChange(next.value);
      return true;
    },
    value,
    (share) => {
      dragTabs.current?.(share);
    },
  );
  return { dragTabs, swipe };
}

/**
 * Tabs inside a card: the same row and the same swipe as `SwipeSections`, without sticking under
 * the header. What comes after them on the page follows the height of the tab shown.
 */
export function SwipeTabs<T extends string>({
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
  const change = (next: T): void => {
    holdPage();
    onChange(next);
  };
  const { dragTabs, swipe } = useTabSwipe(options, value, change);
  return (
    <div>
      <SectionTabs label={label} options={options} value={value} onChange={change} dragRef={dragTabs} />
      <div className="overflow-x-clip">
        <div ref={swipe} className="pt-3">
          {children}
        </div>
      </div>
    </div>
  );
}

/** Wait before preparing the next hidden section, so the shown one loads first. */
const WARM_DELAY_MS = 1200;

/**
 * The sections to keep mounted: the ones opened so far, plus, one at a time while the page is
 * idle, the others (`warm`). A page that keeps them mounted (hidden when not shown) switches at
 * once, instead of building the section and reading its data when the finger lifts.
 */
export function useVisited<T>(value: T, warm: readonly T[] = []): ReadonlySet<T> {
  const [visited, setVisited] = useState<ReadonlySet<T>>(() => new Set([value]));
  const pending = warm.find((w) => !visited.has(w));
  useEffect(() => {
    if (pending === undefined) return undefined;
    const add = (): void => {
      setVisited((now) => new Set(now).add(pending));
    };
    // After a pause, then when the browser has nothing else to do.
    let idle: number | undefined;
    const timer = window.setTimeout(() => {
      idle =
        typeof window.requestIdleCallback === 'function'
          ? window.requestIdleCallback(add, { timeout: WARM_DELAY_MS })
          : undefined;
      if (idle === undefined) add();
    }, WARM_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, [pending]);
  if (!visited.has(value)) {
    const next = new Set(visited).add(value);
    setVisited(next);
    return next;
  }
  return visited;
}

/** A section kept mounted once opened: hidden while another one shows, absent before its first visit. */
export function KeptSection({
  shown,
  visited,
  children,
}: Readonly<{ shown: boolean; visited: boolean; children: ReactNode }>): JSX.Element | null {
  if (!visited) return null;
  return (
    <div hidden={!shown}>
      <SectionShown value={shown}>{children}</SectionShown>
    </div>
  );
}
