'use client';

import type { ManagedWalletView } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { QrCode } from '@/components/qr-code.tsx';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Button, Toggle } from '@/components/ui.tsx';
import { receiveAddresses, type ReceiveAddress } from '@/lib/agents-view.ts';
import type { LiveState } from '@/lib/use-live-wallet.ts';
import type { StatusLine } from '@/lib/venue-progress.ts';
import { StatusLines } from './status-lines.tsx';

function CopyAddress({ address }: Readonly<{ address: string }>): JSX.Element {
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
    <Button variant={copied ? 'primary' : 'secondary'} onClick={copy} className="w-full">
      {copied ? 'Copied' : 'Copy address'}
    </Button>
  );
}

/** An address as a QR code and as text to copy, with the networks it works on. */
export function AddressPanel({
  entry,
  name,
}: Readonly<{ entry: Omit<ReceiveAddress, 'family'>; name: string }>): JSX.Element {
  return (
    <div className="flex flex-col items-center gap-4">
      <div className="rounded-2xl bg-linear-to-br from-emerald-400/40 via-teal-400/20 to-violet-500/40 p-1.5">
        <QrCode value={entry.address} label={`${entry.label} address of ${name}`} />
      </div>
      <p className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-center font-mono text-sm break-all text-zinc-100">
        {entry.address}
      </p>
      <CopyAddress address={entry.address} />
      <p className="text-center text-xs text-zinc-400">Works on {entry.networks}.</p>
    </div>
  );
}

/**
 * Receive into a managed wallet: its EVM or Solana address, as a QR code and as text to copy. An
 * EVM address is the same on every EVM network: the note says which network the funds land on. What
 * comes in while it is open shows here too.
 */
export function ReceiveSheet({
  wallet,
  live,
  arrivals,
  onClose,
}: Readonly<{
  wallet: ManagedWalletView;
  live: LiveState;
  arrivals: readonly StatusLine[];
  onClose: () => void;
}>): JSX.Element {
  const addresses = receiveAddresses(wallet);
  const [family, setFamily] = useState<ReceiveAddress['family']>(addresses[0]?.family ?? 'eip155');
  const entry = addresses.find((a) => a.family === family) ?? addresses[0];
  return (
    <Sheet open onClose={onClose} title={`Receive into ${wallet.name}`}>
      {entry ? (
        <div className="space-y-4">
          {addresses.length > 1 ? (
            <div className="flex justify-center">
              <Toggle
                label="Network"
                options={addresses.map((a) => ({ value: a.family, label: a.label }))}
                value={entry.family}
                onChange={setFamily}
              />
            </div>
          ) : null}
          <StatusLines lines={arrivals} />
          <AddressPanel entry={entry} name={wallet.name} />
          <Alert tone="info">
            Send only coins of the network you pick in the sending app.{' '}
            {live === 'off'
              ? 'Balances may take up to an hour to show here right now.'
              : 'What arrives shows here by itself, usually within a minute of the transaction.'}
          </Alert>
        </div>
      ) : (
        <p className="text-sm text-zinc-400">The addresses appear once the wallet is confirmed.</p>
      )}
    </Sheet>
  );
}
