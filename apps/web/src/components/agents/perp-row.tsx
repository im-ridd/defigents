'use client';

import Link from 'next/link';
import type { JSX, ReactNode } from 'react';
import { agentHref } from '@/lib/agents-view.ts';
import type { PerpPlace } from '@/lib/open-perps.ts';
import { useShowVenue } from '@/lib/perp-choice.ts';
import { VenueLogo } from './look.tsx';

/** A row that opens the wallet's page on its account there: the exchange, two lines, a figure on the right. */
export function PerpRow({
  row,
  title,
  figure,
  children,
}: Readonly<{
  row: PerpPlace;
  title: ReactNode;
  figure: ReactNode;
  children: ReactNode;
}>): JSX.Element {
  const show = useShowVenue();
  return (
    <li>
      <Link
        href={agentHref(row.wallet.id)}
        onClick={() => {
          show(row.venue.slug);
        }}
        className="flex items-center gap-3 py-3 hover:opacity-80"
      >
        <VenueLogo slug={row.venue.slug} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 font-medium text-zinc-100">{title}</span>
          <span className="mt-0.5 block text-xs text-zinc-400 tabular-nums">{children}</span>
        </span>
        <span className="shrink-0 text-right tabular-nums">{figure}</span>
      </Link>
    </li>
  );
}
