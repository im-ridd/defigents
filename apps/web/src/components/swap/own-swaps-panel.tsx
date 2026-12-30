'use client';

import type { OwnSwapPhraseResponse, OwnSwapsResponse } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { ConfirmWords, ShowPhrase } from '@/components/agents/create-wallet.tsx';
import { AddressLine } from '@/components/agents/parts.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, cn } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { gasAddresses, gasText, keptLines, limitLines, ownSwapsText, refillOf, type Refill } from '@/lib/own-swaps.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { cacheKey, reloadAllData, useApiData } from '@/lib/use-api-data.ts';
import { DETAILS, Row } from './quote-parts.tsx';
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

function Figures({ gas, limits }: Readonly<Pick<OwnSwapsResponse, 'gas' | 'limits'>>): JSX.Element {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {gas.length === 0 ? null : (
        <div className="space-y-2">
          <dl className={DETAILS}>
            {gas.map((held) => (
              <Row key={held.chain} label={`Gas on ${held.network}`}>
                <span className={cn(held.balance === '0' && 'text-amber-200')}>{gasText(held)}</span>
              </Row>
            ))}
          </dl>
          {gasAddresses(gas).map(({ address, networks }) => (
            <div key={address}>
              <p className="text-xs text-zinc-500">To add gas on {networks}:</p>
              <AddressLine label="Send to" address={address} />
            </div>
          ))}
        </div>
      )}
      {limits === null ? null : (
        <dl className={cn(DETAILS, 'self-start')}>
          {limitLines(limits).map(({ label, value }) => (
            <Row key={label} label={label}>
              {value}
            </Row>
          ))}
        </dl>
      )}
    </div>
  );
}

function RefillButton({
  refill,
  onChoose,
}: Readonly<{ refill: Refill | null; onChoose: (refill: Refill) => void }>): JSX.Element | null {
  if (refill === null) return null;
  return (
    <Button
      variant="secondary"
      className="mt-2"
      onClick={() => {
        onChoose(refill);
      }}
    >
      Turn into {refill.into.symbol}
    </Button>
  );
}

/** What the users gave back of the gas we put forward (plan S-3e-2), and the way to turn it into gas again. */
function GasBack({ data }: Readonly<{ data: OwnSwapsResponse }>): JSX.Element {
  const { kept } = data;
  const [chosen, setChosen] = useState<Refill | null>(null);
  const [started, setStarted] = useState(false);
  const refills = new Map(kept.map((coin) => [coin.asset, refillOf(coin, data)]));
  const close = (): void => {
    setChosen(null);
  };
  return (
    <div className="space-y-2">
      <h4 className="font-medium text-zinc-200">Gas paid back by the swaps</h4>
      <p className="text-xs text-zinc-500">
        {kept.length === 0 ? 'Nothing yet. ' : null}
        When a token is sent, its swap leaves the gas we paid in the gas wallet, in the coin that was sent.
      </p>
      {kept.length === 0 ? null : (
        <dl className={cn(DETAILS, 'lg:w-1/2')}>
          {keptLines(kept).map(({ asset, label, gas, fee, swaps, held }) => (
            <Row key={asset} label={label}>
              {gas === null ? null : <span className="block">{gas}</span>}
              {fee === null ? null : <span className="block">{fee} of our fee</span>}
              <span className="block text-xs text-zinc-500">{swaps}</span>
              {held === null ? null : <span className="block text-xs text-zinc-500">{held}</span>}
              <RefillButton refill={refills.get(asset) ?? null} onChoose={setChosen} />
            </Row>
          ))}
        </dl>
      )}
      {started ? <Alert>Started: follow it in Your swaps.</Alert> : null}
      {chosen === null ? null : (
        <RefillGasSheet
          refill={chosen}
          limits={data.limits}
          onStarted={() => {
            close();
            setStarted(true);
            // The list of the swaps shows it at once, and follows it from there.
            void reloadAllData();
          }}
          onClose={close}
        />
      )}
    </div>
  );
}

/** For the operator: the swaps we sign, with their phrase, their gas and their limits (ADR 0063). */
export function OwnSwapsPanel({ onChanged }: Readonly<{ onChanged: () => void }>): JSX.Element {
  const { data, error, reload } = useApiData(api.ownSwaps, cacheKey('own-swaps'));
  const [created, setCreated] = useState<OwnSwapPhraseResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>();
  const act = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setFailure(undefined);
    try {
      await action();
    } catch (problem) {
      setFailure(problem);
    } finally {
      setBusy(false);
    }
  };
  const refresh = async (): Promise<void> => {
    await reload();
    // What can be opened changes with it.
    onChanged();
  };
  const make = (): Promise<void> =>
    act(async () => {
      setCreated(await withReauth(api.createOwnSwapPhrase));
    });
  // Only going on again asks for the passkey.
  const pause = (paused: boolean): Promise<void> =>
    act(async () => {
      await withReauth(() => api.pauseOwnSwaps(paused));
      await refresh();
    });
  const text = data && ownSwapsText(data.state);
  const trouble = failure ?? error;
  return (
    <section className="space-y-3 border-t border-zinc-800 pt-4 text-sm">
      <h3 className="font-medium text-zinc-100">Swaps signed by us</h3>
      {text ? <p className={text.good ? 'text-emerald-300' : 'text-amber-200'}>{text.line}</p> : null}
      {data ? <Figures gas={data.gas} limits={data.limits} /> : null}
      {data ? <GasBack data={data} /> : null}
      <Link href="/swap/costs" className="inline-block py-1 text-accent hover:underline">
        Every transaction, and what it cost
      </Link>
      {text?.needsPhrase ? (
        <Button busy={busy} onClick={() => void make()}>
          Make the recovery phrase
        </Button>
      ) : null}
      {data?.state === 'ready' ? (
        <Button variant="secondary" busy={busy} onClick={() => void pause(true)}>
          Pause
        </Button>
      ) : null}
      {data?.state === 'paused' ? (
        <Button busy={busy} onClick={() => void pause(false)}>
          Resume
        </Button>
      ) : null}
      {trouble === undefined ? null : <Alert tone="error">{errorMessage(trouble)}</Alert>}
      {created === null ? null : (
        <PhraseSheet
          created={created}
          onConfirmed={() => {
            setCreated(null);
            void refresh();
          }}
          onClose={() => {
            setCreated(null);
            void reload();
          }}
        />
      )}
    </section>
  );
}
