'use client';

import type { SignerAvailability, WalletGoal } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { Alert, Button, cn } from '@/components/ui.tsx';
import { backupFileName, backupText, CLIPBOARD_CLEAR_MS, GOALS, phraseLine, phraseWords } from '@/lib/agents.ts';
import { shortAddress } from '@/lib/format.ts';

export const SELECT =
  'mt-1.5 block w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-zinc-100 focus:border-emerald-400 focus:outline-none';

export function GoalSelect({
  value,
  onChange,
}: Readonly<{ value: WalletGoal; onChange: (goal: WalletGoal) => void }>): JSX.Element {
  return (
    <label className="block text-sm">
      <span className="font-medium text-zinc-200">Goal</span>
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value as WalletGoal);
        }}
        className={SELECT}
      >
        {GOALS.map((g) => (
          <option key={g.value} value={g.value}>
            {g.label} — {g.hint}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The words of a phrase in numbered cells, in reading order. */
export function PhraseGrid({ phrase }: Readonly<{ phrase: string }>): JSX.Element {
  return (
    <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
      {phraseWords(phrase).map((word, index) => (
        <li
          // The same word may appear twice: the position is the identity, and positions never move.
          key={index}
          className="flex items-baseline gap-2 rounded-lg bg-zinc-950 px-2.5 py-1.5 font-mono text-sm text-zinc-100"
        >
          <span className="w-5 text-right text-xs text-zinc-500 tabular-nums">{index + 1}</span>
          {word}
        </li>
      ))}
    </ol>
  );
}

/**
 * A phrase or a key, blurred until tapped: someone looking over the shoulder, or a screenshot taken
 * by habit, does not catch it by accident.
 */
export function SecretReveal({ walletName, secret }: Readonly<{ walletName: string; secret: string }>): JSX.Element {
  const [shown, setShown] = useState(false);
  const isPhrase = phraseWords(secret).length > 1;
  return (
    <div className="space-y-2">
      <button
        type="button"
        aria-pressed={shown}
        onClick={() => {
          setShown((now) => !now);
        }}
        className="block w-full rounded-xl border border-zinc-800 p-2 text-left"
      >
        <div className={cn('transition', shown ? '' : 'pointer-events-none blur-md select-none')} aria-hidden={!shown}>
          {isPhrase ? (
            <PhraseGrid phrase={secret} />
          ) : (
            <p className="font-mono text-sm break-all text-zinc-100">{secret}</p>
          )}
        </div>
      </button>
      <p className="text-xs text-zinc-500">{shown ? 'Tap to hide.' : 'Tap to reveal.'}</p>
      {shown ? <SecretActions walletName={walletName} secret={secret} /> : null}
    </div>
  );
}

/** Empties the clipboard later, if it still can: browsers allow it only while the page has the focus. */
function clearClipboardLater(): void {
  setTimeout(() => {
    navigator.clipboard.writeText('').catch(() => undefined);
  }, CLIPBOARD_CLEAR_MS);
}

function download(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Copy (the words in order on one line, as MetaMask and Phantom take them when pasted) and download
 * (a text file with the words numbered). Both leave a copy outside the app: the note says where.
 */
export function SecretActions({ walletName, secret }: Readonly<{ walletName: string; secret: string }>): JSX.Element {
  const [note, setNote] = useState<string | null>(null);
  const isPhrase = phraseWords(secret).length > 1;
  const copy = (): void => {
    navigator.clipboard.writeText(isPhrase ? phraseLine(secret) : secret.trim()).then(
      () => {
        clearClipboardLater();
        setNote('Copied in order. The clipboard is emptied in a minute if this page keeps the focus.');
      },
      () => {
        setNote('This browser did not allow copying: write the words down instead.');
      },
    );
  };
  const save = (): void => {
    download(backupFileName(walletName), backupText(walletName, secret));
    setNote('Downloaded. Move the file to safe storage (an encrypted drive or a password manager), then delete it.');
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={copy}>
          Copy
        </Button>
        <Button variant="secondary" onClick={save}>
          Download .txt
        </Button>
      </div>
      <p className="text-xs text-zinc-500">
        {note ??
          'Copied text can end up in clipboard history or a synced clipboard, and a downloaded file sits unencrypted on this device. Paper is the safest backup.'}
      </p>
    </div>
  );
}

export function AddressLine({
  label,
  address,
  href,
}: Readonly<{
  label: string;
  address: string;
  /** Its portfolio (balances, history), once the app reads it (Agents 1b). */
  href?: string | undefined;
}>): JSX.Element {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    navigator.clipboard.writeText(address).then(
      () => {
        setCopied(true);
        setTimeout(() => {
          setCopied(false);
        }, 1500);
      },
      () => undefined,
    );
  };
  return (
    <span className="flex items-center gap-2 text-xs">
      <span className="w-14 shrink-0 text-zinc-500">{label}</span>
      <span className="truncate font-mono text-zinc-300" title={address}>
        {shortAddress(address)}
      </span>
      <button type="button" onClick={copy} className="shrink-0 text-zinc-500 hover:text-zinc-100">
        {copied ? 'Copied' : 'Copy'}
      </button>
      {href ? (
        <Link href={href} className="shrink-0 text-emerald-400 hover:underline">
          Portfolio
        </Link>
      ) : null}
    </span>
  );
}

/** What users see when the platform's signer is not ready (ADR 0041). */
export function SignerNotice({ signer }: Readonly<{ signer: SignerAvailability }>): JSX.Element | null {
  if (signer === 'ready') return null;
  if (signer === 'paused') {
    return (
      <Alert tone="warning">
        <strong>Paused by the platform.</strong> Creating, importing and exporting wallets wait until the operator
        unlocks the signer. Your wallets and their keys are safe.
      </Alert>
    );
  }
  return (
    <Alert tone="error">
      The signer cannot be reached right now: creating, importing and exporting wallets are not possible. Try again
      later.
    </Alert>
  );
}
