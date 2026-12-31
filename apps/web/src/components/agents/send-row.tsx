import type { AgentOperationView, ManagedWalletView, WithdrawalAddressView } from '@defigents/api-contract';
import type { JSX } from 'react';
import { EntryRow } from '@/components/activity-list.tsx';
import { Badge } from '@/components/ui.tsx';
import { operationAmount, operationEnds, type AssetInfo } from '@/lib/agents-moves.ts';
import { feeCoin, fromBaseUnits } from '@/lib/agents-send.ts';
import { explorerTxUrl } from '@/lib/explorers.ts';
import { shortAddress } from '@/lib/format.ts';
import { moveStatus } from '@/lib/venue-progress.ts';

export interface SendNames {
  readonly wallets: readonly ManagedWalletView[];
  readonly book: readonly WithdrawalAddressView[];
  readonly assets: AssetInfo;
}

type OfSend = Readonly<{ operation: AgentOperationView; names: SendNames }>;

const LABELS: Readonly<Record<AgentOperationView['kind'], string>> = {
  transfer: 'Send',
  'venue-deposit': 'Deposit',
  'venue-withdraw': 'Withdrawal',
};

/** Under the transaction of a send, what the chain does not know: who got it by name, where a venue is with it, why it failed. */
export function SendNotes({ operation, names }: OfSend): JSX.Element {
  const { from, to } = operationEnds(operation, names.wallets, names.book);
  return (
    <div className="col-span-2 mt-1 space-y-0.5 text-xs empty:hidden">
      {to === undefined ? null : (
        <p className="text-sub">
          {from} → {to}
          {operation.kind === 'transfer' ? '' : ` · ${moveStatus(operation).label}`}
        </p>
      )}
      {operation.error ? <p className="text-loss">{operation.error}</p> : null}
    </div>
  );
}

/** A send that is not among the transactions: still on its way, or that came to nothing. */
export function SendRow({
  operation,
  names,
  chainName,
  when,
}: OfSend & Readonly<{ chainName: string; when: string }>): JSX.Element {
  const status = moveStatus(operation);
  const { from, to } = operationEnds(operation, names.wallets, names.book);
  const fee = feeCoin(operation.chain);
  const link = operation.txHash === null ? undefined : explorerTxUrl(operation.chain, operation.txHash, '');
  // A dropped send spent nothing.
  const spent = operation.fee === null || operation.status === 'dropped' ? null : operation.fee;
  return (
    <EntryRow
      label={
        <>
          <span className="font-medium text-ink">{LABELS[operation.kind]}</span>
          <Badge tone={status.tone}>{status.label}</Badge>
        </>
      }
      amounts={<p className="text-ink tabular-nums">{operationAmount(operation, names.assets)}</p>}
      tall={false}
      details={
        <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-mute">
          <span>
            {chainName} · {when}
            {spent === null ? '' : ` · fee ≈ ${fromBaseUnits(spent, fee.decimals)} ${fee.symbol}`}
          </span>
          {link ? (
            <a href={link} target="_blank" rel="noopener noreferrer" className="hover:text-ink hover:underline">
              view
            </a>
          ) : null}
        </p>
      }
    >
      <div className="col-span-2 mt-1 space-y-0.5 text-xs">
        <p className="text-sub">
          {from} → {to ?? ''} <span className="font-mono text-mute">{shortAddress(operation.destination)}</span>
        </p>
        {operation.error ? <p className="text-loss">{operation.error}</p> : null}
      </div>
    </EntryRow>
  );
}
