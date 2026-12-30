import type { JSX, ReactNode } from 'react';
import { BackLink } from '@/components/ui.tsx';

/** A page under a tab of Agents: the way back, then what it is about, as wide as the screen. */
export function BackPage({
  href,
  label,
  children,
}: Readonly<{ href: string; label: string; children: ReactNode }>): JSX.Element {
  return (
    <div className="mx-auto max-w-5xl nav:mx-0 nav:max-w-none">
      <BackLink href={href} label={label} />
      <div className="mt-1 space-y-8">{children}</div>
    </div>
  );
}

/** The figures at the top of a page, side by side. */
export function FigureRow({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return <div className="grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-4">{children}</div>;
}
