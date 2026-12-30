'use client';

import type { DetectWalletResponse, WalletFamily, WalletSummary } from '@defigents/api-contract';
import { useState, type JSX, type SubmitEvent } from 'react';
import { Alert, Badge, Button, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { familyLabel, shortAddress } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { parseTags } from '@/lib/wallet-list.ts';

type Candidate = DetectWalletResponse['candidates'][number];

/** Why a pasted name gave no wallet, in words; null when there is nothing to explain. */
function nameMessage(result: DetectWalletResponse, name: string): string | null {
  const service = result.nameService ?? 'This name service';
  switch (result.nameStatus) {
    case 'not-found':
      return `${name} is not registered on ${service}, or it points to no address.`;
    case 'unsupported':
      return `${service} names cannot be looked up yet: paste the address the name points to.`;
    case 'unavailable':
      return `${service} could not be checked right now: try again in a moment, or paste the address.`;
    case 'resolved':
    case null:
      return null;
  }
}

/** What a candidate is, next to its network: a name pointing to an address, or an account name. */
function candidateDetail(c: Candidate): string {
  if (c.name) return `${c.name} points to ${shortAddress(c.address)}`;
  return c.family === 'steem' || c.family === 'hive' ? `account @${c.address}` : '';
}

/** The wallet of the workspace a candidate already is (same network family and address), if any. */
function existingWallet(c: Candidate, wallets: readonly WalletSummary[]): WalletSummary | undefined {
  return wallets.find((w) => w.family === c.family && w.address === c.address);
}

/** A wallet by address, key or name: recognised first, then named. Wallets already added are pointed out. */
export function AddWallet({
  tenantId,
  wallets,
  onAdded,
}: Readonly<{ tenantId: string; wallets: readonly WalletSummary[]; onAdded: () => Promise<void> }>): JSX.Element {
  const [address, setAddress] = useState('');
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [family, setFamily] = useState<WalletFamily | null>(null);
  const [label, setLabel] = useState('');
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = (): void => {
    setAddress('');
    setCandidates(null);
    setFamily(null);
    setLabel('');
    setTags('');
  };

  const detect = async (): Promise<void> => {
    const result = await api.detectWallet(tenantId, address);
    const found = result.candidates;
    // A name that did not resolve may still be a Steem/Hive account: then the account is offered.
    const problem = nameMessage(result, address.trim());
    if (problem !== null && found.length === 0) {
      setError(problem);
      return;
    }
    setCandidates(found);
    setFamily(found.length === 1 ? (found[0]?.family ?? null) : null);
    // The name itself is a good default label.
    if (result.nameService !== null || (found.length === 1 && found[0]?.name)) setLabel(address.trim().toLowerCase());
    if (found.length === 0) {
      setError('Not recognized: check that you copied the whole address, or that the Steem/Hive account exists.');
    }
  };

  const chosenCandidate = candidates?.find((c) => c.family === family);
  const already = chosenCandidate ? existingWallet(chosenCandidate, wallets) : undefined;

  const add = async (): Promise<void> => {
    const chosen = chosenCandidate;
    if (!chosen || already) return;
    await api.addWallet(tenantId, { family: chosen.family, address: chosen.address, label, tags: parseTags(tags) });
    reset();
    await onAdded();
  };

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    (candidates === null ? detect() : add())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-sub">
        Paste a public address, an xpub/zpub (Bitcoin), Ltub (Litecoin) or kpub (Kaspa), an ENS, SNS or TON name, or a
        Steem/Hive account name. Never private keys or seed phrases. One EVM address covers every EVM network: the app
        finds the ones where it is active.
      </p>
      <Field
        label="Address"
        value={address}
        onChange={(event) => {
          setAddress(event.target.value);
          setCandidates(null);
          setFamily(null);
        }}
        placeholder="0x…, bc1…, ltc1…, D…, cosmos1…, cro1…, thor1…, kaspa:…, name.eth, account name"
        autoComplete="off"
        spellCheck={false}
        required
      />
      {candidates && candidates.length > 1 ? (
        <fieldset className="space-y-2 text-sm">
          <legend className="font-medium text-ink">Which one?</legend>
          {candidates.map((c) => (
            <label key={c.family} className="flex items-center gap-2">
              <input
                type="radio"
                name="family"
                checked={family === c.family}
                onChange={() => {
                  setFamily(c.family);
                }}
                className="accent-accent"
              />
              <span>
                {familyLabel(c.family, c.address)}
                <span className="ml-2 text-xs text-mute">{candidateDetail(c)}</span>
                {existingWallet(c, wallets) ? <span className="ml-2 text-xs text-warn">already added</span> : null}
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {candidates?.length === 1 && family ? (
        <div className="space-y-1 text-sm text-sub">
          <p>
            Recognized: <Badge tone="good">{familyLabel(family, candidates[0]?.address)}</Badge>
          </p>
          {candidates[0]?.name ? (
            <p>
              {candidates[0].name} points to{' '}
              <code className="break-all font-mono text-xs text-sub">{candidates[0].address}</code>
            </p>
          ) : null}
        </div>
      ) : null}
      {already ? (
        <Alert tone="warning">
          This wallet is already in your workspace as “{already.label}”: it is read already, no need to add it again.
        </Alert>
      ) : null}
      {candidates && candidates.length > 0 && !already ? (
        <div className="grid grid-cols-1 gap-4 @md:grid-cols-2">
          <Field
            label="Name"
            value={label}
            onChange={(event) => {
              setLabel(event.target.value);
            }}
            placeholder="e.g. Main MetaMask"
            maxLength={80}
            required
          />
          <Field
            label="Tags"
            hint="Comma separated, e.g. hot, airdrop"
            value={tags}
            onChange={(event) => {
              setTags(event.target.value);
            }}
          />
        </div>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Button
        type="submit"
        busy={busy}
        disabled={candidates !== null && (family === null || already !== undefined || label.trim() === '')}
      >
        {candidates === null ? 'Recognize' : 'Add'}
      </Button>
    </form>
  );
}
