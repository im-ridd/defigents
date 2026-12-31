'use client';

import type { DepositSwapCoinView } from '@defigents/api-contract';
import { useId, useMemo, type JSX } from 'react';
import { cn } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import type { OwnWallet } from '@/lib/own-wallets.ts';
import { cacheKey, useApiDataList } from '@/lib/use-api-data.ts';
import { useDebounced } from '@/lib/use-debounced.ts';
import { MyWallets } from './my-wallets.tsx';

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

/** An address of the user's for one coin, with the outcome of its check. */
export function AddressField({
  label,
  hint,
  coin,
  value,
  valid,
  wallets,
  owner,
  pickTitle,
  onChange,
}: Readonly<{
  label: string;
  hint?: string | undefined;
  coin: DepositSwapCoinView;
  value: string;
  /** From `useAddressCheck`. */
  valid: boolean | undefined;
  /** The user's own on this network. */
  wallets: readonly OwnWallet[];
  /** What the user calls the wallet of the address typed, when it is theirs. */
  owner: string | undefined;
  pickTitle: string;
  onChange: (value: string) => void;
}>): JSX.Element {
  const id = useId();
  const wrong = valid === false;
  const note = wrong ? `This is not a valid ${coin.network} address.` : hint;
  return (
    <div className="text-sm">
      <label htmlFor={id} className="font-medium text-ink">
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
            'block w-full rounded-lg border bg-page py-2.5 pl-3 text-ink placeholder:text-mute focus:outline-none',
            wallets.length === 0 ? 'pr-9' : 'pr-32',
            wrong ? 'border-loss/60' : 'border-edge focus:border-accent',
          )}
        />
        {valid === true ? (
          <span
            role="img"
            aria-label="Valid"
            className={cn(
              'absolute top-1/2 -translate-y-1/2 text-accent',
              wallets.length === 0 ? 'right-3' : 'right-25',
            )}
          >
            ✓
          </span>
        ) : null}
        {wallets.length === 0 ? null : (
          <MyWallets title={pickTitle} about={label} wallets={wallets} value={value.trim()} onPick={onChange} />
        )}
      </div>
      {owner === undefined || wrong ? null : <p className="mt-1 text-xs text-ink">{owner}, your wallet</p>}
      {note === undefined ? null : (
        <p id={`${id}-hint`} role="status" className={cn('mt-1 text-xs', wrong ? 'text-loss' : 'text-mute')}>
          {note}
        </p>
      )}
    </div>
  );
}
