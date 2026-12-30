'use client';

import type { AccountVenueSlug } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { cn } from '@/components/ui.tsx';
import { signedUsd } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { fundedFirst, type PerpSummary } from '@/lib/wallet-value.ts';
import { GLASS, VenueLogo } from './look.tsx';

/** An exchange the wallet has an account on, with that account in one figure and one line. */
export interface PickableVenue {
  readonly slug: AccountVenueSlug;
  readonly name: string;
  readonly summary: PerpSummary;
}

function valueText({ value }: PerpSummary, money: Money): string {
  if (value === undefined) return '…';
  return value === null ? '—' : money.format(String(value));
}

/** An exchange in one line: its logo and name, what goes on there, what the wallet holds. A long name is cut, never the value. */
function VenueLine({ venue, money }: Readonly<{ venue: PickableVenue; money: Money }>): JSX.Element {
  const { text, pnl } = venue.summary;
  return (
    <>
      <VenueLogo slug={venue.slug} />
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-sm font-semibold text-ink">{venue.name}</span>
        <span className="block truncate text-xs text-sub">
          {text}
          {pnl === null ? null : (
            <span className={cn('tabular-nums', pnl < 0 ? 'text-loss' : 'text-gain')}> {signedUsd(pnl)}</span>
          )}
        </span>
      </span>
      <span className="shrink-0 text-sm font-medium text-ink tabular-nums">{valueText(venue.summary, money)}</span>
    </>
  );
}

/**
 * The exchange whose account shows, and the others behind a tap: one line each in a panel, so that
 * neither their number nor their values can outgrow a phone. On a computer only its name, as the title
 * of the account it opens. Nothing to pick with a single one.
 */
export function VenuePicker({
  venues,
  value,
  money,
  onChange,
}: Readonly<{
  venues: readonly PickableVenue[];
  value: AccountVenueSlug;
  money: Money;
  onChange: (venue: AccountVenueSlug) => void;
}>): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const current = venues.find((v) => v.slug === value);
  if (venues.length < 2 || current === undefined) return null;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Change exchange"
        onClick={() => {
          setOpen(true);
        }}
        className={cn(
          GLASS,
          'flex w-full items-center gap-3 px-4 py-3 hover:border-edge focus-visible:outline-2 focus-visible:outline-accent',
          'nav:w-auto nav:border-edge nav:bg-transparent nav:py-1.5 nav:pr-3 nav:pl-2 nav:hover:border-mute',
        )}
      >
        <span className="contents nav:hidden">
          <VenueLine venue={current} money={money} />
        </span>
        <span className="hidden items-center gap-3 text-lg font-semibold text-ink nav:flex">
          <VenueLogo slug={current.slug} />
          {current.name}
        </span>
        <svg viewBox="0 0 16 16" className="size-4 shrink-0 text-sub" aria-hidden="true">
          <path d="M5 6.5 8 3.5l3 3M5 9.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </button>
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title="Exchange"
      >
        <ul className="-mx-2 space-y-1">
          {fundedFirst(venues).map((venue) => (
            <li key={venue.slug}>
              <button
                type="button"
                aria-current={venue.slug === value ? 'true' : undefined}
                onClick={() => {
                  onChange(venue.slug);
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-raised focus-visible:outline-2 focus-visible:outline-accent',
                  venue.slug === value ? 'bg-raised' : '',
                )}
              >
                <VenueLine venue={venue} money={money} />
                <span aria-hidden className={cn('w-4 text-accent', venue.slug === value ? '' : 'invisible')}>
                  ✓
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
