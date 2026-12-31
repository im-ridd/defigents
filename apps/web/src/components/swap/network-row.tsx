'use client';

import { useCallback, useLayoutEffect, useRef, useState, type JSX, type ReactNode, type RefObject } from 'react';
import { ChainDot } from '@/components/agents/look.tsx';
import { cn } from '@/components/ui.tsx';

function NetworkButton({
  chosen,
  onChoose,
  children,
}: Readonly<{ chosen: boolean; onChoose: () => void; children: ReactNode }>): JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={chosen}
      onClick={onChoose}
      className={cn(
        'flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-sm whitespace-nowrap transition',
        chosen ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line bg-raised text-sub hover:border-edge',
      )}
    >
      {children}
    </button>
  );
}

/** Moves the row with a mouse, which cannot swipe it; the keyboard already walks through the buttons. */
function Arrow({ back, onMove }: Readonly<{ back: boolean; onMove: () => void }>): JSX.Element {
  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-y-0 hidden items-center from-page from-60% to-transparent sm:flex',
        back ? 'left-0 bg-linear-to-r pr-6' : 'right-0 bg-linear-to-l pl-6',
      )}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={back ? 'Previous networks' : 'More networks'}
        onClick={onMove}
        className="pointer-events-auto grid size-8 place-items-center rounded-full border border-edge bg-strong text-ink hover:bg-edge"
      >
        <span aria-hidden>{back ? '‹' : '›'}</span>
      </button>
    </div>
  );
}

/** How much of the visible row one click on an arrow moves. */
const STEP = 0.8;

/** What is out of sight on each side of a row that scrolls sideways, and how to move it. */
function useSideways(): {
  row: RefObject<HTMLDivElement | null>;
  hidden: Readonly<{ before: boolean; after: boolean }>;
  look: () => void;
  move: (direction: 1 | -1) => void;
} {
  const row = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState({ before: false, after: false });
  const look = useCallback(() => {
    const element = row.current;
    if (!element) return;
    const before = element.scrollLeft > 1;
    const after = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
    setHidden((now) => (now.before === before && now.after === after ? now : { before, after }));
  }, []);
  useLayoutEffect(() => {
    const element = row.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(look);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [look]);
  const move = (direction: 1 | -1): void => {
    const element = row.current;
    element?.scrollBy({ left: direction * element.clientWidth * STEP, behavior: 'smooth' });
  };
  return { row, hidden, look, move };
}

/** The networks in one line that scrolls sideways: with a finger, or with the arrows at its ends. */
export function NetworkRow({
  networks,
  chosen,
  onChoose,
}: Readonly<{
  networks: readonly Readonly<{ chain: string; network: string }>[];
  /** Null for all of them. */
  chosen: string | null;
  onChoose: (chain: string | null) => void;
}>): JSX.Element {
  const { row, hidden, look, move } = useSideways();
  return (
    <div className="relative -mx-4 sm:mx-0">
      <div
        ref={row}
        role="group"
        aria-label="Network"
        onScroll={look}
        className="flex gap-2 overflow-x-auto overscroll-x-contain px-4 [scrollbar-width:none] sm:px-0"
      >
        <NetworkButton
          chosen={chosen === null}
          onChoose={() => {
            onChoose(null);
          }}
        >
          All networks
        </NetworkButton>
        {networks.map(({ chain, network }) => (
          <NetworkButton
            key={chain}
            chosen={chosen === chain}
            onChoose={() => {
              onChoose(chain);
            }}
          >
            <ChainDot chainId={chain} name={network} />
            {network}
          </NetworkButton>
        ))}
      </div>
      {hidden.before ? (
        <Arrow
          back
          onMove={() => {
            move(-1);
          }}
        />
      ) : null}
      {hidden.after ? (
        <Arrow
          back={false}
          onMove={() => {
            move(1);
          }}
        />
      ) : null}
    </div>
  );
}
