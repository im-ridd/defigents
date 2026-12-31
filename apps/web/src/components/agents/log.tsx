'use client';

import type {
  AgentOperationView,
  ManagedWalletView,
  PortfolioResponse,
  WithdrawalAddressView,
} from '@defigents/api-contract';
import { useCallback, useState, type JSX, type ReactNode } from 'react';
import { Alert, Badge, Empty, Section, ShowMore, Toggle, WorkArea } from '@/components/ui.tsx';
import { operationAmount, operationEnds, type AssetInfo } from '@/lib/agents-moves.ts';
import { feeCoin, fromBaseUnits } from '@/lib/agents-send.ts';
import { api } from '@/lib/api.ts';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { formatDateTime, shortAddress } from '@/lib/format.ts';
import { errorMessage } from '@/lib/passkeys.ts';
import { useAgentOperations } from '@/lib/use-agent-operations.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { moveStatus } from '@/lib/venue-progress.ts';

/** Shown before asking for the others. */
const LATEST = 5;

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
  const { from, to } = operationEnds(operation, wallets, book);
  const fee = feeCoin(operation.chain);
  const link = operation.txHash === null ? undefined : explorerTxUrl(operation.chain, operation.txHash, '');
  return (
    <li className="space-y-1 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-ink tabular-nums">{operationAmount(operation, assets)}</span>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      <p className="text-sm text-sub">
        {from} → {to ?? ''} <span className="font-mono text-xs text-mute">{shortAddress(operation.destination)}</span>
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-mute">
        <span>{chainNames.get(operation.chain) ?? operation.chain}</span>
        <span>{formatDateTime(operation.createdAt)}</span>
        {/* A dropped send spent nothing. */}
        {operation.fee === null || operation.status === 'dropped' ? null : (
          <span className="tabular-nums">
            Fee ≈ {fromBaseUnits(operation.fee, fee.decimals)} {fee.symbol}
          </span>
        )}
        {link ? (
          <a href={link} target="_blank" rel="noreferrer" className="text-accent hover:underline">
            Explorer
          </a>
        ) : null}
      </div>
      {operation.error ? <p className="text-xs text-loss">{operation.error}</p> : null}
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
      <ul className="divide-y divide-line">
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
  { value: 'closed', label: 'Closed positions' },
  { value: 'transfers', label: 'Transfers' },
] as const;

/** The latest movements of every wallet: the positions closed or the transfers, one list at a time. */
function Movements({ transfers, closed }: Readonly<{ transfers: ReactNode; closed: ReactNode }>): JSX.Element {
  const [shown, setShown] = useState<(typeof MOVEMENTS)[number]['value']>('closed');
  return (
    <WorkArea>
      <Section
        title="Latest movements"
        actions={<Toggle label="Movements" options={MOVEMENTS} value={shown} onChange={setShown} className="w-fit" />}
        wideActions
      >
        {shown === 'transfers' ? transfers : closed}
      </Section>
    </WorkArea>
  );
}

/** What the managed wallets sent, newest first with its outcome and its transaction, beside the positions they closed. */
export function AgentsLog({
  tenantId,
  wallets,
  portfolio,
  closed,
  onSettled,
}: Readonly<{
  tenantId: string;
  wallets: readonly ManagedWalletView[];
  portfolio: PortfolioResponse | undefined;
  /** The positions closed: read once they are shown. */
  closed: ReactNode;
  /** An operation finished: balances changed. */
  onSettled: () => Promise<void>;
}>): JSX.Element {
  const { operations, error } = useAgentOperations(tenantId, undefined, onSettled);
  const loadBook = useCallback(() => api.withdrawalAddresses(tenantId), [tenantId]);
  const book = useApiData(loadBook, cacheKey('withdrawal-addresses', tenantId));
  const assets: AssetInfo = new Map(
    (portfolio?.assets ?? []).map((a) => [a.assetId, { symbol: a.symbol, decimals: a.decimals }]),
  );
  const chainNames = new Map((portfolio?.byChain ?? []).map((c) => [c.chainId, c.name]));
  const list = (
    <>
      {error === undefined ? null : <Alert tone="error">{errorMessage(error)}</Alert>}
      {operations === undefined && error === undefined ? <Empty>Loading…</Empty> : null}
      {operations?.length === 0 ? <Empty>Nothing sent yet.</Empty> : null}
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
  return <Movements transfers={list} closed={closed} />;
}
