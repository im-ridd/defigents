'use client';

import type { VenuePositionView } from '@defigents/api-contract';
import type { JSX, ReactNode } from 'react';
import { ListTableRow } from '@/components/list-table.tsx';
import { Badge } from '@/components/ui.tsx';
import { agentHref } from '@/lib/agents-view.ts';
import type { PerpPlace } from '@/lib/open-perps.ts';
import { useShowVenue } from '@/lib/perp-choice.ts';
import { VenueLogo } from './look.tsx';

/** "Long 5x", green, or "Short 5x", red; its leverage only when it is known. */
export function SideBadge({
  side,
  leverage,
}: Readonly<{ side: VenuePositionView['side']; leverage: string | number | null }>): JSX.Element {
  return (
    <Badge tone={side === 'long' ? 'good' : 'bad'}>
      {side === 'long' ? 'Long' : 'Short'}
      {leverage === null ? '' : ` ${String(leverage)}x`}
    </Badge>
  );
}

/**
 * A row about a coin on an exchange, which opens the wallet's page on its account there. The first
 * cell names it, with a `note` for what has no column of its own; the other cells are the children.
 */
export function PerpRow({
  row: { wallet, venue },
  columns,
  coin,
  badge,
  note,
  children,
}: Readonly<{
  row: PerpPlace;
  columns: string;
  coin: string;
  badge: ReactNode;
  note?: ReactNode;
  children: ReactNode;
}>): JSX.Element {
  const show = useShowVenue();
  const where = `${wallet.name} · ${venue.name}`;
  return (
    <ListTableRow
      columns={columns}
      href={agentHref(wallet.id)}
      label={`${coin} · ${where}`}
      onOpen={() => {
        show(venue.slug);
      }}
    >
      <div className="flex min-w-0 items-center gap-3">
        <VenueLogo slug={venue.slug} />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-ink">
            {coin}
            {badge}
          </p>
          <p className="mt-0.5 text-xs text-sub">{where}</p>
          {note}
        </div>
      </div>
      {children}
    </ListTableRow>
  );
}
