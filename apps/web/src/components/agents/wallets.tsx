'use client';

import type {
  AgentsStatusResponse,
  BotView,
  ManagedWalletView,
  PortfolioResponse,
  WalletSummary,
} from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { Sheet } from '@/components/sheet.tsx';
import { Alert, Badge, Button, cn, SectionTitle } from '@/components/ui.tsx';
import { CREATED_PHRASE_WORDS, goalLabel, pickPositions } from '@/lib/agents.ts';
import { agentHref, avatarColors, avatarSeed, walletGlance } from '@/lib/agents-view.ts';
import { api } from '@/lib/api.ts';
import { activeBots, botCount } from '@/lib/bots.ts';
import type { Money } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { ConfirmWords, CreateWallet } from './create-wallet.tsx';
import { AgentAvatar, ChainStack, GLASS } from './look.tsx';
import { SignerNotice } from './parts.tsx';
import { ImportWallet } from './wallet-sheets.tsx';

type Open =
  | { kind: 'none' }
  | { kind: 'create' }
  | { kind: 'import' }
  | { kind: 'confirm'; wallet: ManagedWalletView; positions: number[] };

/** What a managed wallet's value and read wallets are shown with (Agents 1b). */
interface Balances {
  /** USD per managed wallet; undefined while it loads. */
  values: ReadonlyMap<string, string> | undefined;
  /** The read wallets of each managed wallet, one per network. */
  readWallets: ReadonlyMap<string, readonly WalletSummary[]>;
  /** The portfolio of Agents: where each wallet holds something and its day's change. */
  portfolio: PortfolioResponse | undefined;
  money: Money;
}

/** The day's change of a card, green up and red down; nothing without prices. */
function CardChange({
  value,
  changeUsd,
  money,
}: Readonly<{ value: string; changeUsd: number | null; money: Money }>): JSX.Element | null {
  if (changeUsd === null) return null;
  const change = money.dayChange(value, changeUsd.toFixed(6));
  if (change === null) return null;
  const pct = Math.round(change.pct * 100) / 100;
  return (
    <span className={cn('text-xs tabular-nums', pct >= 0 ? 'text-gain' : 'text-loss')}>
      {pct >= 0 ? '▲' : '▼'} {Math.abs(pct).toLocaleString('en-US', { maximumFractionDigits: 2 })}%
    </span>
  );
}

/** An active wallet as a card: a click opens its page (value, profit, holdings, activity, sends). */
function WalletCard({
  wallet,
  balances,
  bots,
}: Readonly<{ wallet: ManagedWalletView; balances: Balances; bots: string }>): JSX.Element {
  const value = balances.values?.get(wallet.id);
  const ids = new Set((balances.readWallets.get(wallet.id) ?? []).map((w) => w.id));
  const glance = balances.portfolio ? walletGlance(balances.portfolio, ids) : undefined;
  const [from] = avatarColors(avatarSeed(wallet));
  return (
    <li>
      <Link
        href={agentHref(wallet.id)}
        className={cn(
          GLASS,
          'group relative flex h-full flex-col gap-4 overflow-hidden p-4 transition hover:border-edge hover:bg-raised',
        )}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute -top-16 -right-10 size-40 rounded-full opacity-25 blur-2xl transition group-hover:opacity-40"
          style={{ backgroundImage: `radial-gradient(circle, ${from}, transparent 70%)` }}
        />
        <span className="relative flex items-center gap-3">
          <AgentAvatar seed={avatarSeed(wallet)} name={wallet.name} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-ink">{wallet.name}</span>
            <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
              <Badge>{goalLabel(wallet.goal)}</Badge>
              {wallet.pausedAt ? <Badge tone="warn">Paused</Badge> : null}
              {bots === '' ? null : <span className="text-xs text-sub">{bots}</span>}
            </span>
          </span>
          <span aria-hidden className="text-mute transition group-hover:translate-x-0.5 group-hover:text-ink">
            →
          </span>
        </span>
        <span className="relative flex items-end justify-between gap-3">
          <span>
            <span className="block text-2xl font-semibold tracking-tight text-ink tabular-nums">
              {value === undefined ? '…' : balances.money.format(value)}
            </span>
            {value === undefined ? null : (
              <CardChange value={value} changeUsd={glance?.changeUsd ?? null} money={balances.money} />
            )}
          </span>
          <ChainStack chains={glance?.chains ?? []} />
        </span>
      </Link>
    </li>
  );
}

