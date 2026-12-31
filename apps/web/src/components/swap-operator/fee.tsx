'use client';

import type { SwapFeeResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Section, TextButton } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatPercent } from '@/lib/format.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { PercentForm } from './percent-form.tsx';

const percentOf = (bps: number): string => String(bps / 100);

function Chosen({ fee }: Readonly<{ fee: SwapFeeResponse }>): JSX.Element {
  return (
    <>
      <p className="text-2xl font-medium tracking-tight text-ink tabular-nums">
        {formatPercent(percentOf(fee.keepBps))}
      </p>
      <p className="mt-1 text-sm text-sub">Not taken yet: swaps are opened without any fee.</p>
    </>
  );
}

/** What we keep of each swap (ADR 0056, section 7). */
export function SwapFee(): JSX.Element {
  const fee = useApiData(api.depositSwapFee, cacheKey('deposit-swap-fee'));
  const [editing, setEditing] = useState(false);
  const { data } = fee;
  const close = (): void => {
    setEditing(false);
  };
  return (
    <Section
      title="Our fee"
      actions={
        data && !editing ? (
          <TextButton
            onClick={() => {
              setEditing(true);
            }}
          >
            Change
          </TextButton>
        ) : null
      }
    >
      <RefreshError requests={[fee]} />
      {data && editing ? (
        <PercentForm
          label="What we keep of each swap, in %"
          hint={`From 0 to ${percentOf(data.maxBps)}, the same on every route.`}
          nowBps={data.keepBps}
          maxBps={data.maxBps}
          choose={api.chooseDepositSwapFee}
          onSaved={() => {
            close();
            void fee.reload();
          }}
          onCancel={close}
        />
      ) : null}
      {data && !editing ? <Chosen fee={data} /> : null}
    </Section>
  );
}
