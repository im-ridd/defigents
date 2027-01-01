'use client';

import type { SwapFeeResponse } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Alert, Button, Field, Section, TextButton } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatPercent } from '@/lib/format.ts';
import { withReauth } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useCall } from '@/lib/use-call.ts';
import { PercentForm } from './percent-form.tsx';

const percentOf = (bps: number): string => String(bps / 100);

type Editing = 'share' | 'account';

function Chosen({ fee, onEdit }: Readonly<{ fee: SwapFeeResponse; onEdit: (what: Editing) => void }>): JSX.Element {
  const { account, keepBps } = fee;
  return (
    <>
      <p className="text-2xl font-medium tracking-tight text-ink tabular-nums">{formatPercent(percentOf(keepBps))}</p>
      {account === null ? (
        <p className="mt-1 text-sm text-warn">Not charged yet: first choose the wallet it goes to.</p>
      ) : (
        <p className="mt-1 text-sm text-sub">
          Charged on every swap. The services send it to
          <span className="block font-mono text-xs break-all text-ink">{account}</span>
        </p>
      )}
      <TextButton
        onClick={() => {
          onEdit('account');
        }}
      >
        {account === null ? 'Choose the wallet' : 'Change the wallet'}
      </TextButton>
    </>
  );
}

/** Where NEAR Intents and Relay hold our fee: only the keys of this wallet can withdraw it. */
function AccountForm({
  now,
  onSaved,
  onCancel,
}: Readonly<{ now: string | null; onSaved: () => void; onCancel: () => void }>): JSX.Element {
  const [typed, setTyped] = useState(now ?? '');
  const { busy, error, run } = useCall();
  const address = typed.trim();
  return (
    <form
      className="max-w-md space-y-3"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        run(async () => {
          await withReauth(() => api.chooseSwapFeeAccount(address));
          onSaved();
        });
      }}
    >
      <Field
        label="Your Ethereum wallet (0x…)"
        hint="Not an address of an exchange: to collect the fee, this wallet must sign. Swaps through our own addresses pay the gas wallet instead."
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
      {error === null ? null : <Alert tone="error">{error}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" busy={busy} disabled={address === '' || address.toLowerCase() === now}>
          {now === null ? 'Save and start charging' : 'Save'}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** What we keep of each swap, and where it goes (ADR 0063). */
export function SwapFee(): JSX.Element {
  const fee = useApiData(api.depositSwapFee, cacheKey('deposit-swap-fee'));
  const [editing, setEditing] = useState<Editing | null>(null);
  const { data } = fee;
  const close = (): void => {
    setEditing(null);
  };
  const saved = (): void => {
    close();
    void fee.reload();
  };
  return (
    <Section
      title="Our fee"
      actions={
        data && editing === null ? (
          <TextButton
            onClick={() => {
              setEditing('share');
            }}
          >
            Change
          </TextButton>
        ) : null
      }
    >
      <RefreshError requests={[fee]} />
      {data && editing === 'share' ? (
        <PercentForm
          label="What we keep of each swap, in %"
          hint={`From 0 to ${percentOf(data.maxBps)}, the same on every route. Above 2.5 NEAR Intents drops out.`}
          nowBps={data.keepBps}
          maxBps={data.maxBps}
          choose={api.chooseDepositSwapFee}
          onSaved={saved}
          onCancel={close}
        />
      ) : null}
      {data && editing === 'account' ? <AccountForm now={data.account} onSaved={saved} onCancel={close} /> : null}
      {data && editing === null ? <Chosen fee={data} onEdit={setEditing} /> : null}
    </Section>
  );
}