/** A wallet whose phrase is not confirmed yet: confirm two words, or discard it. */
function PendingRow({
  wallet,
  canManage,
  signerReady,
  onOpen,
  onDiscard,
}: Readonly<{
  wallet: ManagedWalletView;
  canManage: boolean;
  signerReady: boolean;
  onOpen: (open: Open) => void;
  onDiscard: (wallet: ManagedWalletView) => void;
}>): JSX.Element {
  return (
    <li className={cn(GLASS, 'space-y-2 border-dashed p-4')}>
      <div className="flex flex-wrap items-center gap-2">
        <AgentAvatar seed={wallet.id} name={wallet.name} />
        <span className="font-medium text-ink">{wallet.name}</span>
        <Badge tone="warn">Waiting for confirmation</Badge>
      </div>
      <p className="text-xs text-mute">
        Addresses appear once two words of the phrase are confirmed. Unconfirmed wallets are discarded after 30 minutes.
      </p>
      {canManage ? (
        <div className="flex gap-4">
          <button
            type="button"
            className="text-xs font-medium text-accent hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            disabled={!signerReady}
            onClick={() => {
              onOpen({ kind: 'confirm', wallet, positions: pickPositions(CREATED_PHRASE_WORDS) });
            }}
          >
            Confirm words
          </button>
          <button
            type="button"
            className="text-xs text-mute hover:text-loss"
            onClick={() => {
              onDiscard(wallet);
            }}
          >
            Discard
          </button>
        </div>
      ) : null}
    </li>
  );
}

/**
 * The Wallets tab of Agents: managed wallets, created here or imported, as cards that open their
 * page. Owners and admins create and import them here; the rest is on each wallet's page.
 */
export function ManagedWallets({
  tenantId,
  status,
  wallets,
  values,
  readWallets,
  portfolio,
  money,
  bots,
  onChanged,
}: Readonly<
  {
    tenantId: string;
    status: AgentsStatusResponse;
    wallets: readonly ManagedWalletView[];
    /** Every bot of the workspace: a card counts those that use its wallet. */
    bots: readonly BotView[];
    onChanged: () => Promise<void>;
  } & Balances
>): JSX.Element {
  const balances: Balances = { values, readWallets, portfolio, money };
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
  const actions = status.canManage ? (
    <div className="flex gap-2">
      <Button
        variant="secondary"
        className="px-3 py-1.5 text-xs"
        disabled={!ready}
        onClick={() => {
          setOpen({ kind: 'import' });
        }}
      >
        Import
      </Button>
      <Button
        className="px-3 py-1.5 text-xs"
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
      <div>
        <SectionTitle
          title="Managed wallets"
          count={wallets.length}
          hint="Their keys are kept by the platform, so bots can use them."
          actions={actions}
        />
        {wallets.length === 0 ? (
          <p className={cn(GLASS, 'py-8 text-center text-sm text-mute')}>
            {status.canManage ? 'No wallet yet: create one or import one.' : 'No wallet yet.'}
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {wallets.map((w) =>
              w.state === 'pending' ? (
                <PendingRow
                  key={w.id}
                  wallet={w}
                  canManage={status.canManage}
                  signerReady={ready}
                  onOpen={setOpen}
                  onDiscard={discard}
                />
              ) : (
                <WalletCard key={w.id} wallet={w} balances={balances} bots={botCount(activeBots(bots, w.id))} />
              ),
            )}
          </ul>
        )}
      </div>
      <CreateWallet tenantId={tenantId} open={open.kind === 'create'} onClose={close} onChanged={onChanged} />
      <ImportWallet tenantId={tenantId} open={open.kind === 'import'} onClose={close} onChanged={onChanged} />
      {open.kind === 'confirm' ? (
        <Sheet open onClose={close} title={`Confirm ${open.wallet.name}`}>
          <ConfirmWords
            positions={open.positions}
            confirm={(answers) => api.confirmManagedWallet(tenantId, open.wallet.id, { answers })}
            onConfirmed={() => {
              close();
              onChanged().catch(() => undefined);
            }}
          />
        </Sheet>
      ) : null}
    </div>
  );
}
