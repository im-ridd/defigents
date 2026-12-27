'use client';

import type {
  AgentOperationView,
  ManagedWalletView,
  PortfolioResponse,
  WithdrawalAddressView,
} from '@defigents/api-contract';
import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { Alert, Badge, Fold, SectionTitle, ShowMore, Toggle } from '@/components/ui.tsx';
import { destinationLabel, feeCoin, fromBaseUnits } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { formatDateTime, shortAddress } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { changesLeft, moveStatus } from '@/lib/venue-progress.ts';
import { venueOfOperation } from '@/lib/venues.ts';

/** Shown before asking for the others. */
const LATEST = 5;

/** While an operation can still change, the log reads again this often. */
const POLL_MS = 5000;

/** Symbol and decimals of an asset, from the portfolio of Agents; unknown once the wallet holds none. */
type AssetInfo = ReadonlyMap<string, { symbol: string | null; decimals: number | null }>;

/** Deposits to and withdrawals from a venue move USDC (6 decimals), wherever the wallet holds it. */
const VENUE_USDC = { symbol: 'USDC', decimals: 6 };

function amountText(operation: AgentOperationView, assets: AssetInfo): string {
  const info = assets.get(operation.asset) ?? (operation.kind === 'transfer' ? undefined : VENUE_USDC);
  const symbol = info?.symbol ?? shortAddress(operation.asset.split(/[/:]/).at(-1) ?? operation.asset);
  if (operation.amount === null) return symbol;
  if (info?.decimals === null || info?.decimals === undefined) return `${operation.amount} base units of ${symbol}`;
  return `${fromBaseUnits(operation.amount, info.decimals)} ${symbol}`;
}

/** Who sent and who received: a deposit goes to a venue, a withdrawal comes from it. */
function endsOf(
  operation: AgentOperationView,
  wallets: readonly ManagedWalletView[],
  book: readonly WithdrawalAddressView[],
): { from: string; to: string | undefined } {
  const wallet = wallets.find((w) => w.id === operation.walletId)?.name ?? 'Deleted wallet';
  const venue = venueOfOperation(operation)?.name ?? 'Venue';
  if (operation.kind === 'venue-deposit') return { from: wallet, to: venue };
  const receiver = destinationLabel(operation.destination, wallets, book);
  // A withdrawal goes back to its wallet; Arch can also pay another address (ADR 0060).
  if (operation.kind === 'venue-withdraw') return { from: venue, to: receiver ?? wallet };
  return { from: wallet, to: receiver };
}

function OperationRow({
  operation,
  wallets,
  book,
  assets,
  chainNames,
}: Readonly<{
  operation: AgentOperationView;
  wallets: readonly ManagedWalletView[];
  book: readonly WithdrawalAddressView[];
  assets: AssetInfo;
  chainNames: ReadonlyMap<string, string>;
}>): JSX.Element {
  const status = moveStatus(operation);
  const { from, to } = endsOf(operation, wallets, book);
  const fee = feeCoin(operation.chain);
  const link = operation.txHash === null ? undefined : explorerTxUrl(operation.chain, operation.txHash, '');
  return (
    <li className="space-y-1 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-zinc-100 tabular-nums">{amountText(operation, assets)}</span>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      <p className="text-sm text-zinc-400">
        {from} → {to ?? ''}{' '}
        <span className="font-mono text-xs text-zinc-500">{shortAddress(operation.destination)}</span>
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-500">
        <span>{chainNames.get(operation.chain) ?? operation.chain}</span>
        <span>{formatDateTime(operation.createdAt)}</span>
        {/* A dropped send spent nothing. */}
        {operation.fee === null || operation.status === 'dropped' ? null : (
          <span className="tabular-nums">
            Fee ≈ {fromBaseUnits(operation.fee, fee.decimals)} {fee.symbol}
          </span>
        )}
        {link ? (
          <a href={link} target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline">
            Explorer
          </a>
        ) : null}
      </div>
      {operation.error ? <p className="text-xs text-red-300">{operation.error}</p> : null}
    </li>
  );
}

