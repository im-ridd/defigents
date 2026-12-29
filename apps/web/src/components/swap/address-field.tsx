'use client';

import type { DepositSwapCoinView } from '@defigents/api-contract';
import { useId, useMemo, useState, type JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { cacheKey, useApiDataList } from '@/lib/use-api-data.ts';
import { useDebounced } from '@/lib/use-debounced.ts';

const PAUSE_MS = 400;
const MAX_LENGTH = 120;

/** Whether the address can receive the coin on its network; undefined while empty or not checked yet. */
export function useAddressCheck(asset: string, typed: string): boolean | undefined {
  const address = typed.trim();
  const settled = useDebounced(address, PAUSE_MS);
  const requests = useMemo(
    () =>
      settled === ''
        ? []
        : [
            {
              key: cacheKey('deposit-swap-address', asset, settled),
              fetcher: () => api.depositSwapAddress({ asset, address: settled }),
            },
          ],
    [asset, settled],
  );
  const { answers } = useApiDataList(requests);
  return settled === address ? answers[0]?.data?.valid : undefined;
}

/** Fills an empty field from the clipboard; gone where the browser does not allow it. */
function PasteButton({
  label,
  onPaste,
}: Readonly<{ label: string; onPaste: (text: string) => void }>): JSX.Element | null {
  const [refused, setRefused] = useState(false);
  if (refused) return null;
  const paste = async (): Promise<void> => {
    try {
      onPaste((await navigator.clipboard.readText()).trim().slice(0, MAX_LENGTH));
    } catch {
      setRefused(true);
    }
  };
  return (
    <button
      type="button"
      aria-label={`Paste: ${label}`}
      onClick={() => void paste()}
      className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md bg-white/10 px-2 py-1 text-xs font-semibold text-zinc-100 hover:bg-white/15"
    >
      Paste
    </button>
  );
}

/** An address of the user's for one coin, with the outcome of its check. */
export function AddressField({
  label,
  hint,
  coin,
  value,
  valid,
  onChange,
}: Readonly<{
  label: string;
  hint?: string;
  coin: DepositSwapCoinView;
  value: string;
  /** From `useAddressCheck`. */
  valid: boolean | undefined;
  onChange: (value: string) => void;
}>): JSX.Element {
  const id = useId();
  const wrong = valid === false;
  const note = wrong ? `This is not a valid ${coin.network} address.` : hint;
  return (
    <div className="text-sm">
      <label htmlFor={id} className="font-medium text-zinc-200">
        {label}
      </label>
      <div className="relative mt-1.5">
        <input
          id={id}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          placeholder={`${coin.network} address`}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={MAX_LENGTH}
          aria-invalid={wrong}
          aria-describedby={note === undefined ? undefined : `${id}-hint`}
          className={cn(
            'block w-full rounded-lg border bg-zinc-950 py-2.5 pl-3 text-zinc-100 placeholder:text-zinc-600 focus:outline-none',
            value === '' ? 'pr-18' : 'pr-9',
            wrong ? 'border-red-500/60' : 'border-zinc-700 focus:border-emerald-400',
          )}
        />
        {value === '' ? <PasteButton label={label} onPaste={onChange} /> : null}
        {valid === true ? (
          <span role="img" aria-label="Valid" className="absolute top-1/2 right-3 -translate-y-1/2 text-emerald-400">
            ✓
          </span>
        ) : null}
      </div>
      {note === undefined ? null : (
        <p id={`${id}-hint`} className={cn('mt-1 text-xs', wrong ? 'text-red-300' : 'text-zinc-500')}>
          {note}
        </p>
      )}
    </div>
  );
}
