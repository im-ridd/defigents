'use client';

import type { ArchAccountResponse, ArchChain } from '@defigents/api-contract';
import type { JSX } from 'react';
import { Field } from '@/components/ui.tsx';
import { ARCH_CHAIN_NAMES } from '@/lib/venues.ts';
import { SELECT } from './parts.tsx';

/** The network USDC comes from, or goes to. */
export function NetworkSelect({
  networks,
  value,
  onChange,
}: Readonly<{
  networks: ArchAccountResponse['networks'];
  value: ArchChain;
  onChange: (chain: ArchChain) => void;
}>): JSX.Element {
  return (
    <label className="block text-sm">
      <span className="font-medium text-zinc-200">Network</span>
      <select
        value={value}
        onChange={(event) => {
          const picked = networks.find((n) => n.chain === event.target.value);
          if (picked) onChange(picked.chain);
        }}
        className={SELECT}
      >
        {networks.map(({ chain }) => (
          <option key={chain} value={chain}>
            {ARCH_CHAIN_NAMES[chain]}
          </option>
        ))}
      </select>
    </label>
  );
}

/** An amount of USDC, with a button for all of it. */
export function UsdcAmount({
  typed,
  most,
  hint,
  onChange,
}: Readonly<{
  typed: string;
  /** All that can move, as a decimal; null while it is not known. */
  most: string | null;
  hint: string;
  onChange: (typed: string) => void;
}>): JSX.Element {
  return (
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <Field
          label="Amount (USDC)"
          inputMode="decimal"
          autoComplete="off"
          value={typed}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          hint={hint}
        />
      </div>
      <button
        type="button"
        disabled={most === null || Number(most) <= 0}
        onClick={() => {
          if (most !== null) onChange(most);
        }}
        className="mt-7 shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-zinc-100 transition hover:bg-white/15 disabled:opacity-40"
      >
        Max
      </button>
    </div>
  );
}