/** The operations, newest first: the latest ones, the others on request. */
function OperationList({
  operations,
  ...row
}: Readonly<
  { operations: readonly AgentOperationView[] } & Omit<Parameters<typeof OperationRow>[0], 'operation'>
>): JSX.Element {
  const [open, setOpen] = useState(false);
  const shown = open ? operations : operations.slice(0, LATEST);
  return (
    <>
      <ul className="divide-y divide-zinc-800">
        {shown.map((o) => (
          <OperationRow key={o.id} operation={o} {...row} />
        ))}
      </ul>
      <ShowMore
        hidden={operations.length - shown.length}
        open={open}
        onToggle={() => {
          setOpen(!open);
        }}
      />
    </>
  );
}

const MOVEMENTS = [
  { value: 'transfers', label: 'Transfers' },
  { value: 'closed', label: 'Closed positions' },
] as const;

/** The latest movements of every wallet, folded: the transfers or the positions closed, one list at a time. */
function Movements({ transfers, closed }: Readonly<{ transfers: ReactNode; closed: ReactNode }>): JSX.Element {
  const [shown, setShown] = useState<(typeof MOVEMENTS)[number]['value']>('transfers');
  return (
    <Fold title="Latest movements" hint="What the managed wallets sent, and the positions they closed.">
      <Toggle label="Movements" options={MOVEMENTS} value={shown} onChange={setShown} className="w-fit" />
      <div>{shown === 'transfers' ? transfers : closed}</div>
    </Fold>
  );
}

/**
 * What the managed wallets sent, folded with the positions they closed, or what one of them did, on its page: newest first, with its
 * outcome and its transaction. Reads again while one is on its way.
 */
export function AgentsLog({
  tenantId,
  wallets,
  portfolio,
  walletId,
  closed,
  onSettled,
}: Readonly<{
  tenantId: string;
  wallets: readonly ManagedWalletView[];
  portfolio: PortfolioResponse | undefined;
  /** Only the sends of this managed wallet. */
  walletId?: string | undefined;
  /** The positions closed, beside the sends of every wallet: read once they are shown. */
  closed?: ReactNode;
  /** An operation finished: balances changed. */
  onSettled: () => Promise<void>;
}>): JSX.Element {
  const load = useCallback(() => api.agentOperations(tenantId), [tenantId]);
  const { data, error, reload } = useApiData(load, cacheKey('agent-operations', tenantId));
  const loadBook = useCallback(() => api.withdrawalAddresses(tenantId), [tenantId]);
  const book = useApiData(loadBook, cacheKey('withdrawal-addresses', tenantId));
  const operations = data?.operations.filter((o) => walletId === undefined || o.walletId === walletId);
  const moving = operations?.reduce((sum, o) => sum + changesLeft(o), 0) ?? 0;
  const before = useRef(moving);
  useEffect(() => {
    // Fewer changes to come than before: one happened, so the balances moved.
    if (moving < before.current) onSettled().catch(() => undefined);
    before.current = moving;
    if (moving === 0) return undefined;
    const timer = setInterval(() => {
      reload().catch(() => undefined);
    }, POLL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [moving, reload, onSettled]);
  if (error !== undefined) return <Alert tone="error">{errorMessage(error)}</Alert>;
  const assets: AssetInfo = new Map(
    (portfolio?.assets ?? []).map((a) => [a.assetId, { symbol: a.symbol, decimals: a.decimals }]),
  );
  const chainNames = new Map((portfolio?.byChain ?? []).map((c) => [c.chainId, c.name]));
  const list = (
    <>
      {operations === undefined ? <p className="py-6 text-center text-sm text-zinc-500">Loading…</p> : null}
      {operations?.length === 0 ? <p className="py-6 text-center text-sm text-zinc-500">Nothing sent yet.</p> : null}
      {operations && operations.length > 0 ? (
        <OperationList
          operations={operations}
          wallets={wallets}
          book={book.data?.addresses ?? []}
          assets={assets}
          chainNames={chainNames}
        />
      ) : null}
    </>
  );
  if (walletId === undefined) return <Movements transfers={list} closed={closed} />;
  // On a wallet's page the log sits in that page's card, in a tab of its own.
  return (
    <div>
      <SectionTitle
        title="Sends"
        count={operations?.length}
        hint="What this wallet sent from here, with its transaction."
      />
      {list}
    </div>
  );
}
