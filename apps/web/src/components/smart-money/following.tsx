'use client';

import type { FollowedListResponse, FollowedWalletView } from '@defigents/api-contract';
import Link from 'next/link';
import { useCallback, useState, type SubmitEvent, type JSX } from 'react';
import { api } from '@/lib/api.ts';
import { shortAddress } from '@/lib/format.ts';
import { useMoney } from '@/lib/money.tsx';
import { errorMessage } from '@/lib/passkeys.ts';
import { signed, tone } from '@/lib/pnl.ts';
import { usePageState } from '@/lib/preferences.ts';
import { traderHref } from '@/lib/smart-money.ts';
import { cacheKey, useApiData } from '@/lib/use-api-data.ts';
import { RefreshError } from '../refresh-error.tsx';
import { Sheet } from '../sheet.tsx';
import { Alert, Button, Card, cn, Field, Section } from '../ui.tsx';
import { Feed } from './feed.tsx';
import { SummaryFlows, summaryCounts } from './stories.tsx';

/** Coins of the followed traders' day. */
const FIRST_FLOWS = 5;

/** Address and name: the app finds by itself where the wallet is active. */
function FollowForm({
  tenantId,
  full,
  onFollowed,
}: Readonly<{ tenantId: string; full: boolean; onFollowed: () => Promise<void> }>): JSX.Element {
  const [address, setAddress] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const trimmed = address.trim();
    api
      .follow(tenantId, { address: trimmed, label: label.trim() || shortAddress(trimmed) })
      .then(async () => {
        setAddress('');
        setLabel('');
        await onFollowed();
      })
      .catch((failure: unknown) => {
        setError(errorMessage(failure));
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-sub">
        Paste a 0x address. The app looks for it on Hyperliquid and on the EVM networks by itself.
      </p>
      <form onSubmit={submit} className="grid gap-3">
        <Field
          label="Address"
          value={address}
          onChange={(event) => {
            setAddress(event.target.value);
          }}
          placeholder="0x…"
          autoComplete="off"
          spellCheck={false}
          required
        />
        <Field
          label="Name"
          value={label}
          onChange={(event) => {
            setLabel(event.target.value);
          }}
          placeholder="Optional"
          maxLength={100}
        />
        <Button type="submit" busy={busy} disabled={full || address.trim() === ''}>
          Follow
        </Button>
      </form>
      {error ? <Alert tone="error">{error}</Alert> : null}
    </div>
  );
}

/** What the strip shows of a wallet: its Hyperliquid account, else its EVM tokens. */
function walletValue(wallet: FollowedWalletView): string | null {
  const perp = wallet.perp;
  if (perp && Number(perp.accountValue) > 0) return perp.accountValue;
  return wallet.evm.valueUsd;
}

const CHIP = 'flex shrink-0 snap-start flex-col rounded-xl border p-3 text-left transition hover:border-mute';
/** Width of a trader's card and of the "+" card. */
const WIDE = 'w-36 sm:w-40';

function chipTone(selected: boolean): string {
  return selected ? 'border-accent/60 bg-accent/5' : 'border-line bg-panel';
}

function WalletChip({
  wallet,
  selected,
  onSelect,
}: Readonly<{ wallet: FollowedWalletView; selected: boolean; onSelect: () => void }>): JSX.Element {
  const money = useMoney();
  const week = wallet.perp?.pnlWeek ?? null;
  const pnl = week === null ? null : money.convert(week);
  return (
    <button type="button" aria-pressed={selected} onClick={onSelect} className={cn(CHIP, WIDE, chipTone(selected))}>
      <span className="truncate text-sm font-medium text-ink">{wallet.label}</span>
      <span className="mt-1 truncate text-xs text-sub tabular-nums">
        {money.format(walletValue(wallet), 'compact')}
      </span>
      <span className="truncate text-xs text-mute tabular-nums">
        {pnl === null ? (
          shortAddress(wallet.address)
        ) : (
          <>
            7d <span className={tone(pnl)}>{signed(pnl, money, 'compact')}</span>
          </>
        )}
      </span>
      {wallet.error ? <span className="mt-1 text-xs text-warn">Read failed</span> : null}
    </button>
  );
}

/** The followed traders in a row: "All", each one (a tap shows only their moves), and "+". */
function TraderStrip({
  data,
  selected,
  onSelect,
  onAdd,
}: Readonly<{
  data: FollowedListResponse;
  selected: string;
  onSelect: (id: string) => void;
  onAdd: (() => void) | undefined;
}>): JSX.Element {
  return (
    <div className="-mx-4 flex snap-x scroll-px-4 gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0">
      {data.wallets.length > 0 ? (
        <button
          type="button"
          aria-pressed={selected === ''}
          onClick={() => {
            onSelect('');
          }}
          className={cn(CHIP, 'w-24', chipTone(selected === ''))}
        >
          <span className="text-sm font-medium text-ink">All</span>
          <span className="mt-1 text-xs text-sub tabular-nums">
            {data.wallets.length} of {data.limit}
          </span>
        </button>
      ) : null}
      {data.wallets.map((w) => (
        <WalletChip
          key={w.id}
          wallet={w}
          selected={selected === w.id}
          onSelect={() => {
            onSelect(w.id);
          }}
        />
      ))}
      {onAdd ? (
        <button
          type="button"
          onClick={onAdd}
          className={cn(CHIP, 'items-center justify-center border-dashed border-edge text-sub hover:text-ink')}
        >
          <span className="text-xl leading-none">+</span>
          <span className="mt-1 text-xs">Follow a wallet</span>
        </button>
      ) : null}
    </div>
  );
}

function EmptyFeed({ count, onDiscover }: Readonly<{ count: number; onDiscover: () => void }>): JSX.Element {
  return (
    <Card>
      <div className="space-y-3 text-sm text-sub">
        <p>
          {count === 0
            ? 'Follow a wallet to see its moves here: trades on Hyperliquid, swaps and transfers on EVM networks.'
            : 'No moves yet. New trades show up within a few minutes; EVM moves from the day you followed the wallet.'}
        </p>
        {count === 0 ? (
          <Button variant="secondary" onClick={onDiscover}>
            Find traders to follow
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

/** Where the followed traders moved their money in the last day. */
function LastDay({ tenantId }: Readonly<{ tenantId: string }>): JSX.Element | null {
  // The feed's own first page (same filters and cache key): one request for both.
  const load = useCallback(() => api.stories(tenantId, { source: 'all', notable: 'true' }), [tenantId]);
  const stories = useApiData(load, cacheKey('smart-stories', tenantId, undefined, 'all', 'true'));
  if (!stories.data) return stories.error === undefined ? null : <RefreshError requests={[stories]} />;
  const { summary } = stories.data;
  return (
    <Section
      title="Your traders, last 24 hours"
      hint={summary?.traders ? summaryCounts(summary) : 'None of them moved in the last day.'}
    >
      {summary?.traders ? <SummaryFlows summary={summary} limit={FIRST_FLOWS} /> : null}
    </Section>
  );
}

/**
 * Following (SM-2f): the followed traders in a strip and, under it, what they did. A tap on a
 * trader shows only their moves; "+" follows one more.
 */
export function Following({
  tenantId,
  canEdit,
  data,
  onChange,
  onDiscover,
}: Readonly<{
  tenantId: string;
  canEdit: boolean;
  data: FollowedListResponse;
  onChange: () => Promise<void>;
  onDiscover: () => void;
}>): JSX.Element {
  const full = data.wallets.length >= data.limit;
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = usePageState('smart-feed-trader', '');
  const close = (): void => {
    setAdding(false);
  };
  // A trader no longer followed shows everyone again.
  const chosen = data.wallets.find((w) => w.id === picked);
  return (
    <div className="space-y-5">
      <TraderStrip
        data={data}
        selected={chosen?.id ?? ''}
        onSelect={setPicked}
        onAdd={
          canEdit && !full
            ? () => {
                setAdding(true);
              }
            : undefined
        }
      />
      <p className="text-xs text-mute">These wallets are someone else&apos;s: they never count in your portfolio.</p>
      <Sheet open={adding} onClose={close} title="Follow a wallet">
        <FollowForm
          tenantId={tenantId}
          full={full}
          onFollowed={async () => {
            await onChange();
            close();
          }}
        />
      </Sheet>
      {data.wallets.length > 0 && chosen === undefined ? <LastDay tenantId={tenantId} /> : null}
      <Feed
        tenantId={tenantId}
        followedId={chosen?.id}
        scope="feed"
        empty={<EmptyFeed count={data.wallets.length} onDiscover={onDiscover} />}
        actions={
          chosen ? (
            <Link href={traderHref(chosen.address)} className="text-sm text-sub hover:text-ink hover:underline">
              {chosen.label}&apos;s page →
            </Link>
          ) : null
        }
      />
    </div>
  );
}
