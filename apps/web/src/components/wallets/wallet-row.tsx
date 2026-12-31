'use client';

import type { WalletSummary } from '@defigents/api-contract';
import Link from 'next/link';
import { useState, type JSX } from 'react';
import { CopyButton } from '@/components/copy-button.tsx';
import { Alert, Badge, Button, cn, Field } from '@/components/ui.tsx';
import { api } from '@/lib/api.ts';
import { formatAgo, formatDateTime, plural, shortAddress } from '@/lib/format.ts';
import { errorMessage, withReauth } from '@/lib/passkeys.ts';
import { parseTags } from '@/lib/wallet-list.ts';
import { walletHref } from '@/lib/wallet-scope.ts';
import { WALLET_ROW } from './wallet-columns.ts';

/** One wallet on one line: name, network, tags, value; editing and deleting behind "Edit". */
export function WalletRow({
  wallet,
  valueUsd,
  format,
  tenantId,
  canEdit,
  onChanged,
}: Readonly<{
  wallet: WalletSummary;
  valueUsd: string | undefined;
  /** A dollar value in the currency chosen on the home page. */
  format: (usd: string) => string;
  tenantId: string;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}>): JSX.Element {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(wallet.label);
  const [tags, setTags] = useState(wallet.tags.join(', '));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = (action: () => Promise<unknown>): void => {
    setError(null);
    setBusy(true);
    action()
      .then(() => onChanged())
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const save = (): void => {
    run(async () => {
      await api.updateWallet(tenantId, wallet.id, { label, tags: parseTags(tags) });
      setEditing(false);
    });
  };

  const remove = (): void => {
    if (!window.confirm(`Delete "${wallet.label}"? Its balance history is deleted too.`)) return;
    run(() => withReauth(() => api.removeWallet(tenantId, wallet.id)));
  };

  const networks = plural(wallet.activeChains.length, 'network');
  const checked = wallet.lastSnapshotAt === null ? 'first check in progress…' : formatAgo(wallet.lastSnapshotAt);
  return (
    <li className="py-3 text-sm">
      <div className={cn(WALLET_ROW, 'items-center')}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link
              href={walletHref(wallet.id)}
              className="truncate font-medium text-ink hover:text-accent hover:underline"
            >
              {wallet.label}
            </Link>
            {wallet.tags.map((tag) => (
              <Badge key={tag}>{tag}</Badge>
            ))}
          </div>
          {/* Wraps where there is no room for the columns, instead of cutting the networks off. */}
          <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-mute">
            <span className="font-mono text-sub" title={wallet.address}>
              {shortAddress(wallet.address)}
            </span>
            <CopyButton text={wallet.address} className="-my-0.5" />
            {wallet.lastSnapshotAt === null ? null : <span className="@xl:hidden">· {networks}</span>}
            <span className="@xl:hidden" title={formatDateTime(wallet.lastSnapshotAt)}>
              · {checked}
            </span>
            {wallet.historyPending.length > 0 ? <span>· reading history…</span> : null}
          </p>
        </div>
        <span className="hidden text-right text-sub @xl:block">{wallet.lastSnapshotAt === null ? '—' : networks}</span>
        <span className="hidden text-right text-mute @xl:block" title={formatDateTime(wallet.lastSnapshotAt)}>
          {checked}
        </span>
        <span className="text-right tabular-nums text-ink">{valueUsd === undefined ? '' : format(valueUsd)}</span>
        {canEdit ? (
          <button
            type="button"
            className="text-right text-accent hover:text-ink"
            aria-expanded={editing}
            onClick={() => {
              setEditing((value) => !value);
            }}
          >
            {editing ? 'Close' : 'Edit'}
          </button>
        ) : null}
      </div>
      {editing ? (
        <div className="mt-3 grid grid-cols-1 gap-3 rounded-xl bg-panel p-4 @xl:grid-cols-[1fr_1fr_auto_auto] @xl:items-end">
          <Field
            label="Name"
            value={label}
            maxLength={80}
            onChange={(event) => {
              setLabel(event.target.value);
            }}
          />
          <Field
            label="Tags"
            value={tags}
            onChange={(event) => {
              setTags(event.target.value);
            }}
          />
          <Button busy={busy} onClick={save} disabled={label.trim() === ''}>
            Save
          </Button>
          <Button variant="danger" busy={busy} onClick={remove}>
            Delete
          </Button>
        </div>
      ) : null}
      {error ? (
        <div className="mt-2">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : null}
    </li>
  );
}
