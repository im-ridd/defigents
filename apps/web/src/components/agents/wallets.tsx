'use client';

import type { AgentsStatusResponse, ManagedWalletView, WalletSummary } from '@defigents/api-contract';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Badge, Button, Card, SectionTitle } from '@/components/ui.tsx';
import { CREATED_PHRASE_WORDS, goalLabel, pickPositions } from '@/lib/agents.ts';
import { api } from '@/lib/api.ts';
import { formatDate } from '@/lib/format.ts';
import type { Money } from '@/lib/money.tsx';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { walletHref } from '@/lib/wallet-scope.ts';
import { ConfirmWords, CreateWallet } from './create-wallet.tsx';
import { AddressLine, SignerNotice } from './parts.tsx';
import { SendSheet } from './send.tsx';
import { DeleteWallet, EditWallet, ExportWallet, ImportWallet } from './wallet-sheets.tsx';

type Open =
  | { kind: 'none' }
  | { kind: 'create' }
  | { kind: 'import' }
  | { kind: 'export'; wallet: ManagedWalletView }
  | { kind: 'edit'; wallet: ManagedWalletView }
  | { kind: 'delete'; wallet: ManagedWalletView }
  | { kind: 'send'; wallet: ManagedWalletView }
  | { kind: 'confirm'; wallet: ManagedWalletView; positions: number[] };

const LINK = 'text-xs text-zinc-400 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40';

/** What a managed wallet's value and read wallets are shown with (Agents 1b). */
interface Balances {
  /** USD per managed wallet; undefined while it loads. */
  values: ReadonlyMap<string, string> | undefined;
  /** The read wallets of each managed wallet, one per network. */
  readWallets: ReadonlyMap<string, readonly WalletSummary[]>;
  money: Money;
}

/** The portfolio page of the read wallet of one network of a managed wallet. */
function portfolioHref(read: readonly WalletSummary[] | undefined, family: 'eip155' | 'solana'): string | undefined {
  const wallet = read?.find((w) => w.family === family);
  return wallet ? walletHref(wallet.id) : undefined;
}

/** Name, goal, state and, once active, the value of a managed wallet. */
function WalletHeader({
  wallet,
  value,
  money,
}: Readonly<{ wallet: ManagedWalletView; value: string | undefined; money: Money }>): JSX.Element {
  const pending = wallet.state === 'pending';
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="font-medium text-zinc-100">{wallet.name}</span>
        <Badge>{goalLabel(wallet.goal)}</Badge>
        {pending ? <Badge tone="warn">Waiting for confirmation</Badge> : null}
        {wallet.origin === 'imported' ? <Badge>Imported</Badge> : null}
        {wallet.pausedAt ? <Badge tone="warn">Paused</Badge> : null}
      </div>
      {pending ? null : (
        <span className="shrink-0 text-sm tabular-nums text-zinc-300">
          {value === undefined ? '…' : money.format(value)}
        </span>
      )}
    </div>
  );
}

/** Kill switch of one wallet: pausing needs no passkey, resuming does. */
function PauseLink({
  wallet,
  onToggle,
}: Readonly<{ wallet: ManagedWalletView; onToggle: (wallet: ManagedWalletView) => void }>): JSX.Element {
  return (
    <button
      type="button"
      className={LINK}
      onClick={() => {
        onToggle(wallet);
      }}
    >
      {wallet.pausedAt ? 'Resume' : 'Pause'}
    </button>
  );
}

