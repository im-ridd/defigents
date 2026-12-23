import type { JSX, ReactNode } from 'react';
import { Toggle } from '@/components/ui.tsx';

/** Every button of the row as wide as the others, tall enough for a finger. */
export const WIDE = 'ring-1 ring-zinc-800 [&>button]:flex-1 [&>button]:py-2';

/** A choice of a form among a few values, all in sight, with what the chosen one means. */
export function Choices<T extends string>({
  label,
  options,
  value,
  note,
  onChange,
}: Readonly<{
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  note?: ReactNode;
  onChange: (value: T) => void;
}>): JSX.Element {
  return (
    <div className="space-y-1.5 text-sm">
      <p className="font-medium text-zinc-200">{label}</p>
      <Toggle label={label} options={options} value={value} onChange={onChange} className={WIDE} />
      {note ? <p className="text-xs text-zinc-500">{note}</p> : null}
    </div>
  );
}
