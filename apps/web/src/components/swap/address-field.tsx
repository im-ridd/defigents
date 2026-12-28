'use client';

import type { DepositSwapCoinView } from '@defigents/api-contract';
import { useId, useMemo, type JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { cacheKey, useApiDataList } from '@/lib/use-api-data.ts';
import { useDebounced } from '@/lib/use-debounced.ts';

const PAUSE_MS = 400;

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
  hint: string;
  coin: DepositSwapCoinView;
  value: string;
  /** From `useAddressCheck`. */
  valid: boolean | undefined;
  onChange: (value: string) => void;
}>): JSX.Element {
  const id = useId();
  const wrong = valid === false;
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
          maxLength={120}
          aria-invalid={wrong}
          aria-describedby={`${id}-hint`}
          className={cn(
            'block w-full rounded-lg border bg-zinc-950 py-2 pr-9 pl-3 text-zinc-100 placeholder:text-zinc-600 focus:outline-none',
            wrong ? 'border-red-500/60' : 'border-zinc-700 focus:border-emerald-400',
          )}
        />
        {valid === true ? (
          <span role="img" aria-label="Valid" className="absolute top-1/2 right-3 -translate-y-1/2 text-emerald-400">
            ✓
          </span>
        ) : null}
      </div>
      <p id={`${id}-hint`} className={cn('mt-1 text-xs', wrong ? 'text-red-300' : 'text-zinc-500')}>
        {wrong ? `This is not a valid ${coin.network} address.` : hint}
      </p>
    </div>
  );
}
