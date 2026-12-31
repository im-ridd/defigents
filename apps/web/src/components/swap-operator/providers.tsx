'use client';

import type { JSX } from 'react';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Switch } from '@/components/switch.tsx';
import { Alert, Section } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { withReauth } from '@/lib/passkeys.ts';
import { swapProvider } from '@/lib/swap-comparison.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useCall } from '@/lib/use-call.ts';

/** Which services and routes the best is chosen from (ADR 0063), from the next quote on. */
export function SwapProviders(): JSX.Element {
  const asked = useApiData(api.swapProviders, cacheKey('swap-providers'));
  const { busy, error, run } = useCall();
  const providers = asked.data?.providers ?? [];
  const on = providers.filter((p) => p.enabled).length;
  return (
    <Section
      title="Providers"
      actions={
        providers.length === 0 ? null : (
          <span className="text-sm text-sub tabular-nums">
            {on} of {providers.length} on
          </span>
        )
      }
    >
      <RefreshError requests={[asked]} />
      {error === null ? null : <Alert tone="error">{error}</Alert>}
      <div className="@container">
        <div className="divide-y divide-line @xl:grid @xl:grid-cols-2 @xl:gap-x-10 @xl:divide-y-0">
          {providers.map(({ id, signed, enabled }) => (
            <Switch
              key={id}
              label={swapProvider(id)}
              hint={signed ? 'Signed by us' : 'Its own address'}
              checked={enabled}
              disabled={busy}
              onChange={(chosen) => {
                run(async () => {
                  // Only turning one on asks for the passkey.
                  await withReauth(() => api.chooseSwapProvider(id, chosen));
                  await asked.reload();
                });
              }}
            />
          ))}
        </div>
      </div>
    </Section>
  );
}
