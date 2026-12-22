'use client';

import type { BacktestStrategy } from '@defigents/api-contract';
import type { JSX } from 'react';
import { SELECT } from '@/components/agents/parts.tsx';

export function Select({
  label,
  value,
  options,
  onChange,
}: Readonly<{
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}>): JSX.Element {
  return (
    <label className="block text-sm">
      <span className="font-medium text-zinc-200">{label}</span>
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={SELECT}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A strategy and its version, as a choice in a form. */
export const strategyKey = (s: Pick<BacktestStrategy, 'id' | 'version'>): string => `${s.id}@${String(s.version)}`;
