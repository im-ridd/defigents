import type { JSX } from 'react';

/** One thing on or off: what it is on the left, the switch on the right. The whole row is the switch. */
export function Switch({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: Readonly<{
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}>): JSX.Element {
  return (
    <label className="relative flex cursor-pointer items-center justify-between gap-6 py-3.5 text-sm has-disabled:cursor-wait has-disabled:opacity-60">
      <span className="min-w-0">
        <span className="block font-medium text-ink">{label}</span>
        {hint === undefined ? null : <span className="mt-0.5 block text-xs text-sub">{hint}</span>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className="relative h-6 w-11 shrink-0 rounded-full bg-edge transition peer-checked:bg-gain peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-ink after:transition peer-checked:after:translate-x-5"
      />
    </label>
  );
}
