'use client';

import type { SwapProvidersResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Alert } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { swapProvider } from '@/lib/swap-comparison.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';

type Provider = SwapProvidersResponse['providers'][number];

function ProviderBox({
  provider,
  busy,
  onChange,
}: Readonly<{ provider: Provider; busy: boolean; onChange: (enabled: boolean) => void }>): JSX.Element {
  const { id, signed, enabled } = provider;
  return (
    <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-zinc-800 px-3 py-2">
      <input
        type="checkbox"
        checked={enabled}
        disabled={busy}
        className="size-4 shrink-0 accent-emerald-500"
        onChange={() => {
          onChange(!enabled);
        }}
      />
      <span className="min-w-0">
        <span className="block font-medium text-zinc-100">{swapProvider(id)}</span>
        <span className="block text-xs text-zinc-500">{signed ? 'Signed by us' : 'Its own address'}</span>
      </span>
    </label>
  );
}

/** For the operator: which services and routes the best is chosen from (ADR 0063). */
export function SwapProviders({ onChosen }: Readonly<{ onChosen: () => void }>): JSX.Element {
  const [open, setOpen] = useState(false);
  const { data, error, reload } = useApiData(api.swapProviders, cacheKey('swap-providers'));
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const choose = async (id: string, enabled: boolean): Promise<void> => {
    setSaving(true);
    setFailure(undefined);
    try {
      // Only turning one on asks for the passkey.
      await withReauth(() => api.chooseSwapProvider(id, enabled));
      await reload();
      onChosen();
    } catch (problem) {
      setFailure(problem);
    } finally {
      setSaving(false);
    }
  };
  const providers = data?.providers ?? [];
  const on = providers.filter((p) => p.enabled).length;
  const trouble = failure ?? error;
  return (
    <div className="space-y-3 text-sm">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        className="text-emerald-300 hover:text-emerald-200"
      >
        {open ? 'Hide providers' : 'Choose providers'}
        {data === undefined ? '' : ` (${String(on)} of ${String(providers.length)} on)`}
      </button>
      {open ? (
        <fieldset className="space-y-2">
          <legend className="sr-only">Providers to choose from</legend>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {providers.map((provider) => (
              <ProviderBox
                key={provider.id}
                provider={provider}
                busy={saving}
                onChange={(enabled) => void choose(provider.id, enabled)}
              />
            ))}
          </div>
          <p className="text-xs text-zinc-500">
            It holds from the next quote on; swaps already open go on. One that fails three times in a row is left out
            by itself for five minutes.
          </p>
        </fieldset>
      ) : null}
      {trouble === undefined ? null : <Alert tone="error">{errorMessage(trouble)}</Alert>}
    </div>
  );
}
