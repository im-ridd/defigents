import type { JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { venueName } from '@/lib/market.ts';

/** The venues a simulated bot can use, to tick in its form, each with what to know about it. */
export function VenueBoxes({
  legend,
  venues,
  chosen,
  note,
  onChange,
}: Readonly<{
  legend: string;
  venues: readonly { readonly id: string; readonly about: string }[];
  chosen: readonly string[];
  note: string;
  onChange: (venues: string[]) => void;
}>): JSX.Element {
  return (
    <fieldset className="space-y-1.5 text-sm">
      <legend className="font-medium text-ink">{legend}</legend>
      <div className="grid grid-cols-2 gap-2">
        {venues.map(({ id, about }) => {
          const checked = chosen.includes(id);
          return (
            <label
              key={id}
              className={cn(
                'flex cursor-pointer items-center gap-2.5 rounded-xl border bg-panel p-3',
                checked ? 'border-accent' : 'border-edge',
              )}
            >
              <input
                type="checkbox"
                checked={checked}
                className="size-4 shrink-0 accent-accent"
                onChange={() => {
                  onChange(checked ? chosen.filter((v) => v !== id) : [...chosen, id]);
                }}
              />
              <span className="min-w-0">
                <span className="block font-medium text-ink">{venueName(id)}</span>
                <span className="block text-xs text-mute">{about}</span>
              </span>
            </label>
          );
        })}
      </div>
      <p className="text-xs text-mute">{note}</p>
    </fieldset>
  );
}