function WalletRow({
  wallet,
  balances,
  canManage,
  signerReady,
  allPaused,
  onOpen,
  onDiscard,
  onTogglePause,
}: Readonly<{
  wallet: ManagedWalletView;
  balances: Balances;
  canManage: boolean;
  signerReady: boolean;
  /** "Pause all" is on: nothing can be sent. */
  allPaused: boolean;
  onOpen: (open: Open) => void;
  onDiscard: (wallet: ManagedWalletView) => void;
  onTogglePause: (wallet: ManagedWalletView) => void;
}>): JSX.Element {
  const pending = wallet.state === 'pending';
  const read = balances.readWallets.get(wallet.id);
  return (
    <li className="space-y-2 py-3">
      <WalletHeader wallet={wallet} value={balances.values?.get(wallet.id)} money={balances.money} />
      {pending ? (
        <p className="text-xs text-zinc-500">
          Addresses appear once two words of the phrase are confirmed. Unconfirmed wallets are discarded after 30
          minutes.
        </p>
      ) : (
        <div className="space-y-1">
          {wallet.evmAddress ? (
            <AddressLine label="EVM" address={wallet.evmAddress} href={portfolioHref(read, 'eip155')} />
          ) : null}
          {wallet.solanaAddress ? (
            <AddressLine label="Solana" address={wallet.solanaAddress} href={portfolioHref(read, 'solana')} />
          ) : null}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="text-xs text-zinc-500">
          {wallet.origin === 'imported' ? 'Imported' : 'Created'} {formatDate(wallet.createdAt)}
          {wallet.lastExportedAt ? ` · exported ${formatDate(wallet.lastExportedAt)}` : ''}
        </span>
        {canManage && pending ? (
          <>
            <button
              type="button"
              className={LINK}
              disabled={!signerReady}
              onClick={() => {
                onOpen({ kind: 'confirm', wallet, positions: pickPositions(CREATED_PHRASE_WORDS) });
              }}
            >
              Confirm words
            </button>
            <button
              type="button"
              className="text-xs text-zinc-500 hover:text-red-300"
              onClick={() => {
                onDiscard(wallet);
              }}
            >
              Discard
            </button>
          </>
        ) : null}
        {canManage && !pending ? (
          <>
            <button
              type="button"
              className="text-xs font-medium text-emerald-400 hover:text-emerald-300 disabled:cursor-not-allowed disabled:opacity-40"
              disabled={!signerReady || allPaused || wallet.pausedAt !== null}
              title={wallet.pausedAt === null && !allPaused ? undefined : 'Paused: resume it to send'}
              onClick={() => {
                onOpen({ kind: 'send', wallet });
              }}
            >
              Send
            </button>
            <PauseLink wallet={wallet} onToggle={onTogglePause} />
            <button
              type="button"
              className={LINK}
              onClick={() => {
                onOpen({ kind: 'edit', wallet });
              }}
            >
              Edit
            </button>
            <button
              type="button"
              className={LINK}
              disabled={!signerReady}
              onClick={() => {
                onOpen({ kind: 'export', wallet });
              }}
            >
              Export
            </button>
            <button
              type="button"
              className="text-xs text-zinc-500 hover:text-red-300"
              onClick={() => {
                onOpen({ kind: 'delete', wallet });
              }}
            >
              Delete
            </button>
          </>
        ) : null}
      </div>
    </li>
  );
}

function OpenSheet({
  open,
  tenantId,
  wallets,
  readWallets,
  close,
  onChanged,
  onSent,
}: Readonly<{
  open: Open;
  tenantId: string;
  wallets: readonly ManagedWalletView[];
  readWallets: Balances['readWallets'];
  close: () => void;
  onChanged: () => Promise<void>;
  onSent: () => void;
}>): JSX.Element | null {
  switch (open.kind) {
    case 'send':
      return (
        <SendSheet
          tenantId={tenantId}
          wallet={open.wallet}
          wallets={wallets}
          readWallets={readWallets.get(open.wallet.id) ?? []}
          onClose={close}
          onSent={() => {
            close();
            onSent();
          }}
        />
      );
    case 'export':
      return <ExportWallet tenantId={tenantId} wallet={open.wallet} onClose={close} onChanged={onChanged} />;
    case 'delete':
      return <DeleteWallet tenantId={tenantId} wallet={open.wallet} onClose={close} onChanged={onChanged} />;
    case 'edit':
      return <EditWallet tenantId={tenantId} wallet={open.wallet} onClose={close} onChanged={onChanged} />;
    case 'confirm':
      return (
        <Sheet open onClose={close} title={`Confirm ${open.wallet.name}`}>
          <ConfirmWords
            tenantId={tenantId}
            walletId={open.wallet.id}
            positions={open.positions}
            onConfirmed={() => {
              close();
              onChanged().catch(() => undefined);
            }}
          />
        </Sheet>
      );
    case 'none':
    case 'create':
    case 'import':
      // Kept mounted below: they hold their own form state.
      return null;
  }
}

/**
 * The Wallets tab of Agents: managed wallets, created here or imported, with their addresses once
 * confirmed. Owners and admins create, import, export and edit them.
 */
export function ManagedWallets({
  tenantId,
  status,
  wallets,
  values,
  readWallets,
  money,
  onChanged,
  onSent,
}: Readonly<
  {
    tenantId: string;
    status: AgentsStatusResponse;
    wallets: readonly ManagedWalletView[];
    onChanged: () => Promise<void>;
    /** A send left: the log shows how it goes. */
    onSent: () => void;
  } & Balances
>): JSX.Element {
  const balances: Balances = { values, readWallets, money };
  const [open, setOpen] = useState<Open>({ kind: 'none' });
  const [error, setError] = useState<string | null>(null);
  const ready = status.signer === 'ready';
  const close = (): void => {
    setOpen({ kind: 'none' });
  };
  const discard = (wallet: ManagedWalletView): void => {
    if (!window.confirm(`Discard ${wallet.name}? Its key is deleted; nobody can have funded it yet.`)) return;
    setError(null);
    api
      .removeManagedWallet(tenantId, wallet.id)
      .then(() => onChanged())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      });
  };
  const togglePause = (wallet: ManagedWalletView): void => {
    const paused = wallet.pausedAt !== null;
    setError(null);
    const call = (): Promise<unknown> => api.setManagedWalletPaused(tenantId, wallet.id, !paused);
    (paused ? withReauth(call) : call())
      .then(() => onChanged())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      });
  };
  const actions = status.canManage ? (
    <div className="flex gap-2">
      <Button
        variant="secondary"
        disabled={!ready}
        onClick={() => {
          setOpen({ kind: 'import' });
        }}
      >
        Import
      </Button>
      <Button
        disabled={!ready}
        onClick={() => {
          setOpen({ kind: 'create' });
        }}
      >
        Create wallet
      </Button>
    </div>
  ) : null;
  return (
    <div className="space-y-4">
      <SignerNotice signer={status.signer} />
      {error ? <Alert tone="error">{error}</Alert> : null}
      <Card>
        <SectionTitle
          title="Managed wallets"
          count={wallets.length}
          hint="Their keys are kept by the platform, so bots can use them."
          actions={actions}
        />
        {wallets.length === 0 ? (
          <p className="py-6 text-center text-sm text-zinc-500">
            {status.canManage ? 'No wallet yet: create one or import one.' : 'No wallet yet.'}
          </p>
        ) : (
          <ul className="divide-y divide-zinc-800">
            {wallets.map((w) => (
              <WalletRow
                key={w.id}
                wallet={w}
                balances={balances}
                canManage={status.canManage}
                signerReady={ready}
                allPaused={status.pausedAt !== null}
                onOpen={setOpen}
                onDiscard={discard}
                onTogglePause={togglePause}
              />
            ))}
          </ul>
        )}
      </Card>
      <CreateWallet tenantId={tenantId} open={open.kind === 'create'} onClose={close} onChanged={onChanged} />
      <ImportWallet tenantId={tenantId} open={open.kind === 'import'} onClose={close} onChanged={onChanged} />
      <OpenSheet
        open={open}
        tenantId={tenantId}
        wallets={wallets}
        readWallets={readWallets}
        close={close}
        onChanged={onChanged}
        onSent={onSent}
      />
    </div>
  );
}
