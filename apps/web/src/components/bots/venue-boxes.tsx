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
      <legend className="font-medium text-zinc-200">{legend}</legend>
      <div className="grid grid-cols-2 gap-2">
        {venues.map(({ id, about }) => {
          const checked = chosen.includes(id);
          return (
            <label
              key={id}
              className={cn(
                'flex cursor-pointer items-center gap-2.5 rounded-xl border bg-zinc-900/60 p-3',
                checked ? 'border-emerald-400' : 'border-zinc-700',
              )}
            >
              <input
                type="checkbox"
                checked={checked}
                className="size-4 shrink-0 accent-emerald-500"
                onChange={() => {
                  onChange(checked ? chosen.filter((v) => v !== id) : [...chosen, id]);
                }}
              />
              <span className="min-w-0">
                <span className="block font-medium text-zinc-100">{venueName(id)}</span>
                <span className="block text-xs text-zinc-500">{about}</span>
              </span>
            </label>
          );
        })}
      </div>
      <p className="text-xs text-zinc-500">{note}</p>
    </fieldset>
  );
}
