'use client';

import type { OwnSwapsResponse, SwapFeeResponse } from '@defigents/api-contract';
import { useState, type JSX, type ReactNode } from 'react';
import { RefreshError } from '@/components/refresh-error.tsx';
import { Alert, Button, Empty, Facts, Field, Section, TextButton } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatPercent } from '@/lib/format.ts';
import { withReauth } from '@/lib/passkeys.ts';
import { FEE_WALLETS, heldLines, receivedLines, type FeeWallet, type HeldLine } from '@/lib/swap-fee.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { useCall } from '@/lib/use-call.ts';
import { PercentForm } from './percent-form.tsx';

const percentOf = (bps: number): string => String(bps / 100);

function Part({ title, children }: Readonly<{ title: string; children: ReactNode }>): JSX.Element {
  return (
    <div>
      <h3 className="mb-1 text-sm font-medium text-ink">{title}</h3>
      {children}
    </div>
  );
}

function WalletForm({
  wallet: { label, hint, fits },
  now,
  starts,
  onSaved,
  onCancel,
}: Readonly<{
  wallet: FeeWallet;
  now: string | null;
  /** Saving it is what starts the fee. */
  starts: boolean;
  onSaved: () => void;
  onCancel: () => void;
}>): JSX.Element {
  const [typed, setTyped] = useState(now ?? '');
  const { busy, error, run } = useCall();
  const address = typed.trim();
  return (
    <form
      className="max-w-md space-y-3 py-2.5"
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
        label={label}
        hint={hint}
        value={typed}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
      {error === null ? null : <Alert tone="error">{error}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" busy={busy} disabled={!fits(address) || address === now}>
          {starts ? 'Save and start charging' : 'Save'}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The operator's wallets, each changed where it is shown. */
function Wallets({ fee, onSaved }: Readonly<{ fee: SwapFeeResponse; onSaved: () => void }>): JSX.Element {
  const [editing, setEditing] = useState<FeeWallet['key'] | null>(null);
  const close = (): void => {
    setEditing(null);
  };
  return (
    <Part title="Goes to">
      <ul className="divide-y divide-line">
        {FEE_WALLETS.map((wallet) => {
          const { key, title, missing } = wallet;
          const address = fee[key];
          if (editing === key) {
            return (
              <li key={key}>
                <WalletForm
                  wallet={wallet}
                  now={address}
                  starts={key === 'account' && address === null}
                  onSaved={() => {
                    close();
                    onSaved();
                  }}
                  onCancel={close}
                />
              </li>
            );
          }
          return (
            <li key={key} className="py-2.5 text-sm">
              <div className="flex items-baseline justify-between gap-4">
                <span className="text-sub">{title}</span>
                <TextButton
                  className="shrink-0"
                  onClick={() => {
                    setEditing(key);
                  }}
                >
                  {address === null ? 'Choose' : 'Change'}
                </TextButton>
              </div>
              {address === null ? (
                <p className="text-warn">{missing}</p>
              ) : (
                <p className="font-mono text-xs break-all text-ink">{address}</p>
              )}
            </li>
          );
        })}
      </ul>
    </Part>
  );
}

function HeldValue({ line: { amounts, withdrawUrl } }: Readonly<{ line: HeldLine }>): JSX.Element {
  return (
    <>
      {amounts.map((amount) => (
        <span key={amount} className="block">
          {amount}
        </span>
      ))}
      {withdrawUrl === null ? null : (
        <a href={withdrawUrl} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">
          Withdraw ↗
        </a>
      )}
    </>
  );
}

/** What the services keep until the operator's wallet takes it out. */
function AtServices(): JSX.Element {
  const held = useApiData(api.swapFeesHeld, cacheKey('swap-fees-held'));
  return (
    <Part title="Waiting at the services">
      <RefreshError requests={[held]} />
      {held.data ? (
        <Facts rows={heldLines(held.data).map((line) => ({ label: line.name, value: <HeldValue line={line} /> }))} />
      ) : null}
      {held.data === undefined && held.error === undefined ? <Empty>Loading…</Empty> : null}
    </Part>
  );
}

/** What we keep of each swap, where it goes and where it is now (ADR 0063). */
export function SwapFee({ kept }: Readonly<{ kept: OwnSwapsResponse['kept'] }>): JSX.Element {
  const fee = useApiData(api.depositSwapFee, cacheKey('deposit-swap-fee'));
  const [editing, setEditing] = useState(false);
  const { data } = fee;
  const close = (): void => {
    setEditing(false);
  };
  const received = receivedLines(kept);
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
          hint={`From 0 to ${percentOf(data.maxBps)}, the same on every route. Above 2.5 NEAR Intents drops out, above 8.8 THORChain.`}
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
      {data && !editing ? (
        <div className="space-y-5">
          <p className="text-2xl font-medium tracking-tight text-ink tabular-nums">
            {formatPercent(percentOf(data.keepBps))}
          </p>
          <Wallets
            fee={data}
            onSaved={() => {
              void fee.reload();
            }}
          />
          {received.length === 0 ? null : (
            <Part title="Sent to your wallets">
              <Facts rows={received} />
            </Part>
          )}
          {data.account === null ? null : <AtServices />}
        </div>
      ) : null}
    </Section>
  );
}
