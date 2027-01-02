'use client';

import type { OwnSwapPhraseResponse, OwnSwapsResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { ConfirmWords, ShowPhrase } from '@/components/agents/create-wallet.tsx';
import { AddressLine } from '@/components/agents/parts.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, cn, Empty, Facts, Section } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import {
  gasAddresses,
  gasText,
  keptLines,
  limitLines,
  ownSwapsText,
  refillOf,
  type KeptLine,
  type Refill,
} from '@/lib/own-swaps.ts';
import { withReauth } from '@/lib/passkeys.ts';
import { reloadAllData } from '@/lib/use-api-data.ts';
import { useCall } from '@/lib/use-call.ts';
import { RefillGasSheet } from './refill-gas.tsx';

/** The phrase shown once, then two of its words typed back. It lives only here, and goes with the sheet. */
function PhraseSheet({
  created,
  onConfirmed,
  onClose,
}: Readonly<{ created: OwnSwapPhraseResponse; onConfirmed: () => void; onClose: () => void }>): JSX.Element {
  const [saved, setSaved] = useState(false);
  return (
    <Sheet open onClose={onClose} title={saved ? 'Confirm two words' : 'The phrase of the swap addresses'}>
      {saved ? (
        <ConfirmWords
          positions={created.confirmPositions}
          confirm={(answers) => withReauth(() => api.confirmOwnSwapPhrase({ answers }))}
          onConfirmed={onConfirmed}
        />
      ) : (
        <ShowPhrase
          phrase={created.phrase}
          name="Swap addresses"
          backs="every deposit address of Swap and of the wallet that pays their gas"
          note="Nothing can be swapped here until you confirm it. If you close this, you start again with a new phrase."
          onNext={() => {
            setSaved(true);
          }}
        />
      )}
    </Sheet>
  );
}

type Reload = Readonly<{ reload: () => Promise<void> }>;

/** Whether swaps can be opened, and what changes it: the phrase, pausing, going on again. */
function Standing({ state, reload }: Reload & Pick<OwnSwapsResponse, 'state'>): JSX.Element {
  const [created, setCreated] = useState<OwnSwapPhraseResponse | null>(null);
  const { busy, error, run } = useCall();
  const { line, good, needsPhrase } = ownSwapsText(state);
  // Only going on again asks for the passkey.
  const pause = (paused: boolean): void => {
    run(async () => {
      await withReauth(() => api.pauseOwnSwaps(paused));
      await reload();
    });
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p role="status" className={cn('min-w-0 text-sm', good ? 'text-gain' : 'text-warn')}>
          {line}
        </p>
        {needsPhrase ? (
          <Button
            busy={busy}
            onClick={() => {
              run(async () => {
                setCreated(await withReauth(api.createOwnSwapPhrase));
              });
            }}
          >
            Make the recovery phrase
          </Button>
        ) : null}
        {state === 'ready' ? (
          <Button
            variant="secondary"
            busy={busy}
            onClick={() => {
              pause(true);
            }}
          >
            Pause
          </Button>
        ) : null}
        {state === 'paused' ? (
          <Button
            busy={busy}
            onClick={() => {
              pause(false);
            }}
          >
            Resume
          </Button>
        ) : null}
      </div>
      {error === null ? null : <Alert tone="error">{error}</Alert>}
      {created === null ? null : (
        <PhraseSheet
          created={created}
          onConfirmed={() => {
            setCreated(null);
            void reload();
          }}
          onClose={() => {
            setCreated(null);
            void reload();
          }}
        />
      )}
    </div>
  );
}

const PART = 'min-w-0';
const PART_TITLE = 'mb-1 text-sm font-medium text-ink';

/** The gas on each network, and where to send more. */
function Gas({ gas }: Readonly<Pick<OwnSwapsResponse, 'gas'>>): JSX.Element | null {
  if (gas.length === 0) return null;
  return (
    <div className={PART}>
      <h3 className={PART_TITLE}>Gas wallet</h3>
      <Facts
        rows={gas.map((held) => ({
          label: held.network,
          value: gasText(held),
          className: held.balance === '0' ? 'text-warn' : 'text-ink',
        }))}
      />
      <div className="mt-2 space-y-3">
        {gasAddresses(gas).map(({ address, networks }) => (
          <div key={address}>
            <p className="mb-1 text-xs text-mute">To add gas on {networks}</p>
            <AddressLine label="Send to" address={address} />
          </div>
        ))}
      </div>
    </div>
  );
}

function Limits({ limits }: Readonly<{ limits: NonNullable<OwnSwapsResponse['limits']> }>): JSX.Element {
  return (
    <div className={PART}>
      <h3 className={PART_TITLE}>Limits of the signer</h3>
      <Facts rows={limitLines(limits)} />
    </div>
  );
}

function KeptCoin({
  line: { label, gas, fee, swaps, held },
  refill,
  onRefill,
}: Readonly<{ line: KeptLine; refill: Refill | null; onRefill: (refill: Refill) => void }>): JSX.Element {
  return (
    <li className="flex items-center justify-between gap-4 py-3 text-sm">
      <div className="min-w-0">
        <p className="text-ink tabular-nums">
          {[gas, fee === null ? null : `${fee} of our fee`].filter((part) => part !== null).join(' + ')}
        </p>
        <p className="text-xs text-sub">{[label, swaps, held].filter((part) => part !== null).join(' · ')}</p>
      </div>
      {refill === null ? null : (
        <Button
          variant="secondary"
          className="shrink-0"
          onClick={() => {
            onRefill(refill);
          }}
        >
          Turn into {refill.into.symbol}
        </Button>
      )}
    </li>
  );
}

/** What the users gave back of the gas we put forward (plan S-3e-2), and the way to turn it into gas again. */
function GasBack({ data }: Readonly<{ data: OwnSwapsResponse }>): JSX.Element {
  const [chosen, setChosen] = useState<Refill | null>(null);
  const [started, setStarted] = useState(false);
  const lines = keptLines(data.kept);
  const refills = new Map(data.kept.map((coin) => [coin.asset, refillOf(coin, data)]));
  const close = (): void => {
    setChosen(null);
  };
  return (
    <div>
      <h3 className={PART_TITLE}>Gas paid back by the swaps</h3>
      {lines.length === 0 ? <Empty>Nothing yet.</Empty> : null}
      <ul className="divide-y divide-line">
        {lines.map((line) => (
          <KeptCoin key={line.asset} line={line} refill={refills.get(line.asset) ?? null} onRefill={setChosen} />
        ))}
      </ul>
      {started ? (
        <Alert>
          Started: follow it in{' '}
          <Link href="/swap" className="underline underline-offset-2">
            Your swaps
          </Link>
          .
        </Alert>
      ) : null}
      {chosen === null ? null : (
        <RefillGasSheet
          refill={chosen}
          limits={data.limits}
          onStarted={() => {
            close();
            setStarted(true);
            void reloadAllData();
          }}
          onClose={close}
        />
      )}
    </div>
  );
}

/** The swaps we sign, with their phrase, their gas and their limits (ADR 0063). */
export function OwnSwaps({ data, reload }: Reload & Readonly<{ data: OwnSwapsResponse }>): JSX.Element {
  return (
    <Section title="Swaps signed by us">
      <div className="space-y-7">
        <Standing state={data.state} reload={reload} />
        <div className="grid grid-cols-1 gap-x-10 gap-y-7 @2xl:grid-cols-2">
          <Gas gas={data.gas} />
          {data.limits === null ? null : <Limits limits={data.limits} />}
        </div>
        <GasBack data={data} />
      </div>
    </Section>
  );
}
